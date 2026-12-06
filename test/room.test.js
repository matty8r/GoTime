const test = require('node:test');
const assert = require('node:assert/strict');
const { Room } = require('../lib/room.js');
const Go = require('../shared/go.js');

function client(id) {
  const c = { id, out: [], send: (o) => c.out.push(o) };
  c.last = (t) => [...c.out].reverse().find((m) => m.t === t);
  return c;
}
function table(size = 9) {
  const room = new Room('TEST', size);
  const a = client('a'), b = client('b');
  room.join(a, 'Ann'); room.join(b, 'Bo');
  return { room, a, b };
}

test('first two joiners take Black and White; third watches; rejoin keeps seat', () => {
  const { room, a, b } = table();
  const w = client('w'); room.join(w, 'Watcher');
  assert.equal(room.snapshot('a').you, 1);
  assert.equal(room.snapshot('b').you, 2);
  assert.equal(room.snapshot('w').you, 0);
  assert.equal(room.phase, 'play');
  room.leave(a);
  const a2 = client('a'); room.join(a2, 'Ann');
  assert.equal(room.snapshot('a').you, 1);
});

test('moves must be on your turn; spectators cannot move', () => {
  const { room, a, b } = table();
  room.handle(b, { t: 'move', x: 3, y: 3 });
  assert.equal(b.last('illegal').code, 'turn');
  room.handle(a, { t: 'move', x: 3, y: 3 });
  assert.equal(room.game.board[3 * 9 + 3], 1);
  const w = client('w'); room.join(w, 'W');
  room.handle(w, { t: 'move', x: 0, y: 0 });
  assert.equal(w.last('illegal').code, 'spectator');
});

test('server rejects occupied points with an explanation', () => {
  const { room, a, b } = table();
  room.handle(a, { t: 'move', x: 1, y: 1 });
  room.handle(b, { t: 'move', x: 1, y: 1 });
  const ill = b.last('illegal');
  assert.equal(ill.code, 'occupied');
  assert.ok(ill.message.length > 10);
});

test('ko is enforced by the server', () => {
  const { room, a, b } = table(4);
  const rows = ['.XO.', 'XO.O', '.XO.', '....'];
  const cells = rows.join('').split('').map((c) => (c === 'X' ? 1 : c === 'O' ? 2 : 0));
  room.game = Go.fromBoard(4, cells, 1, 0);
  room.handle(a, { t: 'move', x: 2, y: 1 });
  assert.equal(room.game.captures[1], 1);
  room.handle(b, { t: 'move', x: 1, y: 1 });
  assert.equal(b.last('illegal').code, 'ko');
  assert.equal(room.game.turn, 2, 'still White’s turn after the rejected move');
});

test('two passes → scoring → both accept → done; rematch swaps colours', () => {
  const { room, a, b } = table();
  room.handle(a, { t: 'move', x: 4, y: 4 });
  room.handle(b, { t: 'pass' });
  room.handle(a, { t: 'pass' });
  assert.equal(room.phase, 'scoring');
  room.handle(a, { t: 'accept' });
  room.handle(b, { t: 'toggleDead', x: 4, y: 4 }); // changing marks resets acceptance
  assert.equal(room.accepts.size, 0);
  room.handle(b, { t: 'toggleDead', x: 4, y: 4 });
  room.handle(a, { t: 'accept' });
  room.handle(b, { t: 'accept' });
  assert.equal(room.phase, 'done');
  assert.equal(room.result.winner, 1); // lone black stone owns the whole board
  room.handle(a, { t: 'rematch' });
  room.handle(b, { t: 'rematch' });
  assert.equal(room.phase, 'play');
  assert.equal(room.snapshot('a').you, 2);
});

test('resign ends the game; chat is trimmed and broadcast', () => {
  const { room, a, b } = table();
  room.handle(a, { t: 'chat', text: '   nice   try   ' });
  assert.equal(b.last('chat').msg.text, 'nice try');
  room.handle(b, { t: 'resign' });
  assert.equal(room.result.winner, 1);
  assert.equal(room.phase, 'done');
});
