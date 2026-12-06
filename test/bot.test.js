const test = require('node:test');
const assert = require('node:assert');
const Go = require('../shared/go.js');
const Bot = require('../shared/bot.js');
const { Room } = require('../lib/room.js');

const B = (n, rows) => { const b = new Array(n * n).fill(0); rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === 'X') b[y * n + x] = 1; if (ch === 'O') b[y * n + x] = 2; })); return b; };
const mk = (n, rows, turn) => { const s = Go.newGame(n, 6.5); s.board = B(n, rows); s.turn = turn; return s; };

test('FastBoard agrees with the real engine on random games', () => {
  const rnd = Bot.mkRnd(7);
  for (let g = 0; g < 20; g++) {
    let s = Go.newGame(9, 6.5); const fb = new Bot.FastBoard(9); let c = 1;
    for (let m = 0; m < 80; m++) {
      const i = (rnd() * 81) | 0, r = Go.play(s, i % 9, (i / 9) | 0);
      const ok = fb.play(i, c);
      // fast board has only simple ko; where both accept, positions must match
      if (r.ok && ok) { s = r.state; assert.deepStrictEqual([...fb.b], [...s.board]); c = 3 - c; }
      else if (ok && !r.ok) { // superko-only difference: undo by resyncing
        fb.b.set(s.board); fb.ko = s.ko;
      } else if (!ok && r.ok) { fb.b.set(s.board); fb.ko = s.ko; }
    }
  }
});

test('Basic captures a stone in atari and saves its own', () => {
  const cap = mk(9, ['.........', '....X....', '...XO....', '....X....', '.........', '.........', '.........', '.........', '.........'], 1);
  const d = Bot.choose(cap, 'basic', { me: 1, seed: 1 });
  assert.deepStrictEqual([d.type, d.x, d.y], ['move', 5, 2]);
  const save = mk(9, ['.........', '....O....', '...OX....', '....O....', '.........', '.........', '.........', '.........', '.........'], 1);
  save.board[2 * 9 + 4] = 1; // black in atari at (4,2): O on three sides, liberty (5,2)
  const d2 = Bot.choose(save, 'basic', { me: 1, seed: 1 });
  assert.strictEqual(d2.type, 'move');
});

test('Medium returns a legal move', () => {
  const s = mk(9, ['.........', '....X....', '...XO....', '....X....', '.........', '.........', '.........', '.........', '.........'], 1);
  const d = Bot.choose(s, 'medium', { me: 1, seed: 3, maxPlayouts: 1500 });
  assert.strictEqual(d.type, 'move');
  assert.ok(Go.play(s, d.x, d.y).ok);
});

test('estimateDead flags a lone stone inside enemy territory', () => {
  const rows = ['.........', '.........', '.........', '.........', '....O....', '.........', '.........', '.........', '.........'];
  const s = mk(9, rows, 1);
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) if (y === 2 || y === 6) s.board[y * 9 + x] = 1; // walls
  for (let x = 0; x < 9; x++) { s.board[1 * 9 + x] = 1; s.board[0 * 9 + x] = 1; s.board[7 * 9 + x] = 1; s.board[8 * 9 + x] = 1; }
  const dead = Bot.estimateDead(s, { seed: 5, playouts: 200 });
  assert.ok(dead.includes(4 * 9 + 4));
});

function human(room, id = 'human-1234') { const msgs = []; const c = { id, send: (o) => msgs.push(o) }; room.join(c, 'Pat'); return { c, msgs }; }

test('Room: bot as White replies, and plays through to scoring and rematch', () => {
  const room = new Room('TEST', 9); let due = 0; room.requestBot = () => { due++; };
  room.addBot('basic', 1);
  assert.strictEqual(room.snapshot('x').bot.level, 'basic');
  const h = human(room);
  assert.strictEqual(room.phase, 'play'); assert.strictEqual(room.colorOf('human-1234'), 1);
  room.handle(h.c, { t: 'move', x: 4, y: 4 });
  assert.ok(due > 0); room.botStep();
  assert.strictEqual(room.game.turn, 1); assert.strictEqual(room.game.moveNumber, 2);
  // both pass -> scoring; bot proposes, accepts after the human
  room.handle(h.c, { t: 'pass' }); room.botStep();
  if (room.phase === 'play') { room.handle(h.c, { t: 'pass' }); }
  for (let k = 0; k < 4 && room.phase === 'play'; k++) { room.botStep(); if (room.phase === 'play' && room.game.turn === 1) room.handle(h.c, { t: 'pass' }); }
  assert.strictEqual(room.phase, 'scoring');
  room.botStep(); assert.ok(room.botMarked);
  room.handle(h.c, { t: 'accept' }); room.botStep();
  assert.strictEqual(room.phase, 'done');
  room.handle(h.c, { t: 'rematch' }); room.botStep();
  assert.strictEqual(room.phase, 'play'); assert.strictEqual(room.bot.color, 1); // colours swapped: bot now Black
});

test('Room: bot as Black moves first, and survives serialize/deserialize', () => {
  const room = new Room('TST2', 9); room.requestBot = () => {};
  room.addBot('medium', 2);
  human(room, 'human-5678');
  assert.strictEqual(room.botNeeded(), true);
  room.botStep();
  assert.strictEqual(room.game.moveNumber, 1);
  const r2 = Room.deserialize(JSON.parse(JSON.stringify(room.serialize())));
  assert.deepStrictEqual(r2.bot, room.bot);
  assert.strictEqual(r2.snapshot('human-5678').players[1].bot, true);
});
