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

test('push: opponent is notified only when they are not looking at the game', () => {
  const { room, a, b } = table();
  const sent = []; room.notify = (id, p) => sent.push([id, p]);
  room.handle(a, { t: 'move', x: 2, y: 2 });
  assert.equal(sent.length, 0, 'Bo is connected and visible: no push');
  b.away = true; // app backgrounded
  room.handle(b, { t: 'away' });
  room.handle(a, { t: 'move', x: 6, y: 6 }); // not Ann's turn -> rejected, no push
  room.handle(b, { t: 'move', x: 3, y: 3 });
  room.handle(a, { t: 'move', x: 4, y: 4 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'b');
  assert.match(sent[0][1].title, /Ann played E5/);
  assert.equal(sent[0][1].room, 'TEST');
  room.handle(b, { t: 'here' });
  room.handle(b, { t: 'move', x: 5, y: 5 });
  room.handle(a, { t: 'away' });
  room.handle(b, { t: 'move', x: 0, y: 0 }); // not Bo's turn (Ann's) -> rejected
  assert.equal(sent.length, 1);
});

test('push: chat pings are rate-limited; presence flips with away/here', () => {
  const { room, a, b } = table();
  const sent = []; room.notify = (id, p) => sent.push(p);
  room.handle(b, { t: 'away' });
  assert.equal(room.snapshot('a').players[2].online, false);
  room.handle(a, { t: 'chat', text: 'hello' });
  room.handle(a, { t: 'chat', text: 'hello again' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, 'Ann');
  room.handle(b, { t: 'here' });
  assert.equal(room.snapshot('a').players[2].online, true);
});

test('push: creator is told when a friend sits down; resign/pass/score notify the other side', () => {
  const room = new Room('TEST', 9);
  const sent = []; room.notify = (id, p) => sent.push([id, p.title]);
  const a = client('a'); room.join(a, 'Ann'); a.away = true;
  const b = client('b'); room.join(b, 'Bo');
  assert.deepEqual(sent[0], ['a', 'Bo joined your game']);
  room.handle(a, { t: 'away' });
  room.handle(b, { t: 'move', x: 1, y: 1 }); // rejected: Black to play, and no push
  room.handle(a, { t: 'move', x: 1, y: 1 });
  room.handle(b, { t: 'pass' }); // Ann is away
  room.handle(a, { t: 'pass' });
  assert.ok(sent.some(([id, t]) => id === 'a' && /Bo passed/.test(t)));
  room.handle(b, { t: 'resign' });
  assert.ok(sent.some(([id, t]) => id === 'a' && /Bo resigned/.test(t)));
});

test('rooms survive serialization', () => {
  const { room, a, b } = table();
  room.handle(a, { t: 'move', x: 4, y: 4 });
  const copy = Room.deserialize(JSON.parse(JSON.stringify(room.serialize())));
  assert.equal(copy.game.board[4 * 9 + 4], 1);
  assert.equal(copy.game.turn, 2);
  assert.ok(copy.game.seen.size >= 2);
});

test('join announces the protocol version before anything else', () => {
  const { Room, PROTOCOL } = require('../lib/room.js');
  const r = new Room('PROT', 9), got = [];
  r.join({ id: 'proto-client-1', send: (o) => got.push(o) }, 'Pat');
  assert.strictEqual(got[0].t, 'hello');
  assert.strictEqual(got[0].proto, PROTOCOL);
});

test('sync returns a fresh state to just the asker', () => {
  const { Room } = require('../lib/room.js');
  const r = new Room('SYNC', 9), a = [], b = [];
  const ca = { id: 'sync-client-a1', send: (o) => a.push(o) }, cb = { id: 'sync-client-b1', send: (o) => b.push(o) };
  r.join(ca, 'A'); r.join(cb, 'B');
  const na = a.length, nb = b.length;
  r.handle(ca, { t: 'sync' });
  assert.strictEqual(a.length, na + 1);
  assert.strictEqual(a[a.length - 1].t, 'state');
  assert.strictEqual(a[a.length - 1].you, 1);
  assert.strictEqual(b.length, nb, 'the other player is not disturbed');
});

test('rejoining your own seat, or a repeat spectator, adds no system chat line', () => {
  const { Room } = require('../lib/room.js');
  const r = new Room('QUIE', 9), mk = (id) => ({ id, send() {} });
  const lines = () => r.chat.filter((m) => m.system).map((m) => m.text);
  r.join(mk('quiet-client-a'), 'Ann'); r.join(mk('quiet-client-b'), 'Bo');
  assert.deepStrictEqual(lines(), ['Ann sits down as Black.', 'Bo sits down as White.']);
  for (let i = 0; i < 3; i++) { r.join(mk('quiet-client-a'), 'Ann'); r.join(mk('quiet-client-b'), 'Bo'); }
  assert.strictEqual(lines().length, 2, 'rejoins are silent');
  r.join(mk('quiet-client-w'), 'Wes'); r.join(mk('quiet-client-w'), 'Wes');
  assert.strictEqual(lines().length, 3);
  assert.strictEqual(lines()[2], 'Wes is watching.');
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(r.serialize())));
  r2.join(mk('quiet-client-w'), 'Wes');
  assert.strictEqual(r2.chat.filter((m) => m.system).length, 3, 'still quiet after the room is reloaded');
});

test('moves are recorded, sent only once the game is over, and survive a reload', () => {
  const { Room } = require('../lib/room.js');
  const r = new Room('REVU', 9), a = { id: 'review-client-a1', send() {} }, b = { id: 'review-client-b1', send() {} };
  r.join(a, 'A'); r.join(b, 'B');
  r.handle(a, { t: 'move', x: 1, y: 0 }); r.handle(b, { t: 'pass' }); r.handle(a, { t: 'move', x: 2, y: 2 });
  assert.deepStrictEqual(r.moves, [[1, 0, 1], [-1, -1, 2], [2, 2, 1]]);
  assert.strictEqual(r.snapshot(a.id).moves, undefined, 'not revealed mid-game');
  r.handle(b, { t: 'resign' });
  assert.deepStrictEqual(r.snapshot(b.id).moves, [[1, 0, 1], [-1, -1, 2], [2, 2, 1]]);
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(r.serialize())));
  assert.deepStrictEqual(r2.snapshot(a.id).moves.length, 3);
  r.handle(a, { t: 'rematch' }); r.handle(b, { t: 'rematch' });
  assert.deepStrictEqual(r.moves, [], 'a rematch starts a fresh record');
});

test('chat messages carry the move they followed and which game; the game number survives a reload and counts rematches', () => {
  const { room, a, b } = table();
  room.handle(a, { t: 'chat', text: 'good luck' });
  assert.equal(a.last('chat').msg.move, 0);
  assert.equal(a.last('chat').msg.game, 1);
  room.handle(a, { t: 'move', x: 2, y: 2 }); room.handle(b, { t: 'move', x: 6, y: 6 });
  room.handle(b, { t: 'chat', text: 'bold' });
  assert.equal(b.last('chat').msg.move, 2);
  assert.equal(room.snapshot('a').game, 1);
  room.handle(a, { t: 'pass' }); room.handle(b, { t: 'pass' });
  room.handle(a, { t: 'accept' }); room.handle(b, { t: 'accept' });
  assert.equal(room.phase, 'done');
  room.handle(a, { t: 'chat', text: 'gg' });
  assert.equal(a.last('chat').msg.move, 4, 'after the last move: move equals the number of moves');
  room.handle(a, { t: 'rematch' }); room.handle(b, { t: 'rematch' });
  assert.equal(room.snapshot('a').game, 2);
  assert.equal(room.chat.at(-1).game, 2, 'the rematch line belongs to the new game');
  room.handle(a, { t: 'chat', text: 'again!' });
  assert.deepEqual([a.last('chat').msg.move, a.last('chat').msg.game], [0, 2]);
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(room.serialize())));
  assert.equal(r2.snapshot('a').game, 2);
  const old = room.serialize(); delete old.gameNo;
  assert.equal(Room.deserialize(JSON.parse(JSON.stringify(old))).snapshot('a').game, 1, 'a room saved before game numbers is game 1');
});

test('who has played whom is reported once, and again only when it changes', () => {
  const room = new Room('TEST', 9), met = [];
  room.met = (x, y) => met.push([x.name, y.name]);
  const a = client('a'), b = client('b');
  room.join(a, 'Ann');
  assert.equal(met.length, 0, 'nobody to meet yet');
  room.join(b, 'Bo');
  room.join(a, 'Ann'); room.join(client('w'), 'Watcher');
  assert.deepEqual(met, [['Ann', 'Bo']]);
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(room.serialize())));
  r2.met = room.met;
  assert.equal(r2.pair(), false, 'remembered across a reload');
});

test('computer games make no friends', () => {
  const room = new Room('TEST', 9);
  room.met = () => assert.fail('met the computer');
  room.addBot('basic', 1);
  room.join(client('a'), 'Ann');
});

test('a challenge reserves both seats, challenger as Black', () => {
  const room = new Room('TEST', 9);
  room.challenge({ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' });
  assert.equal(room.phase, 'play');
  room.join(client('stranger'), 'Sly');
  assert.equal(room.snapshot('stranger').you, 0);
  room.join(client('b'), 'Bo');
  assert.equal(room.snapshot('b').you, 2);
  assert.equal(room.snapshot('a').you, 1);
});

// Reminders, expiry warnings and nudges.
const DAY = 24 * 60 * 60 * 1000;
function pushes(room) {
  const sent = [];
  room.notify = (id, p) => sent.push({ id, ...p });
  return sent;
}

test('whoever owes a move is reminded after 1, 3 and 7 days, and not after they move', () => {
  const { room, a, b } = table();
  const sent = pushes(room);
  room.handle(a, { t: 'move', x: 2, y: 2 }); // Bo's turn
  room.leave(a); room.leave(b);
  const t0 = room.waitSince;
  assert.equal(room.nextNotice(), t0 + DAY);
  room.sendNotices(t0 + DAY + 1);
  assert.deepEqual(sent.map((s) => s.id), ['b']);
  assert.match(sent[0].title, /Ann is waiting/);
  assert.equal(room.nextNotice(), t0 + 3 * DAY);
  room.sendNotices(t0 + 8 * DAY); // several overdue at once: one reminder, the latest
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /7 days/);
  const b2 = client('b'); room.join(b2, 'Bo');
  room.handle(b2, { t: 'move', x: 6, y: 6 }); // now Ann's turn: the count starts over
  assert.equal(room.reminded, 0);
  assert.equal(room.nextNotice(), Math.min(room.waitSince + DAY, room.touched + 30 * DAY - 2 * DAY));
});

test('both players are warned two days before a quiet game is forgotten, once', () => {
  const { room, a, b } = table();
  const sent = pushes(room);
  room.handle(a, { t: 'move', x: 2, y: 2 });
  room.leave(a); room.leave(b);
  room.reminded = 3; // reminders done
  assert.equal(room.nextNotice(), room.touched + 28 * DAY);
  room.sendNotices(room.touched + 28 * DAY);
  assert.deepEqual(sent.map((s) => s.id).sort(), ['a', 'b']);
  assert.match(sent[0].body, /ends in 2 days/);
  assert.equal(room.nextNotice(), Infinity);
});

test('a nudge pushes to the player whose turn it is, says whether it got there, and waits ten minutes', async () => {
  const { room, a, b } = table();
  const got = [];
  room.nudge = async (id, p) => { got.push({ id, ...p }); return true; };
  room.handle(a, { t: 'move', x: 2, y: 2 });
  room.handle(a, { t: 'nudge' });
  assert.equal(a.last('nudged').sent, true, 'Bo is here: the chat line is enough');
  assert.equal(got.length, 0);
  room.leave(b);
  room.nudgedAt = {};
  room.handle(a, { t: 'nudge' });
  await new Promise((r) => setImmediate(r));
  assert.equal(got[0].id, 'b');
  assert.match(got[0].title, /Ann nudged you/);
  assert.equal(a.last('nudged').sent, true);
  room.handle(a, { t: 'nudge' });
  assert.equal(a.last('nudged').reason, 'soon');
  const b2 = client('b'); room.join(b2, 'Bo');
  room.handle(b2, { t: 'nudge' });
  assert.equal(b2.last('nudged').reason, 'notWaiting', "you can't nudge someone when it's your move");
  assert.ok(room.chat.some((m) => m.system && /Ann nudged Bo/.test(m.text)));
});

test('a nudge to someone without notifications says so', async () => {
  const { room, a, b } = table();
  room.nudge = async () => false;
  room.handle(a, { t: 'move', x: 2, y: 2 });
  room.leave(b);
  room.handle(a, { t: 'nudge' });
  await new Promise((r) => setImmediate(r));
  assert.equal(a.last('nudged').sent, false);
  assert.equal(a.last('nudged').reason, 'noPush');
});
