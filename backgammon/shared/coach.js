/*
 * Judges backgammon positions with a small neural network trained by self-play (train/train.c), and uses it for
 * the coach ("you gave up 0.09 points there") and the computer players. Pure functions, no I/O.
 *
 * Equity is in points per game, no cube: 1 = a sure single win, 2 = a sure gammon, -1 = a sure single loss.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./bg.js'), require('./net.js'));
  else root.Coach = factory(root.BG, root.BGNet);
})(typeof self !== 'undefined' ? self : this, function (BG, NET) {
  'use strict';
  const NI = 198, NO = 5;
  // A warning comes when a play gives up at least this many points compared with the best one.
  const LEVELS = { off: Infinity, any: 0.02, slight: 0.04, bad: 0.08, verybad: 0.16 };

  function unpack(n) {
    const bin = typeof atob === 'function' ? atob(n.data) : Buffer.from(n.data, 'base64').toString('binary');
    const at = (i) => { const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); return v > 32767 ? v - 65536 : v; };
    const h = n.hidden, take = (from, len, s) => { const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = at(from + i) * s; return a; };
    let o = 0; const next = (len, s) => { const a = take(o, len, s); o += len; return a; };
    return { h, w1: next(NI * h, n.scale[0]), b1: next(h, n.scale[1]), w2: next(NO * h, n.scale[2]), b2: next(NO, n.scale[3]) };
  }
  let nets = null;
  const load = () => nets || (nets = { contact: unpack(NET.contact), race: unpack(NET.race) });

  /** For the player about to roll: [win, win gammon, win backgammon, lose gammon, lose backgammon]. */
  function evaluate(me, opp) {
    if (opp[0] >= 15) {
      if (me[0]) return [0, 0, 0, 0, 0];
      let bg = 0; for (let i = 19; i <= 25; i++) if (me[i]) bg = 1;
      return [0, 0, 0, 1, bg];
    }
    const N = load()[BG.highest(me) + BG.highest(opp) > 25 ? 'contact' : 'race'];
    const h = N.h, w = N.w1, a = Float32Array.from(N.b1);
    const put = (i, v) => { const s = i * h; for (let j = 0; j < h; j++) a[j] += w[s + j] * v; };
    for (let s = 0; s < 2; s++) {
      const q = s ? opp : me, o = s * 99; let pips = 25 * q[25];
      for (let n = 1; n <= 24; n++) {
        const c = q[n]; if (!c) continue;
        pips += n * c; const j = o + (n - 1) * 4;
        if (c === 1) put(j, 1); else if (c === 2) put(j + 1, 1); else { put(j + 2, 1); if (c > 3) put(j + 3, (c - 3) * 0.5); }
      }
      if (q[25]) put(o + 96, q[25] * 0.5);
      if (q[0]) put(o + 97, q[0] / 15);
      put(o + 98, pips / 167);
    }
    for (let j = 0; j < h; j++) a[j] /= 1 + Math.abs(a[j]);
    const out = [0, 0, 0, 0, 0];
    for (let k = 0; k < NO; k++) { let s = N.b2[k]; const r = k * h; for (let j = 0; j < h; j++) s += N.w2[r + j] * a[j]; out[k] = 1 / (1 + Math.exp(-s)); }
    if (me[0]) out[3] = out[4] = 0;
    if (opp[0]) out[1] = out[2] = 0;
    out[1] = Math.min(out[1], out[0]); out[2] = Math.min(out[2], out[1]);
    out[3] = Math.min(out[3], 1 - out[0]); out[4] = Math.min(out[4], out[3]);
    return out;
  }
  const equity = (o) => 2 * o[0] - 1 + o[1] + o[2] - o[3] - o[4];

  /** Equity of the player to roll, averaged over all 21 rolls with the best reply to each. */
  function lookahead(me, opp) {
    if (opp[0] >= 15) return equity(evaluate(me, opp));
    let sum = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= a; b++) {
      const ps = BG.plays({ 1: me, 2: opp }, 1, [a, b]); let best = -9;
      if (!ps.length) best = -equity(evaluate(opp, me));
      else for (const p of ps) { const e = -equity(evaluate(p.opp, p.me)); if (e > best) best = e; }
      sum += best * (a === b ? 1 : 2);
    }
    return sum / 36;
  }

  /** The same five chances as evaluate(), averaged over all 21 rolls with the best reply to each. */
  function outlook(me, opp) {
    if (opp[0] >= 15 || me[0] >= 15) return evaluate(me, opp);
    const sum = [0, 0, 0, 0, 0];
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= a; b++) {
      let best = -9, o = null; const see = (m, q) => { const e = evaluate(q, m), v = -equity(e); if (v > best) { best = v; o = e; } };
      const ps = BG.plays({ 1: me, 2: opp }, 1, [a, b]);
      if (ps.length) for (const p of ps) see(p.me, p.opp); else see(me, opp);
      const k = (a === b ? 1 : 2) / 36, won = 1 - o[0]; // o is the opponent's view
      sum[0] += k * won; sum[1] += k * o[3]; sum[2] += k * o[4]; sum[3] += k * o[1]; sum[4] += k * o[2];
    }
    return sum;
  }

  /** All plays for `p`, best first: [{ play, me, opp, equity }]. `deep` re-judges the leading ones one roll further. */
  function rank(board, p, dice, { deep = 0, keep = null } = {}) {
    const list = BG.plays(board, p, dice);
    for (const c of list) c.equity = -equity(evaluate(c.opp, c.me));
    list.sort((x, y) => y.equity - x.equity);
    if (!deep || list.length < 2) return list;
    const top = list.filter((c, i) => (i < deep && c.equity > list[0].equity - 0.2) || (keep && BG.keyOf(c.me, c.opp) === keep));
    for (const c of top) c.equity = -lookahead(c.opp, c.me);
    top.sort((x, y) => y.equity - x.equity);
    return top;
  }

  /**
   * How good was `play`? { loss, best, equity, bestEquity, forced } with loss in points (0 = as good as the best).
   * `after` is the board once it's been played.
   */
  function judge(board, p, dice, after) {
    const key = BG.keyOf(after[p], after[3 - p]);
    const list = rank(board, p, dice, { deep: 4, keep: key });
    if (list.length < 2) return { loss: 0, best: list.length ? list[0].play : [], forced: true };
    const mine = list.find((c) => BG.keyOf(c.me, c.opp) === key), top = list[0];
    return { loss: Math.max(0, top.equity - mine.equity), best: top.play, equity: mine.equity, bestEquity: top.equity, forced: false };
  }
  /** The word for a loss: '' (fine), 'any', 'slight', 'bad' or 'verybad'. */
  function grade(loss) { let g = ''; for (const k of ['any', 'slight', 'bad', 'verybad']) if (loss >= LEVELS[k]) g = k; return g; }

  /** A computer player's move. basic: makes human mistakes; strong: the coach's own choice. */
  function choose(board, p, dice, level, rand = Math.random) {
    if (level === 'strong') { const l = rank(board, p, dice, { deep: 4 }); return l.length ? l[0].play : []; }
    const l = rank(board, p, dice); if (!l.length) return [];
    let best = l[0], be = -9;
    for (const c of l) { const e = c.equity + (rand() + rand() + rand() - 1.5) * 0.4; if (e > be) { be = e; best = c; } }
    return best.play;
  }
  return { LEVELS, evaluate, equity, lookahead, outlook, rank, judge, grade, choose };
});
