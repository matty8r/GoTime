const fs = require('fs'), r = process.argv.slice(2).flatMap((f) => JSON.parse(fs.readFileSync(f)));
const mean = (k) => (r.reduce((s, x) => s + x[k], 0) / r.length).toFixed(4);
console.log(`${r.length} decisions. Average loss by gnubg 2-ply: quick choice ${mean('ours')}, coach's choice ${mean('deep')}, test "person" ${mean('played')}`);
for (const [n, t] of [['any', 0.02], ['slight', 0.04], ['bad', 0.08], ['verybad', 0.16]]) {
  const w = r.filter((x) => x.coach >= t), real = r.filter((x) => x.played >= t);
  console.log(`${n.padEnd(8)} warned ${w.length}: gnubg agrees ${w.filter((x) => x.played >= t).length}, at least half the size ${w.filter((x) => x.played >= t / 2).length}, no mistake at all (<0.005) ${w.filter((x) => x.played < 0.005).length} | real ones ${real.length}, caught ${real.filter((x) => x.coach >= t).length}`);
}
