const test = require('node:test'), assert = require('node:assert');
const { Table } = require('../lib/table.js'), Cube = require('../shared/cube.js'), BG = require('../shared/bg.js');
const conn = (id) => { const c = { id, log: [], send: (o) => c.log.push(JSON.parse(JSON.stringify(o))) }; c.last = (t) => c.log.filter((m) => m.t === t).pop(); return c; };
/** A table with Ann (1) about to roll, unless told otherwise. */
function table(rules = { cube: true }, turn = 1) {
  const t = new Table('ABCD', rules), a = conn('aaaaaaaa'), b = conn('bbbbbbbb');
  t.join(a, 'Ann'); t.join(b, 'Bob'); ready(t, turn); return { t, a, b };
}
function ready(t, turn = 1) { Object.assign(t.game, { turn, stage: 'roll', dice: null, moveNumber: 2 }); }
const fill = (o) => { const a = Array(26).fill(0); for (const k in o) a[k] = o[k]; return a; };
// Ann is well ahead in a race, about 83% to win: a double, and a drop.
const crushing = () => ({ 1: fill({ 0: 5, 1: 2, 2: 2, 5: 6 }), 2: fill({ 0: 4, 2: 3, 4: 4, 6: 4 }) });

test('double, take: the stake doubles, the taker holds the cube, the doubler rolls', () => {
  const { t, a, b } = table();
  assert.deepEqual(a.last('state').cube, { value: 1, owner: 0, crawford: false }); assert.equal(a.last('state').noDouble, '');
  t.handle(b, { t: 'double' }); assert.equal(b.last('illegal').code, 'turn');
  t.handle(a, { t: 'take' }); assert.equal(a.last('illegal').code, 'cube');
  t.handle(a, { t: 'double' });
  let s = b.last('state'); assert.equal(s.stage, 'double'); assert.equal(s.turn, 2); assert.equal(s.cube.value, 1);
  t.handle(a, { t: 'roll' }); assert.equal(a.last('illegal').code, 'turn');
  t.handle(b, { t: 'roll' }); assert.equal(b.last('illegal').code, 'cube');
  t.handle(b, { t: 'take' });
  s = a.last('state'); assert.deepEqual(s.cube, { value: 2, owner: 2, crawford: false }); assert.equal(s.turn, 1); assert.equal(s.stage, 'roll');
  t.handle(a, { t: 'double' }); assert.match(a.last('illegal').message, /holds the cube/);
  t.handle(a, { t: 'roll' }); assert.equal(t.game.stage === 'move' || t.game.turn === 2, true);
  t.handle(a, { t: 'double' }); assert.equal(t.game.cube.value, 2);
});
test('drop: the doubler wins the present stake', () => {
  const { t, a, b } = table();
  t.handle(a, { t: 'double' }); t.handle(b, { t: 'take' }); ready(t, 2);
  t.handle(b, { t: 'double' }); t.handle(a, { t: 'drop' });
  assert.equal(t.phase, 'done'); assert.deepEqual(t.result, { winner: 2, points: 2, kind: 1, cube: 2, reason: 'drop', match: undefined }); assert.deepEqual(t.score, { 1: 0, 2: 2 });
  assert.deepEqual(a.last('state').cubes.map((c) => c.action), ['double', 'take', 'double', 'drop']);
});
test('the cube multiplies gammons and resignations, and starts again at 1', () => {
  const { t, a, b } = table(); t.game.cube = { value: 4, owner: 1, crawford: false };
  t.game.board = { 1: fill({ 0: 14, 1: 1 }), 2: fill({ 7: 15 }) }; Object.assign(t.game, { stage: 'move', dice: [6, 5] });
  t.handle(a, { t: 'move', play: [[1, 0]] }); assert.equal(t.result.points, 8); assert.equal(t.result.kind, 2);
  t.handle(a, { t: 'rematch' }); t.handle(b, { t: 'rematch' }); assert.deepEqual(t.game.cube, { value: 1, owner: 0, crawford: false });
  t.game.cube.value = 2; t.handle(a, { t: 'resign' }); assert.deepEqual(t.score, { 1: 8, 2: 2 });
});
test('match play: Crawford for one game only, then the match ends and a rematch starts afresh', () => {
  const { t, a, b } = table({ cube: true, target: 3 });
  const next = () => { t.handle(a, { t: 'rematch' }); t.handle(b, { t: 'rematch' }); ready(t, 2); };
  t.game.cube.value = 2; t.handle(b, { t: 'resign' }); assert.equal(t.result.match, undefined);
  next(); assert.equal(t.game.cube.crawford, true); t.handle(b, { t: 'double' }); assert.match(b.last('illegal').message, /Crawford/);
  t.handle(a, { t: 'resign' }); assert.deepEqual(t.score, { 1: 2, 2: 1 });
  next(); assert.equal(t.game.cube.crawford, false);
  ready(t, 1); t.handle(a, { t: 'double' }); assert.match(a.last('illegal').message, /already wins/);
  ready(t, 2); t.handle(b, { t: 'double' }); assert.equal(t.game.stage, 'double'); t.handle(a, { t: 'take' });
  t.handle(b, { t: 'resign' }); assert.equal(t.result.match, true); assert.deepEqual(t.score, { 1: 4, 2: 1 });
  next(); assert.deepEqual(t.score, { 1: 0, 2: 0 }); assert.equal(t.game.cube.crawford, false);
});
test('without the cube nothing changes', () => {
  const { t, a } = table({}); assert.equal(a.last('state').cube, null); t.handle(a, { t: 'double' }); assert.equal(a.last('illegal').code, 'cube'); assert.equal(t.game.stage, 'roll');
});
test('the coach: a missed double, a bad take, and confirming', () => {
  const { t, a, b } = table(); t.game.board = crushing(); const n = b.log.length;
  t.handle(a, { t: 'coach', level: 'bad' }); t.handle(b, { t: 'coach', level: 'bad' });
  t.handle(a, { t: 'roll' }); let c = a.last('coach'); assert.equal(c.cube, 'roll'); assert.equal(c.best, 'double'); assert.equal(t.game.stage, 'roll');
  t.handle(a, { t: 'double' }); assert.equal(t.game.stage, 'double');
  t.handle(b, { t: 'take' }); c = b.last('coach'); assert.equal(c.cube, 'take'); assert.equal(c.best, 'drop'); assert.equal(c.grade, 'verybad'); assert.equal(t.game.stage, 'double');
  assert.ok(!b.log.slice(n).some((m) => m.t === 'coach' && m.cube === 'roll'), 'Bob never sees Ann’s advice');
  t.handle(b, { t: 'take', confirm: true }); assert.equal(t.game.cube.value, 2);
  assert.deepEqual(t.cubes.map((x) => [x.action, x.best, x.warned]), [['double', undefined, true], ['take', 'drop', true]]);
});
test('the coach: an early double from an even position', () => {
  const { t, a } = table(); t.game.board = BG.newBoard(); t.handle(a, { t: 'coach', level: 'slight' });
  t.handle(a, { t: 'double' }); assert.equal(a.last('coach').best, 'roll'); assert.equal(t.game.stage, 'roll');
  t.handle(a, { t: 'roll' }); assert.equal(t.game.stage === 'roll' && t.game.turn === 1, false, 'rolling is fine');
});
test('a pending double, the rules and the score survive a save; old tables load without a cube', () => {
  const { t, a } = table({ cube: true, target: 5 }); t.handle(a, { t: 'double' });
  const r = Table.deserialize(JSON.parse(JSON.stringify(t.serialize())));
  assert.equal(r.game.stage, 'double'); assert.deepEqual(r.rules, { cube: true, target: 5 }); assert.equal(r.cubes.length, 1);
  const old = JSON.parse(JSON.stringify(t.serialize())); for (const k of ['cube', 'rules', 'cubes', 'crawfordDone']) delete old.game[k]; old.game.stage = 'roll'; old.game.turn = 1;
  const o = Table.deserialize(old); assert.equal(o.game.cube, null); const c = conn('aaaaaaaa'); o.join(c, 'Ann'); o.handle(c, { t: 'roll' }); assert.notEqual(o.game.dice || o.game.last, null);
});
test('match chances are symmetrical and rise with the lead', () => {
  for (let i = 1; i <= 7; i++) for (let j = 1; j <= 7; j++) { assert.ok(Math.abs(Cube.match(i, j) + Cube.match(j, i) - 1) < 1e-9); if (j > 1) assert.ok(Cube.match(i, j) > Cube.match(i, j - 1)); }
  const w = Cube.weigh(fill({ 0: 14, 1: 1 }), fill({ 0: 14, 1: 1 }), { value: 1, owner: 0, target: 0, away: [0, 0] }); assert.ok(w.double && !w.takeIt); // a certain win
});
test('computers play whole matches with the cube against each other’s level', () => {
  for (const level of ['basic', 'strong']) {
    const t = new Table('ABCD', { cube: true, target: 3 }); t.addBot(level, 1); const me = conn('aaaaaaaa'); let turned = 0;
    t.join(me, 'Ann');
    for (let i = 0; i < 3000 && !(t.result && t.result.match); i++) {
      if (t.botNeeded()) { t.botStep(); continue; }
      const g = t.game;
      if (t.phase === 'done') t.handle(me, { t: 'rematch' });
      else if (g.stage === 'double') { turned++; t.handle(me, { t: i % 3 ? 'take' : 'drop' }); }
      else if (g.stage === 'roll') t.handle(me, { t: !t.cubeRefusal(1) && i % 7 === 0 ? 'double' : 'roll' });
      else { const ps = BG.plays(g.board, 1, g.dice); t.handle(me, { t: 'move', play: ps[i % ps.length].play }); }
    }
    assert.ok(t.result && t.result.match, level); assert.ok(Math.max(t.score[1], t.score[2]) >= 3);
  }
});
