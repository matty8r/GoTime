/**
 * Cloudflare Worker: serves BackgammonTime under /backgammon on branchesthreads.com.
 * The same shape as GoTime's Worker, and it shares its parts: ../../worker/roomhost.mjs (one Durable Object per
 * table) and ../../worker/people.mjs (friends, challenges, push). Only the table itself is backgammon's own.
 */
import { Table, makeCode, BOTS, TARGETS } from '../lib/table.js';
import ASSETS from './assets.generated.js';
import { json, readJson, peopleApi, GoClient, CODE_RE, localName } from '../../worker/people.mjs';
import { roomHost } from '../../worker/roomhost.mjs';

export { GoClient };

const PREFIX = '/backgammon';
const stub = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

/** The table's rules from a request body, as a query for /init. Cube off and no limit unless asked for. */
const rulesQuery = (b) => `cube=${b.cube ? 1 : 0}&to=${TARGETS.includes(b.target) ? b.target : 0}`;

async function newTable(env, query = '') {
  for (let i = 0; i < 8; i++) {
    const code = makeCode(new Set());
    if ((await stub(env, code).fetch(`https://room/init?code=${code}&${query}`)).ok) return code;
  }
  return '';
}

// What the shared friends/challenge/games endpoints need to know about this game.
const GAME = { stub, create: (env, b) => newTable(env, rulesQuery(b)), extra: () => ({}), blurb: () => 'A game of backgammon is waiting. Tap to play.' };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === PREFIX) return Response.redirect(`${url.origin}${PREFIX}/${url.search}`, 301);
    if (!url.pathname.startsWith(PREFIX + '/')) return new Response('Not found', { status: 404 });
    const sub = url.pathname.slice(PREFIX.length).replace(/^\/api\/v1\//, '/api/');

    if (sub === '/ws') {
      const origin = req.headers.get('Origin');
      if (origin && new URL(origin).host !== url.host) return new Response('Forbidden', { status: 403 });
      const code = (url.searchParams.get('r') || '').toUpperCase();
      if (!CODE_RE.test(code)) return new Response('Bad room code', { status: 400 });
      return stub(env, code).fetch(req);
    }
    if (sub === '/api/new') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = (await readJson(req)) || {}, level = b.vs && Object.hasOwn(BOTS, b.vs.level) ? b.vs.level : '';
      const room = await newTable(env, rulesQuery(b) + (level ? `&vs=${level}&as=${b.vs.color === 2 ? 2 : 1}` : `&local=${localName(b)}`));
      return room ? json({ room }) : json({ error: 'Could not allocate a game code, try again.' }, 503);
    }
    const people = await peopleApi(sub, req, env, GAME);
    if (people) return people;

    const a = ASSETS[sub === '/' ? '/index.html' : sub];
    if (!a) return new Response('Not found', { status: 404 });
    const [type, body, isBinary] = a;
    return new Response(isBinary ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : body, { headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } });
  },
};

export class BgTable extends roomHost({
  load: (saved) => Table.deserialize(saved),
  create: (q) => {
    const t = new Table(q.get('code'), { cube: q.get('cube') === '1', target: Number(q.get('to')) });
    if (q.get('vs')) t.addBot(q.get('vs'), Number(q.get('as')) === 2 ? 2 : 1);
    else if (q.get('local')) t.addLocal(q.get('local'));
    return t;
  },
}) {}
