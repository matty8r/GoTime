const test = require('node:test'), assert = require('node:assert');
const BG = require('../shared/bg.js');
const side = (o) => { const s = Array(26).fill(0); for (const k in o) s[k] = o[k]; return s; };
const B = (a, b) => ({ 1: side(a), 2: side(b) });
const ends = (b, d) => BG.plays(b, 1, d).map((p) => BG.notation(b, 1, p.play)).sort();

/** The rules written a second, deliberately plain way: try every order of the dice, keep the longest, prefer the big die. */
function slow(board, dice) {
  const all = [], orders = dice[0] === dice[1] ? [Array(4).fill(dice[0])] : [dice, [dice[1], dice[0]]];
  const canMove = (me, op, f, d) => {
    if (!me[f]) return null; if (me[25] && f !== 25) return null;
    if (f - d >= 1) return op[25 - (f - d)] > 1 ? null : f - d;
    for (let i = 7; i <= 25; i++) if (me[i]) return null;
    if (f === d) return 0;
    for (let i = f + 1; i <= 6; i++) if (me[i]) return null;
    return 0;
  };
  const go = (me, op, left, used) => {
    all.push({ n: used.length, used, k: me.join() + '|' + op.join() });
    if (!left.length) return;
    for (let f = 1; f <= 25; f++) {
      const t = canMove(me, op, f, left[0]); if (t === null) continue;
      const m = [...me], o = [...op]; m[f] -= 1; m[t] += 1;
      if (t && o[25 - t] === 1) { o[25 - t] = 0; o[25] += 1; }
      go(m, o, left.slice(1), [...used, left[0]]);
    }
  };
  for (const o of orders) go(board[1], board[2], o, []);
  const most = Math.max(...all.map((a) => a.n)); if (!most) return [];
  let l = all.filter((a) => a.n === most);
  if (most === 1 && dice[0] !== dice[1]) { const hi = Math.max(...l.map((a) => a.used[0])); l = l.filter((a) => a.used[0] === hi); }
  return [...new Set(l.map((a) => a.k))].sort();
}

test('legal moves match a second, independent implementation over random games', () => {
  let r = 12345; const rnd = (n) => { r = (r * 1103515245 + 12345) % 2147483648; return Math.floor(r / 65536) % n; };
  let checked = 0, danced = 0;
  for (let g = 0; g < 60; g++) {
    let b = BG.newBoard();
    for (let t = 0; t < 300; t++) {
      const d = [rnd(6) + 1, rnd(6) + 1], ps = BG.plays(b, 1, d);
      assert.deepEqual(ps.map((p) => BG.keyOf(p.me, p.opp)).sort(), slow(b, d)); checked++;
      for (const s of [1, 2]) assert.equal(b[s].reduce((x, y) => x + y), 15);
      let me = b[1], opp = b[2];
      if (ps.length) {
        const p = ps[rnd(ps.length)]; ({ me, opp } = p);
        const a = BG.apply(b, 1, d, p.play); assert.ok(a.ok); assert.equal(BG.keyOf(a.board[1], a.board[2]), BG.keyOf(me, opp));
      } else danced++;
      if (me[0] === 15) break;
      b = { 1: opp, 2: me };
    }
  }
  assert.ok(checked > 3000 && danced > 20, `${checked} ${danced}`);
});
test('nextSteps always leads to exactly the legal full plays', () => {
  let r = 99; const rnd = (n) => { r = (r * 1103515245 + 12345) % 2147483648; return Math.floor(r / 65536) % n; };
  let b = BG.newBoard();
  for (let t = 0; t < 60; t++) {
    const d = [rnd(6) + 1, rnd(6) + 1], ps = BG.plays(b, 1, d), got = new Set();
    if (d[0] !== d[1]) {
      const walk = (done) => { const n = BG.nextSteps(b, 1, d, done); if (!n.length) { if (done.length) { const a = BG.apply(b, 1, d, done); assert.ok(a.ok, a.message); got.add(BG.keyOf(a.board[1], a.board[2])); } } else for (const s of n) walk([...done, [s.from, s.to]]); };
      walk([]); assert.deepEqual([...got].sort(), ps.map((p) => BG.keyOf(p.me, p.opp)).sort());
    }
    if (ps.length) { const p = ps[rnd(ps.length)]; if (p.me[0] === 15) break; b = { 1: p.opp, 2: p.me }; }
  }
});
test('must use both dice when possible, and the higher when only one', () => {
  const b = B({ 13: 1, 0: 14 }, { 17: 2, 0: 13 }); // 8 is their 17: with 5-1, 13/8 is blocked but 13/12/7 is open
  assert.deepEqual(ends(b, [5, 1]), ['13/12 12/7']);
  const c = B({ 20: 1, 0: 14 }, { 16: 2, 0: 13 }); // 6-5: either die plays, but 9 is blocked, so only one can: it must be the 6
  assert.deepEqual(ends(c, [6, 5]), ['20/14']);
  const r = BG.apply(c, 1, [6, 5], [[20, 15]]); assert.equal(r.ok, false); assert.match(r.message, /higher/);
  assert.match(BG.apply(BG.newBoard(), 1, [3, 1], [[8, 5]]).message, /more of your roll/);
});
test('bar first, blocked points, bearing off', () => {
  const b = B({ 25: 1, 6: 14 }, { 6: 2, 5: 2, 4: 2, 3: 2, 2: 2, 1: 2, 0: 3 });
  assert.deepEqual(BG.plays(b, 1, [6, 6]), []);
  assert.equal(BG.apply(b, 1, [6, 6], []).ok, true);
  assert.match(BG.apply(b, 1, [6, 5], [[6, 1]]).message, /bar/);
  assert.deepEqual(ends(B({ 3: 1, 2: 1, 0: 13 }, { 1: 15 }), [6, 5]), ['3/off 2/off']);
  assert.match(BG.apply(B({ 7: 1, 3: 1, 0: 13 }, { 1: 15 }), 1, [3, 2], [[3, 0]]).message, /home/);
  assert.equal(BG.apply(B({ 6: 1, 3: 1, 0: 13 }, { 1: 15 }), 1, [5, 1], [[3, 0]]).ok, false); // a 5 can't take off the 3 while the 6 is there
});
test('winning: single, gammon, backgammon', () => {
  assert.equal(BG.won(B({ 0: 15 }, { 0: 1, 3: 14 }), 1), 1);
  assert.equal(BG.won(B({ 0: 15 }, { 7: 15 }), 1), 2);
  assert.equal(BG.won(B({ 0: 15 }, { 7: 14, 25: 1 }), 1), 3);
  assert.equal(BG.won(B({ 0: 15 }, { 7: 14, 19: 1 }), 1), 3);
  assert.equal(BG.won(B({ 0: 14, 1: 1 }, { 7: 15 }), 1), 0);
});
test('notation groups repeats and marks hits', () => {
  assert.equal(BG.notation(B({ 8: 3, 6: 5, 13: 7 }, { 20: 1, 1: 14 }), 1, [[6, 5], [8, 5]]), '8/5 6/5*');
  assert.equal(BG.notation(BG.newBoard(), 1, [[13, 8], [13, 8], [8, 3], [8, 3]]), '13/8(2) 8/3(2)');
});
