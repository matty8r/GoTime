/*
 * Trains the backgammon evaluator by self-play. Build: gcc -O3 -march=native -ffast-math -pthread train.c -lm -o train
 *
 *   train td    <out> <games> <alpha0> <alpha1> [in]   temporal-difference learning, one sampled roll per step
 *   train full  <out> <games> <alpha0> <alpha1> <in>   targets averaged over all 21 rolls (slower, much less noise)
 *   train match <a> <b> <games>                        plays two networks against each other, prints points per game
 *   train positions <net> <n> <seed>                   prints decision positions for the external benchmark
 *
 * The network judges a position for the player about to roll: P(win), P(win gammon), P(win backgammon),
 * P(lose gammon), P(lose backgammon). Two networks: one for contact, one for pure races.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#define NI 198
#define NO 5
#define HC 128
#define HR 48
typedef struct { signed char s[2][26]; } Pos;               /* s[0] = player to act, own numbering; 25 bar, 0 off */
typedef struct { int nh; float w1[NI][HC], b1[HC], w2[NO][HC], b2[NO]; } Net;
typedef struct { Net c, r; } Nets;
typedef struct { uint64_t x; } Rng;
static inline uint32_t rnd(Rng *r) { r->x ^= r->x << 13; r->x ^= r->x >> 7; r->x ^= r->x << 17; return (uint32_t)(r->x >> 20); }
static const signed char START[26] = {0,0,0,0,0,0,5,0,3,0,0,0,0,5,0,0,0,0,0,0,0,0,0,0,2,0};

static inline int highest(const signed char *s) { for (int i = 25; i > 0; i--) if (s[i]) return i; return 0; }
static inline Pos flip(Pos p) { Pos q; memcpy(q.s[0], p.s[1], 26); memcpy(q.s[1], p.s[0], 26); return q; }

/* ---------- moves ---------- */
#define MAXP 3000
typedef struct { Pos p[MAXP]; int n, most, big; Pos seen[MAXP]; signed char sl[MAXP]; int ns; } List;
static void gen(List *L, Pos p, const int *left, int nl, int n, int used) {
  int moved = 0;
  if (n && nl) { for (int i = 0; i < L->ns; i++) if (L->sl[i] == nl * 8 + left[0] && !memcmp(&L->seen[i], &p, sizeof p)) return;
    if (L->ns < MAXP) { L->seen[L->ns] = p; L->sl[L->ns++] = nl * 8 + left[0]; } }
  signed char *me = p.s[0], *op = p.s[1];
  int hi = highest(me);
  for (int k = 0; k < nl; k++) {
    if (k && left[k] == left[k-1]) continue;
    int d = left[k], rest[4], m = 0; for (int i = 0; i < nl; i++) if (i != k) rest[m++] = left[i];
    for (int f = hi; f > 0; f--) {
      if (!me[f]) continue;
      int t = f - d;
      if (t > 0) { if (op[25-t] >= 2) t = -1; }
      else if (hi > 6 || (t < 0 && f != hi)) t = -1; else t = 0;
      if (t >= 0) {
        moved = 1; Pos q = p; q.s[0][f]--; q.s[0][t]++;
        if (t && q.s[1][25-t] == 1) { q.s[1][25-t] = 0; q.s[1][25]++; }
        gen(L, q, rest, m, n + 1, used > d ? used : d);
      }
      if (f == 25) break;
    }
  }
  if (!moved && n) {
    if (n > L->most) { L->most = n; L->n = 0; L->big = 0; }
    if (n < L->most) return;
    if (n == 1) { if (used > L->big) { L->big = used; L->n = 0; } else if (used < L->big) return; }
    for (int i = 0; i < L->n; i++) if (!memcmp(&L->p[i], &p, sizeof p)) return;
    if (L->n < MAXP) L->p[L->n++] = p;
  }
}
static void moves(List *L, const Pos *p, int a, int b) {
  L->n = L->most = L->big = L->ns = 0; int l[4] = {a, b, a, a};
  gen(L, *p, l, a == b ? 4 : 2, 0, 0);
}

/* ---------- network ---------- */
typedef struct { int n; short i[80]; float v[80]; } Sparse;
static void encode(const Pos *p, Sparse *x) {
  x->n = 0;
#define PUT(I, V) do { x->i[x->n] = (I); x->v[x->n++] = (V); } while (0)
  for (int s = 0; s < 2; s++) {
    const signed char *q = p->s[s]; int o = s * 99, pips = 25 * q[25];
    for (int n = 1; n <= 24; n++) { int c = q[n]; if (!c) continue; pips += n * c; int j = o + (n-1) * 4;
      if (c == 1) PUT(j, 1); else if (c == 2) PUT(j+1, 1); else { PUT(j+2, 1); if (c > 3) PUT(j+3, (c-3) * 0.5f); } }
    if (q[25]) PUT(o+96, q[25] * 0.5f);
    if (q[0]) PUT(o+97, q[0] / 15.0f);
    PUT(o+98, pips / 167.0f);
  }
}
static inline int contact(const Pos *p) { return highest(p->s[0]) + highest(p->s[1]) > 25; }
static inline float sig(float x) { return 1.0f / (1.0f + expf(-x)); }
static void forward(const Net *N, const Sparse *x, float *h, float *o) {
  float a[HC]; int nh = N->nh; memcpy(a, N->b1, sizeof(float) * nh);
  for (int k = 0; k < x->n; k++) { const float *w = N->w1[x->i[k]], v = x->v[k]; for (int j = 0; j < nh; j++) a[j] += w[j] * v; }
  for (int j = 0; j < nh; j++) h[j] = a[j] / (1.0f + fabsf(a[j]));
  for (int k = 0; k < NO; k++) { float s = N->b2[k]; for (int j = 0; j < nh; j++) s += N->w2[k][j] * h[j]; o[k] = sig(s); }
}
static int over(const Pos *p, float *o) { /* p->s[1] has just moved; has it won? outputs for s[0] */
  if (p->s[1][0] < 15) return 0;
  memset(o, 0, sizeof(float) * NO);
  if (!p->s[0][0]) { o[3] = 1; for (int i = 19; i <= 25; i++) if (p->s[0][i]) o[4] = 1; }
  return 1;
}
static void clampo(const Pos *p, float *o) { /* what the position rules out */
  if (p->s[0][0]) o[3] = o[4] = 0;
  if (p->s[1][0]) o[1] = o[2] = 0;
  if (o[1] > o[0]) o[1] = o[0]; if (o[2] > o[1]) o[2] = o[1];
  if (o[3] > 1 - o[0]) o[3] = 1 - o[0]; if (o[4] > o[3]) o[4] = o[3];
}
static void evalp(const Nets *N, const Pos *p, float *o) {
  if (over(p, o)) return;
  Sparse x; float h[HC]; encode(p, &x); forward(contact(p) ? &N->c : &N->r, &x, h, o); clampo(p, o);
}
static inline float eq(const float *o) { return 2 * o[0] - 1 + o[1] + o[2] - o[3] - o[4]; }
static inline void turn(const float *o, float *t) { t[0] = 1 - o[0]; t[1] = o[3]; t[2] = o[4]; t[3] = o[1]; t[4] = o[2]; }
/* best play; returns the position seen by the opponent, and its outputs for the opponent */
static Pos best(const Nets *N, List *L, const Pos *p, int a, int b, float *o) {
  moves(L, p, a, b);
  if (!L->n) { Pos q = flip(*p); evalp(N, &q, o); return q; }
  float be = 1e9; Pos bp; for (int i = 0; i < L->n; i++) { Pos q = flip(L->p[i]); float t[NO]; evalp(N, &q, t); float e = eq(t); if (e < be) { be = e; bp = q; memcpy(o, t, sizeof t); } }
  return bp;
}
static void learn(Nets *N, const Pos *p, const float *t, float al) {
  Net *W = contact(p) ? &N->c : &N->r; Sparse x; float h[HC], o[NO], g[HC]; encode(p, &x); forward(W, &x, h, o);
  int nh = W->nh; memset(g, 0, sizeof g);
  for (int k = 0; k < NO; k++) { float d = t[k] - o[k]; if (k && fabsf(d) < 1e-5f) continue;
    for (int j = 0; j < nh; j++) { g[j] += d * W->w2[k][j]; W->w2[k][j] += al * d * h[j]; } W->b2[k] += al * d; }
  for (int j = 0; j < nh; j++) { float q = 1 - fabsf(h[j]); g[j] *= al * q * q; W->b1[j] += g[j]; }
  for (int k = 0; k < x.n; k++) { float *w = W->w1[x.i[k]], v = x.v[k]; for (int j = 0; j < nh; j++) w[j] += g[j] * v; }
}
static void initn(Net *W, int nh, Rng *r) {
  memset(W, 0, sizeof *W); W->nh = nh;
  for (int i = 0; i < NI; i++) for (int j = 0; j < nh; j++) W->w1[i][j] = ((rnd(r) % 2001) / 1000.0f - 1) * 0.15f;
  for (int k = 0; k < NO; k++) { for (int j = 0; j < nh; j++) W->w2[k][j] = ((rnd(r) % 2001) / 1000.0f - 1) * 0.1f; W->b2[k] = k ? -2 : 0; }
}
static void save(const Nets *N, const char *f) { FILE *o = fopen(f, "wb"); fwrite(N, sizeof *N, 1, o); fclose(o); }
static void load(Nets *N, const char *f) { FILE *o = fopen(f, "rb"); if (!o || fread(N, sizeof *N, 1, o) != 1) { fprintf(stderr, "can't read %s\n", f); exit(1); } fclose(o); }

/* ---------- training ---------- */
static Nets G; static long GAMES, DONE; static float A0, A1; static int FULL; static const char *OUT;
static void *worker(void *arg) {
  Rng r = { 0x9E3779B97F4A7C15ull * ((long)arg + 1) ^ 88172645463325252ull }; for (int i = 0; i < 20; i++) rnd(&r);
  List *L = malloc(sizeof(List));
  for (;;) {
    long g = __sync_fetch_and_add(&DONE, 1); if (g >= GAMES) break;
    float al = A0 * powf(A1 / A0, (float)g / GAMES);
    if (g && g % (GAMES / 10 ? GAMES / 10 : 1) == 0) { save(&G, OUT); fprintf(stderr, "%ld games\n", g); }
    Pos p; memcpy(p.s[0], START, 26); memcpy(p.s[1], START, 26);
    for (int ply = 0; ply < 400; ply++) {
      float o[NO], t[NO];
      if (over(&p, o)) break;
      int a = rnd(&r) % 6 + 1, b = rnd(&r) % 6 + 1; if (!ply) while (a == b) b = rnd(&r) % 6 + 1;
      if (a < b) { int c = a; a = b; b = c; }
      Pos nx; int have = 0;
      if (FULL) {
        float T[NO] = {0};
        for (int i = 1; i <= 6; i++) for (int j = 1; j <= i; j++) {
          Pos q = best(&G, L, &p, i, j, o); turn(o, t); float w = (i == j ? 1 : 2) / 36.0f;
          for (int k = 0; k < NO; k++) T[k] += w * t[k];
          if (i == a && j == b) { nx = q; have = 1; }
        }
        learn(&G, &p, T, al);
      }
      if (!have) nx = best(&G, L, &p, a, b, o);
      if (!FULL) { turn(o, t); learn(&G, &p, t, al); }
      /* a little exploration so odd positions are seen too */
      if (rnd(&r) % 100 < 6) { moves(L, &p, a, b); if (L->n) nx = flip(L->p[rnd(&r) % L->n]); }
      p = nx;
    }
  }
  return 0;
}
int main(int c, char **v) {
  if (c >= 7 - 0 && (!strcmp(v[1], "td") || !strcmp(v[1], "full"))) {
    FULL = v[1][0] == 'f'; OUT = v[2]; GAMES = atol(v[3]); A0 = atof(v[4]); A1 = atof(v[5]); int th = atoi(v[6]);
    Rng r = { 12345678912345ull }; if (c > 7) load(&G, v[7]); else { initn(&G.c, HC, &r); initn(&G.r, HR, &r); }
    pthread_t t[16]; for (long i = 0; i < th; i++) pthread_create(&t[i], 0, worker, (void *)(i + (FULL ? 100 : 0) + (long)(A0 * 1e4))); for (int i = 0; i < th; i++) pthread_join(t[i], 0);
    save(&G, OUT); return 0;
  }
  if (c == 5 && !strcmp(v[1], "match")) {
    static Nets A, B; load(&A, v[2]); load(&B, v[3]); long n = atol(v[4]); Rng r = { 777777777ull }; List *L = malloc(sizeof(List)); double sum = 0, sq = 0;
    for (long g = 0; g < n; g++) { Pos p; memcpy(p.s[0], START, 26); memcpy(p.s[1], START, 26); int who = g & 1; float o[NO];
      for (int ply = 0;; ply++) { if (over(&p, o)) break; int a = rnd(&r) % 6 + 1, b = rnd(&r) % 6 + 1; if (!ply) while (a == b) b = rnd(&r) % 6 + 1; p = best(who ? &B : &A, L, &p, a, b, o); who ^= 1; }
      double e = eq(o); if (who) e = -e; sum += e; sq += e * e; }
    printf("%s vs %s: %+.4f points per game (+-%.4f) over %ld games\n", v[2], v[3], sum / n, sqrt(sq / n) / sqrt(n), n); return 0;
  }
  if (c == 5 && !strcmp(v[1], "positions")) {
    load(&G, v[2]); long n = atol(v[3]); Rng r = { strtoull(v[4], 0, 10) * 7919 + 1234567ull }; List *L = malloc(sizeof(List)); float o[NO];
    while (n > 0) { Pos p; memcpy(p.s[0], START, 26); memcpy(p.s[1], START, 26);
      for (int ply = 0; ply < 400 && n > 0; ply++) { if (over(&p, o)) break; int a = rnd(&r) % 6 + 1, b = rnd(&r) % 6 + 1; if (!ply) while (a == b) b = rnd(&r) % 6 + 1;
        if (rnd(&r) % 12 == 0) { moves(L, &p, a, b); if (L->n > 1) { printf("%d %d", a, b); for (int s = 0; s < 2; s++) for (int i = 0; i < 26; i++) printf(" %d", p.s[s][i]); printf("\n"); n--; } }
        if (rnd(&r) % 5 == 0) { moves(L, &p, a, b); if (L->n) { p = flip(L->p[rnd(&r) % L->n]); continue; } }
        p = best(&G, L, &p, a, b, o); } }
    return 0;
  }
  fprintf(stderr, "usage: see the top of train.c\n"); return 1;
}
