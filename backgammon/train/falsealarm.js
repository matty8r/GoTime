// The harshest test of the coach: does it scold someone who plays gnubg's own best move?
//   node falsealarm.js cases.json o0.json o1.json ...   (o*.json from bench.py)
const fs = require('fs'), C = require('../shared/coach.js'), [cf, ...of] = process.argv.slice(2);
const cases = JSON.parse(fs.readFileSync(cf)), r = of.flatMap((f) => JSON.parse(fs.readFileSync(f)));
const loss = r.map((x) => { const k = cases[x.i], p = k.plays[x.best]; return C.judge(k.board, 1, k.dice, { 1: p.me, 2: p.opp }).loss; });
console.log(`${r.length} positions, playing gnubg's best move every time. Wrongly warned:`);
for (const n of ['any', 'slight', 'bad', 'verybad']) { const c = loss.filter((l) => l >= C.LEVELS[n]).length; console.log(`  ${n.padEnd(8)} ${c} (${(100 * c / r.length).toFixed(1)}%)`); }
