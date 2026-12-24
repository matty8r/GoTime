// The Go coach's engine: a small KataGo network plus a small tree search, built for WebAssembly.
// The rules, the ladder reading and the network's input features are KataGo's own code (MIT, see
// KATAGO-LICENSE); the network runner and the search below are ours. See README.md.
#include "neuralnet/nninputs.h"
#include <cstring>
#include <cmath>
#include <vector>
#include <memory>
using std::vector;

typedef float v4 __attribute__((vector_size(16), aligned(4)));
static inline v4 ld(const float* p) { return *(const v4*)p; }
static inline void st(float* p, v4 v) { *(v4*)p = v; }
static inline v4 set1(float x) { return v4{x,x,x,x}; }

// ---------------------------------------------------------------- matrix products
// Weights are kept in panels of 8 outputs: w[panel][k][8].
static void pack(const float* w, int K, int M, float* out) {  // w[k][m]
  for (int m = 0; m < M; m += 8) for (int k = 0; k < K; k++) for (int j = 0; j < 8; j++) *out++ = m+j < M ? w[k*M+m+j] : 0.f;
}
template<int R> static inline void kern(int K, const float* a, int lda, const float* w, float* o, int ldo) {
  v4 lo[R], hi[R];
  for (int r = 0; r < R; r++) lo[r] = hi[r] = set1(0);
  for (int k = 0; k < K; k++, w += 8) {
    v4 w0 = ld(w), w1 = ld(w+4);
    for (int r = 0; r < R; r++) { v4 x = set1(a[r*lda+k]); lo[r] += x*w0; hi[r] += x*w1; }
  }
  for (int r = 0; r < R; r++) { st(o+r*ldo, lo[r]); st(o+r*ldo+4, hi[r]); }
}
static int up8(int x) { return (x+7) & ~7; }
// out is T rows of up8(M) floats.
static void gemm(int T, int K, int M, const float* a, int lda, const float* w, float* out, int ldo) {
  for (int m = 0; m < M; m += 8, w += 8*K) {
    int t = 0;
    for (; t+4 <= T; t += 4) kern<4>(K, a+t*lda, lda, w, out+t*ldo+m, ldo);
    for (; t < T; t++) kern<1>(K, a+t*lda, lda, w, out+t*ldo+m, ldo);
  }
}

// ---------------------------------------------------------------- the network
struct Rd { const char* p; int i() { int x; memcpy(&x,p,4); p += 4; return x; } void f(float* o, int n) { memcpy(o,p,4*n); p += 4*n; } };
static int quant;  // weights stored as 0: float32, 1: int8 with a scale per output, 2: float16
static float half(unsigned short h) {
  int e = h>>10&31, m = h&1023; float v = e ? ldexpf(1024+m, e-25) : ldexpf(m, -24); return h&0x8000 ? -v : v;
}
static const int MAXN = 19;
static vector<float> bufA, bufB, bufC, bufD;
static float* need(vector<float>& v, size_t n) { if (v.size() < n) v.resize(n); return v.data(); }

struct Conv {
  int k, ic, oc; vector<float> w;  // k==3: 36 Winograd F(4,3) matrices; else one matrix
  void load(Rd& r) {
    k = r.i(); ic = r.i(); oc = r.i(); r.i();
    int rows = k*k*ic; vector<float> raw((size_t)rows*oc);
    if (quant == 2) {
      const unsigned short* q = (const unsigned short*)r.p; for (int i = 0; i < rows*oc; i++) raw[i] = half(q[i]);
      r.p += (rows*oc*2+3) & ~3;
    } else if (quant) {
      vector<float> s(oc); r.f(s.data(), oc); const signed char* q = (const signed char*)r.p;
      for (int i = 0; i < rows; i++) for (int c = 0; c < oc; c++) raw[i*oc+c] = q[i*oc+c]*s[c];
      r.p += (rows*oc+3) & ~3;
    } else r.f(raw.data(), rows*oc);
    size_t one = (size_t)up8(oc);
    if (k != 3) { w.resize(one*rows); pack(raw.data(), rows, oc, w.data()); return; }
    static const float G[6][3] = {{.25f,0,0},{-1/6.f,-1/6.f,-1/6.f},{-1/6.f,1/6.f,-1/6.f},{1/24.f,1/12.f,1/6.f},{1/24.f,-1/12.f,1/6.f},{0,0,1}};
    w.resize(36*one*ic); vector<float> t((size_t)ic*oc);
    for (int a = 0; a < 6; a++) for (int b = 0; b < 6; b++) {
      std::fill(t.begin(), t.end(), 0.f);
      for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
        float g = G[a][y]*G[b][x]; if (g == 0) continue;
        const float* s = &raw[(size_t)(y*3+x)*ic*oc]; for (int i = 0; i < ic*oc; i++) t[i] += g*s[i];
      }
      pack(t.data(), ic, oc, &w[(size_t)(a*6+b)*one*ic]);
    }
  }
  int os() const { return up8(oc); }
  // in: n*n rows of up8(ic); out: n*n rows of up8(oc)
  void run(int n, const float* in, float* out) const {
    int is = up8(ic), o = os();
    if (k == 1) { gemm(n*n, ic, oc, in, is, w.data(), out, o); return; }
    if (k != 3) {
      int K = k*k*ic, h = k/2; float* a = need(bufC, (size_t)n*n*K); memset(a, 0, sizeof(float)*n*n*K);
      for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) for (int dy = 0; dy < k; dy++) for (int dx = 0; dx < k; dx++) {
        int yy = y+dy-h, xx = x+dx-h; if (yy < 0 || xx < 0 || yy >= n || xx >= n) continue;
        memcpy(a+(size_t)(y*n+x)*K+(dy*k+dx)*ic, in+(yy*n+xx)*is, sizeof(float)*ic);
      }
      gemm(n*n, K, oc, a, K, w.data(), out, o); return;
    }
    int t = (n+3)/4, T = t*t;
    float* A = need(bufA, (size_t)36*T*is); float* B = need(bufB, (size_t)36*T*o);
    static const float zero[512] = {0};
    for (int ty = 0; ty < t; ty++) for (int tx = 0; tx < t; tx++) {
      const float* s[36];
      for (int y = 0; y < 6; y++) for (int x = 0; x < 6; x++) { int yy = ty*4+y-1, xx = tx*4+x-1; s[y*6+x] = yy < 0 || xx < 0 || yy >= n || xx >= n ? zero : in+(yy*n+xx)*is; }
      for (int c = 0; c < is; c += 4) {
        v4 m[36];
        auto f = [](v4 a, v4 b, v4 c, v4 d, v4 e, v4 g, v4* q, int st) {
          v4 p = d-set1(4)*b, r = e-set1(4)*c, u = set1(2)*(d-b), v = e-c;
          q[0] = set1(4)*a-set1(5)*c+e; q[st] = r+p; q[2*st] = r-p; q[3*st] = v+u; q[4*st] = v-u; q[5*st] = set1(4)*b-set1(5)*d+g;
        };
        for (int y = 0; y < 6; y++) f(ld(s[y*6]+c), ld(s[y*6+1]+c), ld(s[y*6+2]+c), ld(s[y*6+3]+c), ld(s[y*6+4]+c), ld(s[y*6+5]+c), m+y*6, 1);
        for (int x = 0; x < 6; x++) f(m[x], m[6+x], m[12+x], m[18+x], m[24+x], m[30+x], m+x, 6);
        for (int i = 0; i < 36; i++) st(A+((size_t)i*T+ty*t+tx)*is+c, m[i]);
      }
    }
    for (int i = 0; i < 36; i++) gemm(T, ic, oc, A+(size_t)i*T*is, is, &w[(size_t)i*o*ic], B+(size_t)i*T*o, o);
    for (int ty = 0; ty < t; ty++) for (int tx = 0; tx < t; tx++) for (int c = 0; c < o; c += 4) {
      v4 m[36], q[24], z[16];
      for (int i = 0; i < 36; i++) m[i] = ld(B+((size_t)i*T+ty*t+tx)*o+c);
      auto g = [](v4 a, v4 b, v4 c, v4 d, v4 e, v4 f, v4* q, int st) {
        v4 p = b+c, r = b-c, u = d+e, v = d-e; q[0] = a+p+u; q[st] = r+set1(2)*v; q[2*st] = p+set1(4)*u; q[3*st] = r+set1(8)*v+f;
      };
      for (int x = 0; x < 6; x++) g(m[x], m[6+x], m[12+x], m[18+x], m[24+x], m[30+x], q+x, 6);
      for (int y = 0; y < 4; y++) g(q[y*6], q[y*6+1], q[y*6+2], q[y*6+3], q[y*6+4], q[y*6+5], z+y*4, 1);
      for (int y = 0; y < 4 && ty*4+y < n; y++) for (int x = 0; x < 4 && tx*4+x < n; x++) st(out+((ty*4+y)*n+tx*4+x)*o+c, z[y*4+x]);
    }
  }
};
struct Bn {
  int c; vector<float> s, b;
  void load(Rd& r) { c = r.i(); s.assign(up8(c), 0); b.assign(up8(c), 0); r.f(s.data(), c); r.f(b.data(), c); }
  void run(int cells, const float* in, float* out) const {  // scale, shift, relu
    int n = up8(c);
    for (int i = 0; i < cells; i++, in += n, out += n) for (int j = 0; j < n; j++) { float v = in[j]*s[j]+b[j]; out[j] = v > 0 ? v : 0; }
  }
};
struct Mm {
  int i, o; vector<float> w;
  void load(Rd& r) { i = r.i(); o = r.i(); w.resize(i*o); r.f(w.data(), i*o); }
  void run(const float* in, float* out) const { memset(out, 0, 4*o); for (int a = 0; a < i; a++) for (int b = 0; b < o; b++) out[b] += in[a]*w[a*o+b]; }
};
struct Mb { vector<float> b; void load(Rd& r) { b.resize(r.i()); r.f(b.data(), b.size()); } void run(float* x) const { for (size_t i = 0; i < b.size(); i++) x[i] += b[i]; } };

static void pool(int cells, int c, const float* in, float* out, bool value) {
  int n = up8(c); float sq = sqrtf((float)cells), d = (sq-14)*.1f;
  for (int j = 0; j < c; j++) {
    float sum = 0, mx = -1; for (int i = 0; i < cells; i++) { float v = in[i*n+j]; sum += v; if (v > mx) mx = v; }
    float m = sum/cells; out[j] = m; out[c+j] = m*d; out[2*c+j] = value ? m*(d*d-.1f) : mx;
  }
}
static void addAll(int cells, int c, float* x, const float* b) { int n = up8(c); for (int i = 0; i < cells; i++) for (int j = 0; j < c; j++) x[i*n+j] += b[j]; }

struct Block { bool g; Bn pre, gbn, mid; Conv reg, gconv, fin; Mm gm; };
struct Net {
  int C; Conv c0; Mm m0; vector<Block> bl; Bn tip;
  Conv p1, g1, p2; Bn g1bn, p1bn; Mm gb, gp; Conv v1; Bn v1bn; Mm v2, v3, sv3; Mb v2b, v3b, sv3b; Conv own;
  vector<float> X, Y, Z, W;
  bool load(const char* data) {
    Rd r{data}; if (r.i() != 0x4B474F31) return false;
    quant = r.i(); int nb = r.i(); C = r.i(); c0.load(r); m0.load(r); bl.resize(nb);
    for (auto& b : bl) {
      b.g = r.i(); b.pre.load(r); b.reg.load(r);
      if (b.g) { b.gconv.load(r); b.gbn.load(r); b.gm.load(r); }
      b.mid.load(r); b.fin.load(r);
    }
    tip.load(r); p1.load(r); g1.load(r); g1bn.load(r); gb.load(r); p1bn.load(r); p2.load(r); gp.load(r);
    v1.load(r); v1bn.load(r); v2.load(r); v2b.load(r); v3.load(r); v3b.load(r); sv3.load(r); sv3b.load(r); own.load(r);
    size_t n = (size_t)MAXN*MAXN*up8(C); X.resize(n); Y.resize(n); Z.resize(n); W.resize(n); return true;
  }
  // spatial: cells rows of 24. Outputs: policy logits [cells+1], win/loss logits, lead, ownership (for the side to move).
  void run(int n, const float* spatial, const float* global, float* policy, float* val, float* owner) {
    int cells = n*n; float t[1024], u[1024], *x = X.data(), *y = Y.data(), *z = Z.data(), *w = W.data();
    c0.run(n, spatial, x); m0.run(global, t); addAll(cells, C, x, t);
    size_t len = (size_t)cells*up8(C);
    for (auto& b : bl) {
      b.pre.run(cells, x, y); b.reg.run(n, y, z);
      if (b.g) { b.gconv.run(n, y, w); b.gbn.run(cells, w, w); pool(cells, b.gconv.oc, w, t, false); b.gm.run(t, u); addAll(cells, b.reg.oc, z, u); }
      b.mid.run(cells, z, z); b.fin.run(n, z, y); for (size_t i = 0; i < len; i++) x[i] += y[i];
    }
    tip.run(cells, x, x);
    p1.run(n, x, z); g1.run(n, x, w); g1bn.run(cells, w, w); pool(cells, g1.oc, w, t, false); gb.run(t, u); addAll(cells, p1.oc, z, u);
    p1bn.run(cells, z, z); p2.run(n, z, y); int ps = p2.os(); for (int i = 0; i < cells; i++) policy[i] = y[i*ps];
    gp.run(t, u); policy[cells] = u[0];
    v1.run(n, x, z); v1bn.run(cells, z, z); pool(cells, v1.oc, z, t, true); v2.run(t, u); v2b.run(u); for (int i = 0; i < v2.o; i++) if (u[i] < 0) u[i] = 0;
    v3.run(u, val); v3b.run(val); sv3.run(u, val+3); sv3b.run(val+3);
    own.run(n, z, y); int os = own.os(); for (int i = 0; i < cells; i++) owner[i] = tanhf(y[i*os]);
  }
};
static Net net;

// ---------------------------------------------------------------- positions and search
struct Pos { Board b; BoardHistory h; Player pla; };
struct Eval { float win, lead; float policy[362]; float owner[361]; };  // win and lead are Black's
struct Node { int n = 0; double w = 0, u = 0, l = 0; Player pla; bool open = false; vector<int> mv; vector<float> pr; vector<std::unique_ptr<Node>> ch; };

static int N, evals; static Pos* rootp;  // made after KataGo's hash tables are
#define root (*rootp)
 static std::unique_ptr<Node> top; static unsigned symSeed; static int rootMoves;
static float outBuf[4096]; static Eval rootEval;
static Loc toLoc(int m) { return m == N*N ? Board::PASS_LOC : Location::getLoc(m%N, m/N, N); }

static void evaluate(const Pos& p, Eval& e) {
  static float bin[361*22], in[361*24], g[19], pol[362], own[361]; float v[16];
  MiscNNInputParams par; par.maxHistory = (int)p.h.moveHistory.size() - rootMoves;  // as KataGo's analysis does: judge the position, not how it arose
  if (par.maxHistory < 0) par.maxHistory = 0;
  NNInputs::fillRowV7(p.b, p.h, p.pla, par, N, N, true, bin, g);
  int sym = symSeed++ & 7, cells = N*N, map[361];
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) { int a = sym&1 ? N-1-y : y, b = sym&2 ? N-1-x : x; if (sym&4) std::swap(a,b); map[y*N+x] = a*N+b; }
  for (int i = 0; i < cells; i++) { memcpy(in+map[i]*24, bin+i*22, 88); in[map[i]*24+22] = in[map[i]*24+23] = 0; }
  net.run(N, in, g, pol, v, own); evals++;
  float w = 1/(1+expf(v[1]-v[0])), lead = v[5]*20;
  // Version 8 value outputs: win, loss, no-result; then score mean, score stdev, lead, variance time.
  bool black = p.pla == P_BLACK; e.win = black ? w : 1-w; e.lead = black ? lead : -lead;
  float mx = -1e9f; bool ok[362];
  for (int i = 0; i <= cells; i++) { Loc l = toLoc(i); ok[i] = p.h.isLegal(p.b, l, p.pla); float x = i < cells ? pol[map[i]] : pol[cells]; e.policy[i] = x; if (ok[i] && x > mx) mx = x; }
  float sum = 0; for (int i = 0; i <= cells; i++) { e.policy[i] = ok[i] ? expf(e.policy[i]-mx) : -1; if (ok[i]) sum += e.policy[i]; }
  for (int i = 0; i <= cells; i++) if (ok[i]) e.policy[i] /= sum;
  for (int i = 0; i < cells; i++) e.owner[i] = black ? own[map[i]] : -own[map[i]];
}
static void play(Pos& p, int m) { p.h.makeBoardMoveAssumeLegal(p.b, toLoc(m), p.pla, NULL); p.pla = getOpp(p.pla); }
// Both players passing would freeze the board with dead stones still on it. People settle dead stones by agreement,
// so forget the passes and let the network say who owns what.
static void unfinish(Pos& p) { if (p.h.isGameFinished) { Rules r = p.h.rules; p.h.clear(p.b, p.pla, r, 0); } }
static double utility(const Eval& e) { return (2*e.win-1) + .4*(2/M_PI)*atan(e.lead/(N*1.0)); }

static void visit(Node* start, const Pos& from, Eval* keep) {
  static Eval e; Pos p = from; vector<Node*> path; Node* x = start; path.push_back(x);
  while (x->open && !x->mv.empty()) {
    double sign = x->pla == P_BLACK ? 1 : -1, seen = 0; for (size_t i = 0; i < x->ch.size(); i++) if (x->ch[i]) seen += x->pr[i];
    double fpu = sign*x->u/x->n - .2*sqrt(seen), c = 1.0*sqrt((double)x->n), best = -1e9; int bi = 0;
    for (size_t i = 0; i < x->mv.size(); i++) {
      Node* k = x->ch[i].get(); double q = k ? sign*k->u/k->n : fpu, s = q + c*x->pr[i]/(1+(k ? k->n : 0));
      if (s > best) { best = s; bi = (int)i; }
    }
    play(p, x->mv[bi]); unfinish(p);
    if (!x->ch[bi]) { x->ch[bi].reset(new Node); x->ch[bi]->pla = p.pla; }
    x = x->ch[bi].get(); path.push_back(x);
  }
  evaluate(p, e); if (keep) *keep = e;
  if (!x->open) {
    x->open = true; vector<std::pair<float,int>> o; for (int i = 0; i <= N*N; i++) if (e.policy[i] >= 0) o.push_back({-e.policy[i], i});
    std::sort(o.begin(), o.end()); if (o.size() > 40) o.resize(40);
    for (auto& q : o) { x->mv.push_back(q.second); x->pr.push_back(-q.first); } x->ch.resize(x->mv.size());
  }
  double u = utility(e); for (Node* q : path) { q->n++; q->w += e.win; q->l += e.lead; q->u += u; }
}

extern "C" void quick_exit(int) { __builtin_trap(); }
#define API extern "C" __attribute__((used, visibility("default")))
API void* mem(int n) { return malloc(n); }
API void release(void* p) { free(p); }
API int loadNet(const char* d) { if (!rootp) { Board::initHash(); rootp = new Pos; } return net.load(d); }
API float* out() { return outBuf; }
API void start(int n, float komi) {
  N = n; Rules r(Rules::KO_POSITIONAL, Rules::SCORING_AREA, Rules::TAX_NONE, false, false, Rules::WHB_ZERO, false, komi);
  root.b = Board(n, n); root.pla = P_BLACK; root.h = BoardHistory(root.b, P_BLACK, r, 0, BoardHistoryModes()); top.reset(); symSeed = 0;
}
API void setup(int m, int black) { root.b.setStone(toLoc(m), black ? P_BLACK : P_WHITE); }
API void toMove(int black) { Rules r = root.h.rules; root.pla = black ? P_BLACK : P_WHITE; root.h = BoardHistory(root.b, root.pla, r, 0, BoardHistoryModes()); }
API int playMove(int m) { if (!root.h.isLegal(root.b, toLoc(m), root.pla)) return 0; play(root, m); unfinish(root); top.reset(); return 1; }
// Search the position. out: [visits, win, lead, count, then per move: move, visits, win, lead, prior]
API int look(int visits) {
  rootMoves = (int)root.h.moveHistory.size();
  if (!top) { top.reset(new Node); top->pla = root.pla; }
  while (top->n < visits) visit(top.get(), root, top->n == 0 ? &rootEval : nullptr);
  vector<std::pair<int,int>> o; for (size_t i = 0; i < top->mv.size(); i++) if (top->ch[i]) o.push_back({-top->ch[i]->n, (int)i});
  std::sort(o.begin(), o.end()); float* q = outBuf; *q++ = top->n; *q++ = top->w/top->n; *q++ = top->l/top->n; *q++ = o.size();
  for (auto& z : o) { Node* k = top->ch[z.second].get(); *q++ = top->mv[z.second]; *q++ = k->n; *q++ = k->w/k->n; *q++ = k->l/k->n; *q++ = top->pr[z.second]; }
  return (int)o.size();
}
// Make sure one move has been read to `visits`. out: [visits, win, lead, reply or -1]
API int probe(int m, int visits) {
  if (!top) look(1);
  int i = -1; for (size_t j = 0; j < top->mv.size(); j++) if (top->mv[j] == m) i = (int)j;
  if (i < 0) { if (!root.h.isLegal(root.b, toLoc(m), root.pla)) return 0; i = (int)top->mv.size(); top->mv.push_back(m); top->pr.push_back(1e-4f); top->ch.emplace_back(); }
  if (!top->ch[i]) { top->ch[i].reset(new Node); top->ch[i]->pla = getOpp(root.pla); }
  Node* k = top->ch[i].get(); Pos p = root; play(p, m); unfinish(p); while (k->n < visits) visit(k, p, nullptr);
  int r = -1, bn = 0; for (size_t j = 0; j < k->mv.size(); j++) if (k->ch[j] && k->ch[j]->n > bn) { bn = k->ch[j]->n; r = k->mv[j]; }
  outBuf[0] = k->n; outBuf[1] = k->w/k->n; outBuf[2] = k->l/k->n; outBuf[3] = r; return 1;
}
// One look with a fixed symmetry, for checking against KataGo. out: [win, lead, policy..., owner...]
API void raw(int sym) { static Eval e; rootMoves = (int)root.h.moveHistory.size(); symSeed = sym; evaluate(root, e); outBuf[0] = e.win; outBuf[1] = e.lead; memcpy(outBuf+2, e.policy, 4*(N*N+1)); memcpy(outBuf+3+N*N, e.owner, 4*N*N); }
API int evalCount() { return evals; }
API void features(float* bin, float* g) { MiscNNInputParams par; NNInputs::fillRowV7(root.b, root.h, root.pla, par, N, N, true, bin, g); }
