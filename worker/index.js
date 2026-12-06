/**
 * Cloudflare Worker: serves GoTime under /go on branchesthreads.com.
 *
 *   /go/            static UI (embedded in this script by worker/bundle.cjs)
 *   /go/api/new     POST {size} -> {room}   creates a game room
 *   /go/ws?r=CODE   WebSocket to that room's Durable Object
 *
 * One Durable Object per game code holds the whole room (seats, board, chat) and
 * persists it to storage, so games survive evictions and deploys.
 */
import { Room, makeCode } from '../lib/room.js';
import ASSETS from './assets.generated.js';

const PREFIX = '/go';
const CODE_RE = /^[A-Z]{4}$/;
const IDLE_MS = 12 * 60 * 60 * 1000; // forget abandoned games after 12h

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const stubFor = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === PREFIX) return Response.redirect(`${url.origin}${PREFIX}/${url.search}`, 301);
    if (!url.pathname.startsWith(PREFIX + '/')) return new Response('Not found', { status: 404 });
    const sub = url.pathname.slice(PREFIX.length); // "/", "/ws", "/api/new", "/app.js" …

    if (sub === '/ws') {
      const origin = req.headers.get('Origin');
      if (origin && new URL(origin).host !== url.host) return new Response('Forbidden', { status: 403 });
      const code = (url.searchParams.get('r') || '').toUpperCase();
      if (!CODE_RE.test(code)) return new Response('Bad room code', { status: 400 });
      return stubFor(env, code).fetch(req);
    }

    if (sub === '/api/new') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      let size = 19;
      try { size = Number((await req.json()).size); } catch {}
      for (let i = 0; i < 8; i++) {
        const code = makeCode(new Set());
        const r = await stubFor(env, code).fetch(`https://room/init?code=${code}&size=${size}`);
        if (r.ok) return json({ room: code });
      }
      return json({ error: 'Could not allocate a game code, try again.' }, 503);
    }

    if (sub === '/api/games') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      let id = '', codes = [];
      try { const b = await req.json(); id = String(b.id || '').slice(0, 64); codes = Array.isArray(b.rooms) ? b.rooms.slice(0, 30) : []; } catch {}
      codes = [...new Set(codes.map((c) => String(c).toUpperCase()).filter((c) => CODE_RE.test(c)))];
      const results = await Promise.all(codes.map(async (code) => {
        const r = await stubFor(env, code).fetch(`https://room/summary?id=${encodeURIComponent(id)}`);
        return r.ok ? await r.json() : code;
      }));
      return json({ games: results.filter((r) => typeof r === 'object'), missing: results.filter((r) => typeof r === 'string') });
    }

    // Static UI, embedded in the script. "/go/" -> "/index.html".
    const a = ASSETS[sub === '/' ? '/index.html' : sub];
    if (!a) return new Response('Not found', { status: 404 });
    const [type, body, isBinary] = a;
    return new Response(isBinary ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : body, {
      headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' },
    });
  },
};

export class GoRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = null;
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      if (saved) this.room = Room.deserialize(saved);
    });
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      if (this.room) return new Response('exists', { status: 409 });
      this.room = new Room(url.searchParams.get('code'), Number(url.searchParams.get('size')));
      await this.save();
      return new Response('ok');
    }
    if (url.pathname === '/summary') {
      if (!this.room) return new Response('none', { status: 404 });
      return new Response(JSON.stringify(this.room.summary(url.searchParams.get('id') || '')), { headers: { 'Content-Type': 'application/json' } });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    this.attach(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  attach(ws) {
    const conn = { id: null, send: (o) => { try { ws.send(JSON.stringify(o)); } catch {} } };
    let joined = false;
    ws.addEventListener('message', async (ev) => {
      if (typeof ev.data !== 'string' || ev.data.length > 4096) return;
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      if (!this.room) {
        conn.send({ t: 'error', fatal: true, message: 'No game found with that code.' });
        return ws.close(1000, 'no such room');
      }
      if (msg.t === 'join') {
        const id = String(msg.id || '').slice(0, 64);
        if (!id) return;
        conn.id = id; joined = true;
        this.room.join(conn, msg.name);
      } else if (joined) {
        this.room.handle(conn, msg);
      }
      await this.save();
    });
    const drop = () => { if (joined && this.room) { this.room.leave(conn); this.save(); } joined = false; };
    ws.addEventListener('close', drop);
    ws.addEventListener('error', drop);
  }

  async save() {
    if (!this.room) return;
    await this.ctx.storage.put('room', this.room.serialize());
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  // Fires 12h after the last activity: if nobody is connected, forget the game.
  async alarm() {
    if (this.room && this.room.conns.size === 0) {
      this.room = null;
      await this.ctx.storage.deleteAll();
    } else await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }
}
