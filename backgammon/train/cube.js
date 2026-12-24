// Cube decisions for the outside judge. node cube.js cases < positions > cubes.json; then cube.py; then node cube.js report cubes.json c?.json
const C = require('../shared/cube.js'), fs = require('fs');
if (process.argv[2] === 'cases') {
  let seed = 7; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 4294967296) * n); };
  const out = []; let ms = 0;
  for (const l of fs.readFileSync(0, 'utf8').trim().split('\n')) {
    const n = l.split(' ').map(Number), me = n.slice(2, 28), opp = n.slice(28), target = out.length % 2 ? [3, 5, 7][rnd(3)] : 0;
    const value = [1, 1, 1, 2, 2, 4][rnd(6)], owner = value === 1 ? 0 : 1; let away = [0, 0];
    if (target) away = [1 + rnd(target), 1 + rnd(target)];
    const s = { value, owner, target, away, crawford: false }; if (me[0] >= 15 || opp[0] >= 15 || C.whyNot(s)) continue;
    const t = Date.now(), w = C.weigh(me, opp, s); ms += Date.now() - t; out.push({ me, opp, s, w });
  }
  console.error(out.length, 'cases', (ms / out.length).toFixed(1), 'ms each'); console.log(JSON.stringify(out));
} else {
  const cs = JSON.parse(fs.readFileSync(process.argv[3])), g = {}; for (const f of process.argv.slice(4)) for (const r of JSON.parse(fs.readFileSync(f))) g[r.i] = r;
  const pc = (a, f) => `${(100 * a.filter(f).length / a.length).toFixed(1)}%`, avg = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(4);
  for (const [name, pick] of [['no limit', (c) => !c.s.target], ['match', (c) => c.s.target]]) {
    const rows = cs.map((c, i) => ({ c, g: g[i] })).filter((r) => r.g && pick(r.c)).map(({ c, g }) => {
      const D = Math.min(g.take, g.drop) - g.roll, d = Math.min(c.w.take, c.w.drop) - c.w.roll || (c.w.double ? 1e-9 : 0), T = g.drop - g.take, t = c.w.drop - c.w.take; // > 0: double / take
      return { D, d, T, t, close: Math.abs(D) < 0.25 };
    });
    const err = (X, x) => (X > 0 === x > 0 || Math.abs(X) < 0.001 ? 0 : Math.abs(X));
    console.log(`${name}: ${rows.length} | double or roll: agree ${pc(rows, (r) => !err(r.D, r.d))}, costs ${avg(rows.map((r) => err(r.D, r.d)))} | take or drop: agree ${pc(rows, (r) => !err(r.T, r.t))}, costs ${avg(rows.map((r) => err(r.T, r.t)))}`);
    for (const L of [0.02, 0.04, 0.08, 0.16]) {
      // the coach speaks when a decision costs >= L by its own reckoning: how often would it object to the right one?
      const wrongD = rows.filter((r) => (r.D > 0 ? -r.d : r.d) >= L), wrongT = rows.filter((r) => (r.T > 0 ? -r.t : r.t) >= L);
      const bad = rows.filter((r) => Math.abs(r.D) >= L), got = bad.filter((r) => (r.D > 0 ? r.d : -r.d) >= L), badT = rows.filter((r) => Math.abs(r.T) >= L), gotT = badT.filter((r) => (r.T > 0 ? r.t : -r.t) >= L);
      console.log(`  ${L}: objects to the right cube action ${(100 * wrongD.length / rows.length).toFixed(1)}%, to the right answer ${(100 * wrongT.length / rows.length).toFixed(1)}%; catches wrong ones ${(100 * got.length / bad.length).toFixed(0)}%, ${(100 * gotT.length / badT.length).toFixed(0)}%`);
    }
  }
}
