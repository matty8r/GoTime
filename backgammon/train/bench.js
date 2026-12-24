// Prepares positions for the outside judge: reads `train positions` lines, writes every play and our own verdicts.
//   ./train positions x.net 400 1 | node bench.js > cases.json
const BG = require('../shared/bg.js'), C = require('../shared/coach.js');
const out = []; let ms = 0, worst = 0;
for (const l of require('fs').readFileSync(0, 'utf8').trim().split('\n')) {
  const n = l.split(' ').map(Number), dice = n.slice(0, 2), board = { 1: n.slice(2, 28), 2: n.slice(28) };
  const list = C.rank(board, 1, dice), base = list.map((c) => c.equity);
  const rnd = list[Math.floor(((out.length * 7919) % 997) / 997 * Math.min(list.length, 8))]; // the play "a person" makes: one of the 8 most natural
  const t = process.hrtime.bigint(); const j = C.judge(board, 1, dice, { 1: rnd.me, 2: rnd.opp }); const d = Number(process.hrtime.bigint() - t) / 1e6; ms += d; worst = Math.max(worst, d);
  const deep = list.findIndex((c) => { const k = BG.apply(board, 1, dice, j.best); return k.ok && BG.keyOf(k.board[1], k.board[2]) === BG.keyOf(c.me, c.opp); });
  out.push({ dice, board, plays: list.map((c) => ({ me: c.me, opp: c.opp })), base, deep, played: list.indexOf(rnd), loss: j.loss });
}
console.error(`judge: ${(ms / out.length).toFixed(1)} ms average, ${worst.toFixed(0)} ms worst`);
console.log(JSON.stringify(out));
