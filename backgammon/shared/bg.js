/*
 * Backgammon rules. Pure functions, no I/O. Runs in Node, the Worker, the browser and iOS (JavaScriptCore).
 *
 * Players are 1 and 2. Everything a player does is in THEIR OWN numbering, the usual way of writing moves:
 * points 24…1 (home board is 6…1), 25 = the bar, 0 = borne off. Each player's point n is the other's 25 - n.
 *
 * A position is { b: { 1: [26 numbers], 2: [26 numbers] } }: b[p][n] = p's checkers on p's point n
 * (n = 25 bar, n = 0 off). A play is a list of [from, to] steps; [] means no legal move.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const BAR = 25, OFF = 0;
  const START = [0, 0, 0, 0, 0, 0, 5, 0, 3, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0];

  const newBoard = () => ({ 1: START.slice(), 2: START.slice() });
  const copy = (b) => ({ 1: b[1].slice(), 2: b[2].slice() });
  const pips = (side) => { let n = 0; for (let i = 1; i <= 25; i++) n += i * side[i]; return n; };
  const highest = (side) => { for (let i = 25; i > 0; i--) if (side[i]) return i; return 0; };

  /** Where one checker lands using die `d` from point `from`, or -1 if it can't move. */
  function target(me, opp, from, d) {
    if (!me[from] || (me[BAR] && from !== BAR)) return -1;
    const to = from - d;
    if (to > 0) return opp[25 - to] >= 2 ? -1 : to;
    const hi = highest(me);
    if (hi > 6) return -1;                        // can't bear off until everyone is home
    return to === 0 || hi === from ? OFF : -1;    // exact roll, or a big die from the rearmost point
  }
  /** Moves one checker in place. Returns true if it hit. */
  function step(me, opp, from, to) {
    me[from]--; me[to]++;
    if (to > 0 && opp[25 - to] === 1) { opp[25 - to] = 0; opp[BAR]++; return true; }
    return false;
  }
  const keyOf = (me, opp) => me.join() + '|' + opp.join();

  /**
   * Every legal play for `p` with `dice` [a, b], one per distinct resulting position.
   * Enforces: use both dice if possible (all four for doubles); if only one can be used, the higher one.
   * Each is { play: [[from, to]…], me, opp } where me/opp are the resulting sides.
   */
  function plays(board, p, dice) {
    const [a, b] = dice, best = new Map(); let most = 0, big = 0;
    const seen = new Set();
    function go(me, opp, left, play, used) {
      const sk = keyOf(me, opp) + '/' + left.join(); // the same position with the same dice left: nothing new below it
      if (seen.has(sk)) return; seen.add(sk);
      let moved = false;
      for (let k = 0; k < left.length; k++) {
        if (k && left[k] === left[k - 1]) continue;
        const d = left[k], rest = left.filter((_, i) => i !== k);
        for (let from = 25; from > 0; from--) {
          const to = target(me, opp, from, d);
          if (to < 0) continue;
          moved = true;
          const m2 = me.slice(), o2 = opp.slice(); step(m2, o2, from, to);
          go(m2, o2, rest, play.concat([[from, to]]), Math.max(used, d));
          if (from === BAR) break;
        }
      }
      if (!moved && play.length) {
        const n = play.length;
        if (n > most) { most = n; best.clear(); big = 0; }
        if (n < most) return;
        if (n === 1 && a !== b) { if (used > big) { big = used; best.clear(); } else if (used < big) return; }
        const k = keyOf(me, opp);
        if (!best.has(k)) best.set(k, { play, me, opp });
      }
    }
    go(board[p], board[3 - p], a === b ? [a, a, a, a] : [a, b], [], 0);
    return [...best.values()];
  }

  /** Applies `play` if it is complete and legal: { ok, board, hits } or { ok: false, code, message }. */
  function apply(board, p, dice, play) {
    const legal = plays(board, p, dice);
    if (!Array.isArray(play)) return { ok: false, code: 'bad', message: 'That isn’t a move.' };
    const me = board[p].slice(), opp = board[3 - p].slice(), left = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
    let hits = 0;
    for (const s of play) {
      const [from, to] = Array.isArray(s) ? s : [];
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > 25 || to < 0 || to >= from) return { ok: false, code: 'bad', message: 'That isn’t a move.' };
      // An exact die first; bearing off may use a bigger one.
      let k = left.indexOf(from - to);
      if (k < 0 && to === OFF) { const bigger = left.filter((d) => d > from).sort((x, y) => x - y)[0]; k = bigger ? left.indexOf(bigger) : -1; }
      if (k < 0 || target(me, opp, from, left[k]) !== to) return { ok: false, code: 'illegal', message: whyNot(me, opp, from, to, left) };
      if (step(me, opp, from, to)) hits++;
      left.splice(k, 1);
    }
    const key = keyOf(me, opp);
    if (!legal.length ? play.length : !legal.some((l) => keyOf(l.me, l.opp) === key)) {
      return { ok: false, code: 'unused', message: play.length < (legal[0] ? legal[0].play.length : 0) ? 'You can use more of your roll, so you have to.' : 'When only one die can be used, it must be the higher one.' };
    }
    return { ok: true, board: { [p]: me, [3 - p]: opp }, hits };
  }

  function whyNot(me, opp, from, to, left) {
    if (me[BAR] && from !== BAR) return 'You have a checker on the bar. Bring it in first.';
    if (!me[from]) return 'You have no checker there.';
    if (to === OFF && highest(me) > 6) return 'You can’t bear off until all your checkers are home.';
    if (to > 0 && opp[25 - to] >= 2) return 'That point is blocked: your opponent has two or more checkers there.';
    if (!left.includes(from - to)) return 'That doesn’t match your dice.';
    return 'You can’t move there.';
  }

  /**
   * For a half-made play: the single steps that can come next and still end in a legal full play.
   * `done` is the steps so far. Returns [{ from, to, die }].
   */
  function nextSteps(board, p, dice, done) {
    const me = board[p].slice(), opp = board[3 - p].slice(), left = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
    for (const [from, to] of done) {
      let k = left.indexOf(from - to);
      if (k < 0) { const bigger = left.filter((d) => d > from).sort((x, y) => x - y)[0]; k = left.indexOf(bigger); }
      left.splice(k, 1); step(me, opp, from, to);
    }
    if (!left.length) return [];
    const ends = plays(board, p, dice), full = ends.length ? ends[0].play.length : 0;
    if (done.length >= full) return [];
    const goal = new Set(ends.map((e) => keyOf(e.me, e.opp)));
    const memo = new Map();
    const reach = (m, o, l, n) => {
      if (n === full) return goal.has(keyOf(m, o));
      const mk = keyOf(m, o) + '/' + l.join(); if (memo.has(mk)) return memo.get(mk);
      let ok = false;
      for (let k = 0; k < l.length && !ok; k++) {
        if (k && l[k] === l[k - 1]) continue;
        for (let f = 25; f > 0 && !ok; f--) {
          const t = target(m, o, f, l[k]); if (t < 0) continue;
          const m2 = m.slice(), o2 = o.slice(); step(m2, o2, f, t);
          ok = reach(m2, o2, l.filter((_, i) => i !== k), n + 1);
        }
      }
      memo.set(mk, ok); return ok;
    };
    const out = [];
    for (let k = 0; k < left.length; k++) {
      if (k && left[k] === left[k - 1]) continue;
      for (let from = 25; from > 0; from--) {
        const to = target(me, opp, from, left[k]); if (to < 0) continue;
        if (out.some((s) => s.from === from && s.to === to)) continue;
        const m2 = me.slice(), o2 = opp.slice(); step(m2, o2, from, to);
        if (reach(m2, o2, left.filter((_, i) => i !== k), done.length + 1)) out.push({ from, to, die: left[k] });
      }
    }
    return out;
  }

  /** Points won by the player who has just borne off everything: 1, 2 (gammon) or 3 (backgammon); 0 if not over. */
  function won(board, p) {
    if (board[p][OFF] < 15) return 0;
    const o = board[3 - p];
    if (o[OFF] > 0) return 1;
    for (let i = 19; i <= 25; i++) if (o[i]) return 3; // still on the bar or in the winner's home board
    return 2;
  }

  /** "13/8 6/5*(2)": the usual notation. `board` is the position before the play. */
  function notation(board, p, play) {
    if (!play.length) return 'no move';
    const opp = board[3 - p].slice(), parts = [];
    const name = (n) => (n === BAR ? 'bar' : n === OFF ? 'off' : String(n));
    for (const [from, to] of play) {
      let hit = '';
      if (to > 0 && opp[25 - to] === 1) { opp[25 - to] = 0; hit = '*'; }
      parts.push(`${name(from)}/${name(to)}${hit}`);
    }
    const out = [];
    for (const s of parts.sort((x, y) => (parseInt(y, 10) || 25) - (parseInt(x, 10) || 25))) {
      const bare = s.replace('*', ''), prev = out.find((o) => o.bare === bare);
      if (prev) { prev.n++; if (s.includes('*')) prev.hit = true; } else out.push({ bare, n: 1, hit: s.includes('*') });
    }
    return out.map((o) => o.bare + (o.hit ? '*' : '') + (o.n > 1 ? `(${o.n})` : '')).join(' ');
  }

  return { BAR, OFF, START, newBoard, copy, pips, highest, plays, apply, nextSteps, won, notation, keyOf };
});
