const test = require('node:test');
const assert = require('node:assert/strict');
const Go = require('../shared/go.js');

// Build a state from ASCII rows: X = black, O = white, . = empty
function board(rows, turn = Go.BLACK) {
  const size = rows.length;
  const b = [];
  for (const row of rows) for (const ch of row.replace(/ /g, '')) b.push(ch === 'X' ? 1 : ch === 'O' ? 2 : 0);
  assert.equal(b.length, size * size);
  return Go.fromBoard(size, b, turn, 0);
}
const at = (s, x, y) => s.board[y * s.size + x];

test('stone is placed and turn alternates', () => {
  const s = Go.newGame(9);
  const r = Go.play(s, 4, 4);
  assert.ok(r.ok);
  assert.equal(at(r.state, 4, 4), Go.BLACK);
  assert.equal(r.state.turn, Go.WHITE);
});

test('cannot play on an occupied point', () => {
  const r1 = Go.play(Go.newGame(9), 2, 2);
  const r2 = Go.play(r1.state, 2, 2);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'occupied');
});

test('single stone capture in the corner', () => {
  const s = board(['O X . .', '. . . .', '. . . .', '. . . .']);
  const r = Go.play(s, 0, 1);
  assert.ok(Go.play(s, 0, 1).ok);
  assert.ok(r.ok);
  assert.equal(at(r.state, 0, 0), Go.EMPTY);
  assert.equal(r.captured.length, 1);
  assert.equal(r.state.captures[Go.BLACK], 1);
});

test('multi-stone group capture', () => {
  const s = board([
    '. X X .',
    'X O O X',
    '. X X .',
    '. . . .',
  ]);
  // White group (1,1)-(2,1) has liberties only at (0,... ) — surround: fill remaining? it has none left except none.
  // Make it capturable: remove one black and play it back.
  s.board[1 * 4 + 3] = 0; // free right side
  const r = Go.play(s, 3, 1);
  assert.ok(r.ok);
  assert.equal(r.captured.length, 2);
  assert.equal(at(r.state, 1, 1), Go.EMPTY);
});

test('suicide is illegal', () => {
  const s = board(['. O . .', 'O . . .', '. . . .', '. . . .']);
  const r = Go.play(s, 0, 0);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'suicide');
});

test('a move that captures is not suicide even with no empty neighbours before', () => {
  // Black plays into a point with no liberties of its own, but captures the white stone.
  const s = board([
    '. X O .',
    'X O . O',
    '. X O .',
    '. . . .',
  ]);
  // White (1,1) has one liberty at (2,1). Black at (2,1) is surrounded by O at (2,0),(2,2),(3,1)
  // but captures (1,1), giving itself a liberty.
  const r = Go.play(s, 2, 1);
  assert.ok(r.ok, r.message);
  assert.equal(r.captured.length, 1);
});

const KO = [
  '. X O .',
  'X O . O',
  '. X O .',
  '. . . .',
];

test('ko: immediate retake is illegal and explained', () => {
  const s = board(KO);
  const r1 = Go.play(s, 2, 1); // black captures at (1,1)
  assert.ok(r1.ok);
  assert.equal(r1.state.ko, 1 * 4 + 1, 'ko point is the captured stone');
  const r2 = Go.play(r1.state, 1, 1); // white retakes
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'ko');
  assert.match(r2.message, /Ko/);
});

test('ko: retake becomes legal after a threat is played elsewhere', () => {
  const s = board(KO);
  const r1 = Go.play(s, 2, 1);
  const w = Go.play(r1.state, 3, 3);   // white threat elsewhere
  assert.ok(w.ok);
  const b = Go.play(w.state, 0, 3);    // black answers
  assert.ok(b.ok);
  const retake = Go.play(b.state, 1, 1);
  assert.ok(retake.ok, retake.message);
  assert.equal(retake.captured.length, 1);
});

test('superko: recreating any earlier position is illegal', () => {
  const s = board(KO);
  const r1 = Go.play(s, 2, 1);
  // Pretend an earlier position (the pre-capture board) is in history; the retake recreates it.
  assert.ok(r1.state.seen.has(Go.hashBoard(s.board)));
  assert.equal(Go.play(r1.state, 1, 1).ok, false);
});

test('pass flips turn and two passes are counted; a stone resets the count', () => {
  let s = Go.newGame(9);
  s = Go.pass(s);
  assert.equal(s.passes, 1);
  s = Go.pass(s);
  assert.equal(s.passes, 2);
  s.passes = 1;
  const r = Go.play(s, 0, 0);
  assert.equal(r.state.passes, 0);
});

test('area scoring with komi and dead stones', () => {
  const s = board([
    '. X O .',
    '. X O .',
    '. X O O',   // O at (3,2) is part of white wall
    '. X O .',
  ]);
  s.komi = 0.5;
  let sc = Go.score(s, []);
  assert.equal(sc.black, 4 + 4); // 4 stones + 4 territory on left
  assert.equal(sc.white, 5 + 3); // 5 stones + 3 empties on right
  assert.equal(sc.winner, Go.WHITE); // 8 vs 8 + 0.5 komi

  // A dead white stone inside black's area gets removed and counted as territory.
  const t = board([
    '. X . .',
    'X . O .',
    '. X . .',
    '. . . .',
  ]);
  t.komi = 0;
  const dead = [1 * 4 + 2];
  const sc2 = Go.score(t, dead);
  assert.equal(sc2.black, 4 + 12); // everything is black's once the white stone is dead
  assert.equal(sc2.white, 0);
});

test('coordinates skip the letter I', () => {
  assert.equal(Go.coord(19, 0, 18), 'A1');
  assert.equal(Go.coord(19, 8, 0), 'J19');
});
