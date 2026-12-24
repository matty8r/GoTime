# Grades cases.json with GNU Backgammon (2-ply): CASES=cases.json OUT=x.json PART=0 PARTS=4 gnubg -t -q -p bench.py
import gnubg, json, os
cases = json.load(open(os.environ['CASES'])); part, parts = int(os.environ['PART']), int(os.environ['PARTS'])
gnubg.command('new game')
ci = gnubg.cubeinfo()
def ec(p): return gnubg.evalcontext(0, p, 1, 1, 0.0)
def sd(s): return tuple(s[1:26])
def after(c, plies):  # the opponent is on roll; board = (not on roll, on roll)
    return -gnubg.evaluate((sd(c['me']), sd(c['opp'])), ci, ec(plies))[5]
out = []
for i, k in enumerate(cases):
    if i % parts != part: continue
    ps = [p for p in k['plays']]
    e0 = [after(p, 0) if p['me'][0] < 15 else 1 + (p['opp'][0] == 0) for p in ps]
    want = set(sorted(range(len(ps)), key=lambda j: -e0[j])[:6]) | {0, k['deep'], k['played']}
    e = {j: (after(ps[j], 2) if ps[j]['me'][0] < 15 else e0[j]) for j in want}
    b = max(e.values())
    out.append(dict(i=i, ours=b - e[0], deep=b - e[k['deep']], played=b - e[k['played']], coach=k['loss'], value=b, best=max(e, key=e.get)))
json.dump(out, open(os.environ['OUT'], 'w'))
