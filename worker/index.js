/**
 * Cloudflare Worker: serves GoTime under /go on branchesthreads.com.
 *
 *   /go/            static UI (embedded in this script by worker/bundle.cjs)
 *   /go/api/new     POST {size} -> {room}   creates a game room
 *   /go/ws?r=CODE   WebSocket to that room's Durable Object
 *   /go/api/friends, /go/api/challenge   people you've played, and challenging them
 *
 * One Durable Object per game code holds the whole room (seats, board, chat) and
 * persists it to storage, so games survive evictions and deploys. Sockets use the WebSocket
 * Hibernation API: an idle room leaves memory (and stops being billed) while players stay connected.
 */
import { Room, makeCode } from '../lib/room.js';
import ASSETS from './assets.generated.js';
import { json, peopleApi, GoClient, CODE_RE } from './people.mjs';
import { roomHost } from './roomhost.mjs';
import { Judge } from '../coach/judge.mjs';
import ENGINE from '../coach/engine.wasm';

export { GoClient };

const PREFIX = '/go';

const stubFor = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));
const sizeOf = (b) => ([9, 13, 19].includes(Number(b.size)) ? Number(b.size) : 19);

async function newRoom(env, query) {
  for (let i = 0; i < 8; i++) {
    const code = makeCode(new Set());
    if ((await stubFor(env, code).fetch(`https://room/init?code=${code}&${query}`)).ok) return code;
  }
  return '';
}

// What the shared friends/challenge/games endpoints need to know about this game.
const GAME = {
  stub: stubFor,
  create: (env, b) => newRoom(env, `size=${sizeOf(b)}`),
  extra: (b) => ({ size: sizeOf(b) }),
  blurb: (b) => `A ${sizeOf(b)}×${sizeOf(b)} game is waiting. Tap to play.`,
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Universal Links: lets an iOS app claim branchesthreads.com/go/... links. Set APPLE_APP_ID ("TEAMID.bundle.id").
    if (url.pathname === '/.well-known/apple-app-site-association') {
      if (!env.APPLE_APP_ID) return fetch(req); // not configured: leave it to whatever the site serves
      const details = [{ appIDs: [env.APPLE_APP_ID], components: [{ '/': PREFIX + '/*' }] }];
      if (env.BACKGAMMON_APP_ID) details.push({ appIDs: [env.BACKGAMMON_APP_ID], components: [{ '/': '/backgammon/*' }] });
      return json({ applinks: { details } });
    }
    if (url.pathname === PREFIX) return Response.redirect(`${url.origin}${PREFIX}/${url.search}`, 301);
    if (!url.pathname.startsWith(PREFIX + '/')) return new Response('Not found', { status: 404 });
    // /api/v1/... is the stable name for native clients; /api/... is the same thing.
    const sub = url.pathname.slice(PREFIX.length).replace(/^\/api\/v1\//, '/api/'); // "/", "/ws", "/api/new", "/app.js" …

    if (sub === '/ws') {
      const origin = req.headers.get('Origin');
      if (origin && new URL(origin).host !== url.host) return new Response('Forbidden', { status: 403 });
      const code = (url.searchParams.get('r') || '').toUpperCase();
      if (!CODE_RE.test(code)) return new Response('Bad room code', { status: 400 });
      return stubFor(env, code).fetch(req);
    }

    if (sub === '/api/new') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      let size = 19, vs = '', as = 1;
      try { const b = await req.json(); size = Number(b.size); if (b.vs && (b.vs.level === 'basic' || b.vs.level === 'medium')) { vs = b.vs.level; as = b.vs.color === 2 ? 2 : 1; } } catch {}
      const room = await newRoom(env, `size=${size}&vs=${vs}&as=${as}`);
      if (room) return json({ room });
      return json({ error: 'Could not allocate a game code, try again.' }, 503);
    }

    const people = await peopleApi(sub, req, env, GAME); // friends, challenges, your games, push, moving device
    if (people) return people;

    // Static UI, embedded in the script. "/go/" -> "/index.html".
    const a = ASSETS[sub === '/' ? '/index.html' : sub];
    if (!a) return new Response('Not found', { status: 404 });
    const [type, body, isBinary] = a;
    return new Response(isBinary ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : body, {
      headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' },
    });
  },
};

// The coach, shared by every room this isolate runs. Its network (6 MB) is a static asset, to keep it out of the script.
let judge = null;
const loadJudge = (env) => (judge ||= env.NET.fetch('https://net/b10.bin').then(async (r) => {
  if (!r.ok) throw new Error('coach network: ' + r.status);
  return new Judge(ENGINE, await r.arrayBuffer());
}).catch((e) => { judge = null; throw e; }));

export class GoRoom extends roomHost({
  judge: loadJudge,
  load: (saved) => Room.deserialize(saved),
  create: (q) => {
    const room = new Room(q.get('code'), Number(q.get('size')));
    if (q.get('vs')) room.addBot(q.get('vs'), Number(q.get('as')) === 2 ? 2 : 1);
    return room;
  },
}) {}
