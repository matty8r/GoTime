/**
 * The coach as its own Cloudflare Worker, "gotime-coach". It has no address on the web; only the game's Worker can reach it.
 *
 * It's separate because Cloudflare may kill and restart a script that computes this hard, usually once, a few seconds after
 * it wakes. In here that costs a retry. In the game's own Worker it would drop every player's connection.
 *
 * One object per game table, holding nothing: POST /think or /verdict with ask(room) from coach/ask.mjs.
 */
import { Judge } from './judge.mjs';
import ENGINE from './engine.wasm';
import NET from './net/b10.bin';

let judge = null; // shared by every table this process serves
const theJudge = () => (judge ||= new Judge(ENGINE, NET));

export class GoCoach {
  constructor() { this.asked = 0; }

  async fetch(req) {
    const room = await req.json(), n = ++this.asked;
    if (new URL(req.url).pathname === '/verdict') return Response.json(theJudge().verdict(room, room.m));
    // Read ahead in small steps, so that a verdict can get in between, until something newer is asked.
    for (let i = 0; i < 20 && n === this.asked; i++) { // a limit, in case other tables keep borrowing the judge
      if (theJudge().think(room)) break;
      await new Promise((r) => setTimeout(r, 1));
    }
    return Response.json(null);
  }
}

export default { fetch: () => new Response('Not found', { status: 404 }) };
