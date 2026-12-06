/*
 * GoTime computer players. Pure JS, no I/O, runs inside a game room (Node or a Durable Object).
 *
 *   choose(state, level, opts)  -> { type: 'move', x, y } | { type: 'pass', why } | { type: 'resign', why }
 *   estimateDead(state, opts)   -> board indices of stones that look dead (used to propose a score)
 *
 * Levels
 *   basic   one-move heuristics: captures, atari, eyes, shape. Deliberately forgiving.
 *   medium  Monte Carlo tree search (UCT) with light, tactical random playouts.
 *
 * NOTE: thinking effort is a *playout count*, not a clock. Cloudflare Workers freeze Date.now()
 * during CPU-bound code, so wall-clock budgets would never expire there.
 */
'use strict';
const Go = require('./go.js');

/* ───────────────────────── tiny seeded RNG ───────────────────────── */
function mkRnd(seed) {
  let a = (seed == null ? (Math.random() * 2 ** 32) : seed) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ───────────────────────── fast board for playouts ───────────────────────── */
const GEO = {};
function geo(n) {
  if (GEO[n]) return GEO[n];
  const N = n * n, nb = [], diag = [], near = [], line1 = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const x = i % n, y = (i / n) | 0, a = [], d = [], r = [];
    if (x > 0) a.push(i - 1); if (x < n - 1) a.push(i + 1); if (y > 0) a.push(i - n); if (y < n - 1) a.push(i + n);
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) d.push(Y * n + X); }
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if ((dx || dy) && Math.abs(dx) + Math.abs(dy) <= 2) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) r.push(Y * n + X); }
    }
    nb.push(Int16Array.from(a)); diag.push(Int16Array.from(d)); near.push(Int16Array.from(r));
    line1[i] = (x === 0 || y === 0 || x === n - 1 || y === n - 1) ? 1 : 0;
  }
  return (GEO[n] = { n, N, nb, diag, near, line1 });
}

class FastBoard {
  constructor(n) {
    const g = (this.g = geo(n)); this.n = n; this.N = g.N;
    this.b = new Int8Array(g.N); this.ko = -1;
    this.smark = new Int32Array(g.N); this.lmark = new Int32Array(g.N); this.st = 0;
    this.stack = new Int16Array(g.N); this.stones = new Int16Array(g.N);
    this.nst = 0; this.nlib = 0; this.lastLib = -1;
  }
  copy(o) { this.b.set(o.b); this.ko = o.ko; }
  bump() { if (++this.st > 2e9) { this.smark.fill(0); this.lmark.fill(0); this.st = 1; } return this.st; }

  // Flood the group at i. Fills stones[0..nst), nlib (distinct liberties) and lastLib (one of them).
  group(i) {
    const b = this.b, nb = this.g.nb, c = b[i], st = this.bump();
    let sp = 0, ns = 0, nl = 0, last = -1;
    this.stack[sp++] = i; this.smark[i] = st;
    while (sp) {
      const p = this.stack[--sp]; this.stones[ns++] = p;
      const a = nb[p];
      for (let k = 0; k < a.length; k++) {
        const q = a[k], v = b[q];
        if (v === 0) { if (this.lmark[q] !== st) { this.lmark[q] = st; nl++; last = q; } }
        else if (v === c && this.smark[q] !== st) { this.smark[q] = st; this.stack[sp++] = q; }
      }
    }
    this.nst = ns; this.nlib = nl; this.lastLib = last;
  }

  // Play colour c at i with capture/suicide/simple-ko rules. Returns false (board untouched) if illegal.
  play(i, c) {
    const b = this.b;
    if (b[i] !== 0 || i === this.ko) return false;
    const o = 3 - c, nb = this.g.nb[i];
    b[i] = c;
    let cap = 0, capIdx = -1;
    for (let k = 0; k < nb.length; k++) {
      const q = nb[k];
      if (b[q] === o) {
        this.group(q);
        if (this.nlib === 0) { for (let s = 0; s < this.nst; s++) b[this.stones[s]] = 0; cap += this.nst; capIdx = this.stones[0]; }
      }
    }
    this.group(i);
    if (this.nlib === 0) { b[i] = 0; return false; }
    this.ko = (cap === 1 && this.nst === 1 && this.nlib === 1) ? capIdx : -1;
    return true;
  }

  isEye(i, c) {
    const b = this.b, nb = this.g.nb[i];
    for (let k = 0; k < nb.length; k++) if (b[nb[k]] !== c) return false;
    const dg = this.g.diag[i]; let bad = 0;
    for (let k = 0; k < dg.length; k++) if (b[dg[k]] === 3 - c) bad++;
    return nb.length < 4 ? bad === 0 : bad < 2;
  }

  // Tactical reply near the last move: capture an adjacent group in atari, else save one of ours.
  tactical(last, c) {
    const b = this.b, nb = this.g.nb[last], o = 3 - c;
    for (let k = 0; k < nb.length; k++) {
      const q = nb[k];
      if (b[q] === o) { this.group(q); if (this.nlib === 1) { const l = this.lastLib; if (this.play(l, c)) return l; } }
    }
    for (let k = 0; k < nb.length; k++) {
      const q = nb[k];
      if (b[q] === c) { this.group(q); if (this.nlib === 1) { const l = this.lastLib; if (!this.isEye(l, c) && this.play(l, c)) return l; } }
    }
    return -1;
  }

  // Area counts [black, white]. If `own` is given, adds +1/-1 per black/white-owned point.
  area(own) {
    const b = this.b, nb = this.g.nb, N = this.N, st = this.bump();
    let bl = 0, wh = 0;
    for (let i = 0; i < N; i++) {
      const v = b[i];
      if (v === 1) { bl++; if (own) own[i]++; } else if (v === 2) { wh++; if (own) own[i]--; }
      else if (this.smark[i] !== st) {
        let sp = 0, cnt = 0, borders = 0;
        this.stack[sp++] = i; this.smark[i] = st;
        while (sp) {
          const p = this.stack[--sp]; this.stones[cnt++] = p;
          const a = nb[p];
          for (let k = 0; k < a.length; k++) { const q = a[k], w = b[q]; if (w === 0) { if (this.smark[q] !== st) { this.smark[q] = st; this.stack[sp++] = q; } } else borders |= w; }
        }
        if (borders === 1) { bl += cnt; if (own) for (let s = 0; s < cnt; s++) own[this.stones[s]]++; }
        else if (borders === 2) { wh += cnt; if (own) for (let s = 0; s < cnt; s++) own[this.stones[s]]--; }
      }
    }
    return [bl, wh];
  }

  // Play random (lightly tactical) moves for both sides until both pass; returns area [black, white].
  playout(color, rnd, own, maxMoves) {
    const N = this.N, b = this.b;
    let pass = 0, moves = 0, last = -1;
    const cap = maxMoves || N * 2;
    while (pass < 2 && moves < cap) {
      let mv = -1;
      if (last >= 0 && rnd() < 0.92) mv = this.tactical(last, color);
      if (mv < 0 && last >= 0 && rnd() < 0.5) { // answer locally, as people do
        const r = this.g.near[last], st0 = (rnd() * r.length) | 0;
        for (let k = 0; k < r.length; k++) {
          const i = r[(st0 + k) % r.length];
          if (b[i] === 0 && !this.isEye(i, color) && this.play(i, color)) { mv = i; break; }
        }
      }
      if (mv < 0) {
        const start = (rnd() * N) | 0;
        for (let k = 0; k < N; k++) {
          let i = start + k; if (i >= N) i -= N;
          if (b[i] === 0 && !this.isEye(i, color) && this.play(i, color)) { mv = i; break; }
        }
      }
      if (mv < 0) { pass++; this.ko = -1; last = -1; } else { pass = 0; last = mv; }
      color = 3 - color; moves++;
    }
    return this.area(own);
  }
}

/* ───────────────────────── Monte Carlo tree search ───────────────────────── */
class Node {
  constructor(parent, move, player) { this.parent = parent; this.move = move; this.player = player; this.w = 0; this.v = 0; this.kids = []; this.untried = null; }
}

function candidates(fb, color, rnd) {
  const out = [], N = fb.N, b = fb.b, near = fb.g.near, line1 = fb.g.line1;
  for (let i = 0; i < N; i++) {
    if (b[i] !== 0 || i === fb.ko || fb.isEye(i, color)) continue;
    if (line1[i]) { // edge points only when something is nearby
      let any = false; const r = near[i];
      for (let k = 0; k < r.length; k++) if (b[r[k]] !== 0) { any = true; break; }
      if (!any) continue;
    }
    out.push(i);
  }
  for (let i = out.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; const t = out[i]; out[i] = out[j]; out[j] = t; }
  return out;
}

function search(state, me, o) {
  const n = state.size, N = n * n, komi = state.komi, rnd = o.rnd;
  const root = new FastBoard(n); root.b.set(state.board); root.ko = state.ko;
  const rootNode = new Node(null, -1, 0);
  // Root moves honour the full rules (including positional superko) via the real engine.
  const tmp = candidates(root, me, rnd);
  let legal = tmp.filter((i) => Go.play(state, i % n, (i / n) | 0).ok);
  // Shortlist: let the cheap heuristic drop pointless moves, then let the search read among the rest.
  if (o.shortlist && legal.length > o.shortlist) {
    const sc = new Map(legal.map((i) => [i, scoreMove(state, i % n, (i / n) | 0, me, rnd, 0.6)]));
    legal = legal.sort((a, b) => sc.get(b) - sc.get(a)).slice(0, o.shortlist);
    legal.reverse(); // untried is popped from the end, so best first
  }
  rootNode.untried = legal;
  const scratch = new FastBoard(n);
  const deadline = o.timeMs ? Date.now() + o.timeMs : 0; // best-effort only: frozen in Workers
  const C = 0.7;
  let iters = 0;
  while (iters < o.playouts) {
    if (deadline && (iters & 63) === 0 && Date.now() > deadline) break;
    scratch.copy(root);
    let node = rootNode, color = me;
    for (;;) {
      if (node.untried === null) node.untried = candidates(scratch, color, rnd);
      let expanded = false;
      while (node.untried.length) {
        const i = node.untried.pop();
        if (scratch.play(i, color)) { const ch = new Node(node, i, color); node.kids.push(ch); node = ch; color = 3 - color; expanded = true; break; }
      }
      if (expanded || !node.kids.length) break;
      let best = null, bv = -1; const ln = Math.log(node.v + 1);
      for (let k = 0; k < node.kids.length; k++) {
        const c = node.kids[k], u = c.w / c.v + C * Math.sqrt(ln / c.v);
        if (u > bv) { bv = u; best = c; }
      }
      if (!scratch.play(best.move, color)) { node.kids.splice(node.kids.indexOf(best), 1); if (!node.kids.length) break; continue; }
      node = best; color = 3 - color;
    }
    const [bl, wh] = scratch.playout(color, rnd);
    const blackWins = bl > wh + komi;
    for (let nd = node; nd; nd = nd.parent) {
      nd.v++;
      if (nd.player && ((nd.player === 1) === blackWins)) nd.w++;
    }
    iters++;
  }
  let best = null;
  for (const c of rootNode.kids) if (!best || c.v > best.v) best = c;
  return { best, playouts: iters, winrate: best ? best.w / best.v : 0, rootVisits: rootNode.v };
}

// Win probability for `me` if I pass now (the opponent to move), by random playouts.
function passWinrate(state, me, rnd, count) {
  const fb = new FastBoard(state.size), s = new FastBoard(state.size);
  fb.b.set(state.board); fb.ko = -1;
  let wins = 0;
  for (let k = 0; k < count; k++) {
    s.copy(fb);
    const [bl, wh] = s.playout(3 - me, rnd);
    const blackWins = bl > wh + state.komi;
    if ((me === 1) === blackWins) wins++;
  }
  return wins / count;
}

/* ───────────────────────── dead-stone estimate ───────────────────────── */
function estimateDead(state, opts = {}) {
  const n = state.size, N = n * n, rnd = opts.rnd || mkRnd(opts.seed);
  const K = opts.playouts || (n <= 9 ? 300 : 400);
  const fb = new FastBoard(n), s = new FastBoard(n), own = new Int32Array(N);
  fb.b.set(state.board);
  for (let k = 0; k < K; k++) { s.copy(fb); s.ko = -1; s.playout((k & 1) ? 1 : 2, rnd, own); }
  const dead = [], seen = new Set();
  for (let i = 0; i < N; i++) {
    const c = state.board[i];
    if (!c || seen.has(i)) continue;
    const g = Go.group(state.board, n, i); g.stones.forEach((q) => seen.add(q));
    let sum = 0; for (const q of g.stones) sum += own[q];
    const avg = (c === 1 ? sum : -sum) / (g.stones.length * K); // +1 = always owned by its own colour
    if (avg < -0.55) dead.push(...g.stones);
  }
  return dead;
}

/* ───────────────────────── basic: one-move heuristics ───────────────────────── */
function groupsOf(board, n, color) {
  const seen = new Set(), out = [];
  for (let i = 0; i < n * n; i++) if (board[i] === color && !seen.has(i)) { const g = Go.group(board, n, i); g.stones.forEach((s) => seen.add(s)); out.push(g); }
  return out;
}

function scoreMove(state, x, y, me, rnd, jitter) {
  const r = Go.play(state, x, y); if (!r.ok) return null;
  const n = state.size, i = y * n + x, opp = 3 - me, b = r.state.board, nb = Go.neighbors(n, i);
  let sc = r.captured.length * 10;
  const mine = Go.group(b, n, i), libs = mine.libs.size;
  if (!r.captured.length && nb.every((k) => state.board[k] === me)) sc -= 25;              // don't fill own eye
  if (libs === 1 && !r.captured.length) sc -= 8 + mine.stones.length * 4;                   // self-atari
  sc += Math.min(libs, 4) * 0.4;
  const done = new Set();
  for (const k of nb) if (state.board[k] === me && !done.has(k)) {                          // rescue a group in atari
    const g = Go.group(state.board, n, k); g.stones.forEach((q) => done.add(q));
    if (g.libs.size === 1 && Go.group(b, n, k).libs.size >= 2) sc += 6 + g.stones.length * 3;
  }
  const seen2 = new Set();
  for (const k of nb) if (b[k] === opp && !seen2.has(k)) {                                  // pressure the opponent
    const g = Go.group(b, n, k); g.stones.forEach((q) => seen2.add(q));
    if (g.libs.size === 1) sc += 3 + g.stones.length * 1.5; else if (g.libs.size === 2) sc += 0.7;
  }
  for (const g of groupsOf(b, n, me)) if (g.libs.size === 1) sc -= 4 + g.stones.length * 3; // anything of mine left hanging
  const line = Math.min(x, y, n - 1 - x, n - 1 - y);
  sc += [-3, -0.4, 1.6, 1.6, 1.2][Math.min(line, 4)];
  const lm = state.lastMove;
  if (lm && !lm.pass) { const d = Math.abs(x - lm.x) + Math.abs(y - lm.y); if (d <= 2) sc += 1.2; else if (d <= 3) sc += 0.4; }
  return sc + rnd() * jitter;
}

function chooseBasic(state, me, rnd, jitter) {
  const n = state.size; let best = null;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (state.board[y * n + x]) continue;
    const sc = scoreMove(state, x, y, me, rnd, jitter); if (sc == null) continue;
    if (!best || sc > best.sc) best = { x, y, sc };
  }
  const oppPassed = state.lastMove && state.lastMove.pass;
  const sco = Go.score(state, []), mine = me === 1 ? sco.black : sco.whiteTotal, theirs = me === 1 ? sco.whiteTotal : sco.black;
  if (state.moveNumber > n * 2 && theirs - mine > Math.max(18, n * n * 0.3)) return { type: 'resign', why: 'hopelessly behind' };
  if (oppPassed) {
    if (mine > theirs) return { type: 'pass', why: 'ahead after their pass' };
    if (!best || best.sc < 1.0) return { type: 'pass', why: 'nothing left after their pass' };
  } else if (!best || best.sc < -6) return { type: 'pass', why: 'only harmful moves left' };
  return { type: 'move', x: best.x, y: best.y };
}

/* ───────────────────────── medium: MCTS ───────────────────────── */
const PLAYOUTS = { 9: 4000, 13: 3000, 19: 2000 };

function chooseMedium(state, me, rnd, opts) {
  const n = state.size, N = n * n;
  const playouts = opts.maxPlayouts || PLAYOUTS[n] || 5000;
  const r = search(state, me, { rnd, playouts, timeMs: opts.timeMs, shortlist: opts.shortlist === undefined ? 8 : opts.shortlist });
  const oppPassed = state.lastMove && state.lastMove.pass;
  if (!r.best) return { type: 'pass', why: 'no moves' };
  if (r.playouts >= 500 && r.winrate < 0.04 && state.moveNumber > n * 2) return { type: 'resign', why: `winrate ${(r.winrate * 100).toFixed(0)}%` };
  if (oppPassed || state.moveNumber > N * 0.45) {
    const pw = passWinrate(state, me, rnd, Math.max(120, Math.round(playouts / 40)));
    if (oppPassed && pw >= 0.5) return { type: 'pass', why: 'winning after their pass' };
    if (pw >= r.winrate - 0.02 && state.moveNumber > N * 0.45) return { type: 'pass', why: 'passing is as good as any move' };
  }
  const i = r.best.move;
  return { type: 'move', x: i % n, y: (i / n) | 0, winrate: r.winrate, playouts: r.playouts };
}

function choose(state, level, opts = {}) {
  const me = opts.me || state.turn, rnd = opts.rnd || mkRnd(opts.seed);
  if (level === 'medium') return chooseMedium(state, me, rnd, opts);
  return chooseBasic(state, me, rnd, opts.jitter == null ? 2.5 : opts.jitter);
}

module.exports = { choose, estimateDead, FastBoard, mkRnd, search, passWinrate, PLAYOUTS };
