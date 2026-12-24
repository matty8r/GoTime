# Cube decisions by GNU Backgammon (2-ply): CASES=cubes.json OUT=c0.json PART=0 PARTS=4 gnubg -t -q -p cube.py
import gnubg, json, os
cases = json.load(open(os.environ['CASES'])); part, parts = int(os.environ['PART']), int(os.environ['PARTS'])
gnubg.command('set jacoby off'); gnubg.command('new game'); sd = lambda s: tuple(s[1:26]); out = []
for i, c in enumerate(cases):
    if i % parts != part: continue
    s = c['s']; t = s['target']
    # player 0 is on roll; a cube owned by the player on roll is owner 0, in the middle -1
    ci = gnubg.cubeinfo(s['value'], 0 if s['owner'] == 1 else -1, 0, t, tuple(t - a for a in s['away']) if t else (0, 0), 0)
    ci['jacoby'] = 0
    r = gnubg.cfevaluate((sd(c['opp']), sd(c['me'])), ci, gnubg.evalcontext(1, 2, 1, 1, 0.0))
    if len(out) == 0 and part == 0: print(ci, r)
    out.append(dict(i=i, roll=r[1], take=r[2], drop=r[3], p=list(gnubg.evaluate((sd(c['opp']), sd(c['me'])), ci, gnubg.evalcontext(0, 2, 1, 1, 0.0)))))
json.dump(out, open(os.environ['OUT'], 'w'))
