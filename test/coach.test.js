const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { Room } = require('../lib/room.js');
const Go = require('../shared/go.js');

const file = (f) => fs.readFileSync(path.join(__dirname, '../coach', f));
const loaded = import('../coach/judge.mjs').then(({ Judge }) => new Judge(new WebAssembly.Module(file('engine.wasm')), file('net/b10.bin')));

function table(size = 9) {
  const room = new Room('TEST', size), got = { a: [], b: [] };
  const a = { id: 'aaaaaaaa', send: (m) => got.a.push(m) }, b = { id: 'bbbbbbbb', send: (m) => got.b.push(m) };
  room.join(a, 'Ann'); room.join(b, 'Bob');
  return { room, a, b, got, last: (w, t) => got[w].filter((m) => m.t === t).pop() };
}
const fake = (loss) => ({ calls: 0, verdict() { this.calls++; return { loss, best: 40, reply: 41 }; } });

test('a move over the threshold is held until confirmed, and judged once', () => {
  const { room, a, last } = table(); room.judge = fake(7);
  room.handle(a, { t: 'coach', level: 'bad' });
  room.handle(a, { t: 'move', x: 0, y: 0 });
  assert.equal(room.game.moveNumber, 0);
  assert.deepEqual(last('a', 'coach'), { t: 'coach', moveNumber: 0, move: [0, 0], loss: 7, grade: 'bad', level: 'bad', best: [4, 4], reply: [5, 4] });
  room.handle(a, { t: 'move', x: 0, y: 0, confirm: true });
  assert.equal(room.game.moveNumber, 1); assert.equal(room.judge.calls, 1);
  assert.deepEqual(room.notes, [{ n: 1, loss: 7, best: [4, 4], warned: true }]);
});

test('off, below the threshold, or no engine: the move is simply played', () => {
  for (const [level, judge] of [['off', fake(50)], ['verybad', fake(7)], ['any', null]]) {
    const { room, a, got } = table(); room.judge = judge;
    room.handle(a, { t: 'coach', level }); room.handle(a, { t: 'move', x: 0, y: 0 });
    assert.equal(room.game.moveNumber, 1); assert.ok(!got.a.some((m) => m.t === 'coach'));
  }
});

test('an engine that fails never stops the game', () => {
  const { room, a } = table(); room.judge = { verdict() { throw new Error('boom'); } };
  const log = console.error; console.error = () => {};
  room.handle(a, { t: 'coach', level: 'any' }); room.handle(a, { t: 'move', x: 0, y: 0 });
  console.error = log;
  assert.equal(room.game.moveNumber, 1);
});

test('illegal moves are refused before the coach sees them, and only you see your warnings', () => {
  const { room, a, b, last, got } = table(); room.judge = fake(20);
  room.handle(b, { t: 'coach', level: 'any' });
  room.handle(a, { t: 'move', x: 4, y: 4 }); assert.equal(room.judge.calls, 0);
  room.handle(b, { t: 'move', x: 4, y: 4 }); assert.equal(last('b', 'illegal').code, 'occupied'); assert.equal(room.judge.calls, 0);
  room.handle(b, { t: 'pass' }); assert.deepEqual(last('b', 'coach').move, [-1, -1]);
  assert.ok(!got.a.some((m) => m.t === 'coach'));
});

test('levels and notes survive a save; levels follow the players through a rematch', () => {
  const { room, a, b } = table(); room.judge = fake(2);
  room.handle(a, { t: 'coach', level: 'any' }); room.handle(a, { t: 'move', x: 0, y: 0, confirm: true });
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(room.serialize())));
  assert.deepEqual(r2.coach, { 1: 'any', 2: 'off' }); assert.equal(r2.notes.length, 1);
  room.handle(b, { t: 'resign' }); room.handle(a, { t: 'rematch' }); room.handle(b, { t: 'rematch' });
  assert.deepEqual(room.coach, { 1: 'off', 2: 'any' }); assert.equal(room.notes.length, 0);
});

test('the real engine: fine with a sensible opening, very unhappy with the corner', async () => {
  const { room } = table(); room.judge = await loaded;
  assert.ok(room.judge.verdict(room, 4 * 9 + 4).loss < 1.5);
  assert.ok(room.judge.verdict(room, 0).loss > 6);
});

test('the real engine: agrees with KataGo’s big network about a loose net', async () => {
  const { room, a, b } = table(); room.judge = await loaded;
  // Capturing White's three stones outright (F5) looks natural, but g170e-b20c256x2 at 60 visits puts it 7 points behind
  // the loose net at G5 or H5, which catches more.
  for (const [w, x, y] of [[a, 2, 3], [b, 2, 4], [a, 3, 3], [b, 3, 4], [a, 4, 3], [b, 4, 4], [a, 2, 5], [b, 7, 7], [a, 3, 5], [b, 6, 7], [a, 4, 5], [b, 7, 6], [a, 1, 4], [b, 6, 6]]) room.handle(w, { t: 'move', x, y });
  assert.equal(room.game.moveNumber, 14);
  const take = room.judge.verdict(room, 4 * 9 + 5);
  assert.ok(take.loss > 4 && take.loss < 12, String(take.loss)); assert.ok([42, 43].includes(take.best));
  assert.ok(room.judge.verdict(room, 8).loss > take.loss);
});

test('the real engine: passing is fine when the board is settled, and costly at the start', async () => {
  const { room, a, b } = table(); room.judge = await loaded;
  assert.ok(room.judge.verdict(room, 81).loss > 6);
  for (let y = 0; y < 9; y++) { room.handle(a, { t: 'move', x: 3, y }); room.handle(b, { t: 'move', x: 4, y }); }
  assert.ok(room.judge.verdict(room, 81).loss < 6);
});

test('a position without its full record can still be judged', async () => {
  const { room } = table(); room.judge = await loaded;
  room.game = Go.play(Go.play(room.game, 4, 4).state, 2, 2).state; room.moves = [];
  assert.ok(room.judge.verdict(room, 6 * 9 + 6).loss < 8);
});
