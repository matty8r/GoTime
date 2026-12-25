const test = require('node:test'), assert = require('node:assert');
const { Room } = require('../lib/room.js');
const { Table } = require('../backgammon/lib/table.js'), BG = require('../backgammon/shared/bg.js');
const conn = (id) => { const c = { id, log: [], send: (o) => c.log.push(JSON.parse(JSON.stringify(o))) }; c.last = (t) => c.log.filter((m) => m.t === t).pop(); return c; };
function go() { const r = new Room('ABCD', 9); r.met = r.notify = () => assert.fail('nobody else is involved'); r.addLocal('Bea'); const a = conn('aaaaaaaa'); r.join(a, 'Ann'); return { r, a, play: (x, y, n = r.game.moveNumber) => r.handle(a, { t: 'move', x, y, n }) }; }

test('go: one phone plays both colours in turn', () => {
  const { r, a, play } = go(); let s = a.last('state');
  assert.equal(s.phase, 'play'); assert.equal(s.you, 1); assert.deepEqual(s.local, { host: 1 }); assert.equal(s.players[2].name, 'Bea'); assert.equal(s.players[2].online, true);
  play(4, 4); s = a.last('state'); assert.equal(s.you, 2); assert.equal(s.turn, 2);
  play(4, 4); assert.equal(a.last('illegal').code, 'occupied');
  play(3, 3); assert.deepEqual(r.moves.map((m) => m[2]), [1, 2]); assert.equal(a.last('state').you, 1);
});
test('go: a double tap doesn’t play the other person’s turn', () => {
  const { r, play } = go(); play(4, 4, 0); play(5, 5, 0); assert.equal(r.moves.length, 1); r.handle([...r.conns][0], { t: 'pass', n: 0 }); assert.equal(r.moves.length, 1);
});
test('go: a third person only watches', () => {
  const { r } = go(), w = conn('wwwwwwww'); r.join(w, 'Wes'); assert.equal(w.last('state').you, 0); r.handle(w, { t: 'move', x: 1, y: 1 }); assert.equal(w.last('illegal').code, 'spectator');
});
test('go: score, accept once, rematch once with colours swapped, resign as whoever’s turn it is', () => {
  const { r, a } = go(); r.handle(a, { t: 'pass' }); r.handle(a, { t: 'pass' }); assert.equal(r.phase, 'scoring');
  r.handle(a, { t: 'accept' }); assert.equal(r.phase, 'done'); assert.equal(a.last('state').you, 1);
  r.handle(a, { t: 'rematch' }); let s = a.last('state'); assert.equal(s.phase, 'play'); assert.equal(s.players[1].name, 'Bea'); assert.deepEqual(s.local, { host: 2 }); assert.equal(s.you, 1);
  r.handle(a, { t: 'resign' }); assert.equal(r.result.winner, 2); assert.equal(a.last('state').you, 2);
});
test('go: the coach can be set for both, or for whoever’s turn it is', () => {
  const { r, a, play } = go(); r.handle(a, { t: 'coach', level: 'bad', both: true }); assert.deepEqual(r.coach, { 1: 'bad', 2: 'bad' });
  r.judge = { verdict: () => ({ loss: 0, best: 40, reply: -1 }) }; play(4, 4); r.handle(a, { t: 'coach', level: 'off' }); assert.deepEqual(r.coach, { 1: 'bad', 2: 'off' });
  r.judge = { verdict: () => ({ loss: 9, best: 40, reply: -1 }) }; play(0, 0); assert.equal(r.moves.length, 2); play(8, 8); assert.equal(a.last('coach').grade, 'bad'); assert.equal(r.moves.length, 2);
});
test('no reminders, and it survives a save', () => {
  const { r, a, play } = go(); play(4, 4); assert.equal(r.nextNotice(), Infinity);
  const q = Room.deserialize(JSON.parse(JSON.stringify(r.serialize()))); const b = conn('aaaaaaaa'); q.join(b, 'Ann'); assert.equal(b.last('state').you, 2); assert.equal(q.summary('aaaaaaaa').local, true); q.handle(b, { t: 'move', x: 1, y: 1 }); assert.equal(q.moves.length, 2);
});
test('backgammon: a whole match on one phone, cube and all', () => {
  const t = new Table('ABCD', { cube: true, target: 3 }); t.addLocal(''); const a = conn('aaaaaaaa'); t.join(a, 'Ann'); assert.equal(t.name(2), 'Player 2'); const acted = new Set(); let doubled = 0;
  for (let i = 0; i < 4000 && !(t.result && t.result.match); i++) {
    const s = a.last('state'), g = t.game;
    if (t.phase === 'done') { assert.equal(s.you, 1); t.handle(a, { t: 'rematch' }); continue; }
    assert.equal(s.you, g.turn); acted.add(g.turn); const n = g.moveNumber;
    if (g.stage === 'double') { doubled++; t.handle(a, { t: i % 4 ? 'take' : 'drop', n }); }
    else if (g.stage === 'roll') t.handle(a, { t: s.noDouble === '' && i % 9 === 0 ? 'double' : 'roll', n });
    else { const ps = BG.plays(g.board, g.turn, g.dice); t.handle(a, { t: 'move', play: ps[i % ps.length].play, n }); if (t.phase === 'play' && t.game.stage === 'roll') { const d = t.game.dice; t.handle(a, { t: 'roll', n }); assert.equal(t.game.dice, d, 'a stale tap doesn’t roll'); } }
  }
  assert.ok(t.result && t.result.match); assert.equal(acted.size, 2); assert.ok(doubled > 0);
});
