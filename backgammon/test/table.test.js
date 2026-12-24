const test = require('node:test'), assert = require('node:assert');
const { Table } = require('../lib/table.js'), BG = require('../shared/bg.js'), Coach = require('../shared/coach.js');
const conn = (id) => { const c = { id, log: [], send: (o) => c.log.push(JSON.parse(JSON.stringify(o))) }; c.last = (t) => c.log.filter((m) => m.t === t).pop(); return c; };
function table(dice) {
  const T = class extends Table { die() { return dice && dice.length ? dice.shift() : super.die(); } };
  const t = new T('ABCD'), a = conn('aaaaaaaa'), b = conn('bbbbbbbb');
  t.join(a, 'Ann'); t.join(b, 'Bob'); return { t, a, b };
}
test('opening roll decides who starts and is hidden until both are there', () => {
  const t = new Table('ABCD'), a = conn('aaaaaaaa'); t.join(a, 'Ann');
  assert.equal(a.last('state').dice, null); assert.equal(a.last('state').phase, 'waiting');
  t.join(conn('bbbbbbbb'), 'Bob');
  const s = a.last('state'); assert.equal(s.phase, 'play'); assert.equal(s.stage, 'move');
  assert.equal(s.turn, s.opening[1] > s.opening[2] ? 1 : 2);
  assert.ok(a.log.some((m) => m.t === 'chat' && /Opening roll/.test(m.msg.text)));
});
test('turns, rolling and refusals', () => {
  const { t, a, b } = table([3, 1, 6, 5]);
  t.handle(b, { t: 'move', play: [[8, 5], [6, 5]] }); assert.equal(b.last('illegal').code, 'turn');
  t.handle(a, { t: 'roll' }); assert.equal(a.last('illegal').code, 'rolled');
  t.handle(a, { t: 'move', play: [[8, 5]] }); assert.equal(a.last('illegal').code, 'unused');
  t.handle(a, { t: 'move', play: 'x' }); t.handle(a, { t: 'move', play: [null, [NaN, 2]] }); assert.equal(a.last('illegal').code, 'bad');
  t.handle(a, { t: 'move', play: [[8, 5], [6, 5]] });
  let s = b.last('state'); assert.equal(s.turn, 2); assert.equal(s.stage, 'roll'); assert.equal(s.last.notation, '8/5 6/5'); assert.equal(s.moves, undefined);
  t.handle(b, { t: 'move', play: [] }); assert.equal(b.last('illegal').code, 'roll');
  t.handle(b, { t: 'roll' }); assert.deepEqual(b.last('state').dice, [6, 5]);
});
test('the coach warns, waits, and lets you play it anyway', () => {
  const { t, a, b } = table([3, 1]);
  t.handle(a, { t: 'coach', level: 'verybad' }); assert.equal(b.last('state').players[1].coach, 'verybad');
  t.handle(a, { t: 'coach', level: 'constructor' }); assert.equal(b.last('state').players[1].coach, 'verybad');
  t.handle(a, { t: 'coach', level: 'any' });
  const bad = [[6, 3], [6, 5]], n = b.log.length;
  t.handle(a, { t: 'move', play: bad });
  const w = a.last('coach'); assert.ok(w.loss > 0.08, String(w.loss)); assert.equal(w.bestNotation, '8/5 6/5');
  assert.equal(b.log.length, n, 'the opponent sees nothing of it'); assert.equal(t.game.turn, 1);
  t.handle(a, { t: 'move', play: bad, confirm: true });
  assert.equal(t.game.turn, 2); assert.equal(t.moves[0].warned, true); assert.equal(t.moves[0].best.notation, '8/5 6/5');
});
test('no warning for the best move, or with the coach off', () => {
  let { t, a } = table([3, 1]); t.handle(a, { t: 'coach', level: 'any' });
  t.handle(a, { t: 'move', play: [[8, 5], [6, 5]] }); assert.equal(a.last('coach'), undefined); assert.equal(t.game.turn, 2);
  ({ t, a } = table([3, 1])); t.handle(a, { t: 'move', play: [[6, 3], [6, 5]] }); assert.equal(a.last('coach'), undefined); assert.equal(t.game.turn, 2);
});
test('dancing on the bar passes the turn', () => {
  const { t, a } = table([3, 1, 6, 6]);
  t.game.turn = 2; t.game.stage = 'roll'; t.game.dice = null;
  t.game.board = { 1: [0, 2, 2, 2, 2, 2, 5, ...Array(19).fill(0)], 2: [0, 0, 0, 0, 0, 0, 14, ...Array(18).fill(0), 1] };
  t.handle([...t.conns][1], { t: 'roll' });
  assert.equal(t.game.turn, 1); assert.deepEqual(a.last('state').last.play, []); assert.deepEqual(a.last('state').last.dice, [6, 6]);
});
test('winning, score, resign cost, rematch, spectators', () => {
  const { t, a, b } = table([3, 1]); const w = conn('cccccccc'); t.join(w, 'Cat');
  t.handle(w, { t: 'resign' }); assert.equal(t.phase, 'play');
  t.game.board = { 1: [13, 1, 0, 1, ...Array(22).fill(0)], 2: [0, 0, 0, 0, 0, 0, 0, 15, ...Array(18).fill(0)] };
  assert.equal(t.resignCost(2), 2); assert.equal(t.resignCost(1), 1);
  t.handle(a, { t: 'move', play: [[3, 0], [1, 0]] });
  assert.deepEqual(t.result, { winner: 1, points: 2, kind: 2, cube: 1, reason: 'off', match: undefined }); assert.deepEqual(b.last('state').score, { 1: 2, 2: 0 }); assert.ok(b.last('state').moves.length);
  t.handle(a, { t: 'rematch' }); t.handle(b, { t: 'rematch' });
  assert.equal(t.phase, 'play'); assert.equal(t.gameNo, 2); assert.deepEqual(t.score, { 1: 2, 2: 0 });
  t.handle(b, { t: 'resign' }); assert.deepEqual(t.score, { 1: 3, 2: 0 });
});
test('survives being saved and restored mid-game', () => {
  const { t, a } = table([3, 1]); t.handle(a, { t: 'coach', level: 'bad' });
  const r = Table.deserialize(JSON.parse(JSON.stringify(t.serialize())));
  assert.ok(r instanceof Table); assert.deepEqual(r.snapshot('aaaaaaaa').board, t.snapshot('aaaaaaaa').board);
  assert.equal(r.coach[1], 'bad'); assert.deepEqual(r.game.dice, [3, 1]);
});
for (const level of ['basic', 'strong']) test(`the ${level} computer finishes games against a random player`, () => {
  for (let g = 0; g < 2; g++) {
    const t = new Table('ABCD'); t.addBot(level, 1); t.requestBot = () => {}; const a = conn('aaaaaaaa'); t.join(a, 'Ann');
    let n = 0;
    while (t.phase === 'play' && n++ < 3000) {
      if (t.game.turn === 2) { t.botStep(); continue; }
      if (t.game.stage === 'roll') { t.handle(a, { t: 'roll' }); continue; }
      const ps = BG.plays(t.game.board, 1, t.game.dice); t.handle(a, { t: 'move', play: ps[n % ps.length].play });
    }
    assert.equal(t.phase, 'done'); t.handle(a, { t: 'rematch' }); assert.ok(t.botNeeded()); t.botStep(); assert.equal(t.phase, 'play');
  }
});
test('dice are fair enough', () => {
  const t = new Table('ABCD'), n = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 60000; i++) n[t.die() - 1]++;
  for (const c of n) assert.ok(Math.abs(c - 10000) < 500, n.join());
});
