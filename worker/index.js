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
import { Room, makeCode, cleanName } from '../lib/room.js';
import ASSETS from './assets.generated.js';
import { sendPush, allowedEndpoint } from './webpush.mjs';
import { sendApns, apnsConfigured, validApnsToken } from './apns.mjs';

const PREFIX = '/go';
const CODE_RE = /^[A-Z]{4}$/;
const IDLE_MS = 12 * 60 * 60 * 1000; // challenges lapse after 12h
const HOUR_MS = 60 * 60 * 1000;
// How long a room with nobody connected is kept after its last activity is room.keepMs(): a month for a game in play
// (friends often play a move a day), a week for one nobody joined or that's over. Reminders and the expiry warning
// come from room.nextNotice() / sendNotices().
const CHALLENGE_GAP_MS = 60 * 1000; // one challenge per friend per minute

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const stubFor = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));
const clientFor = (env, name) => env.CLIENTS.get(env.CLIENTS.idFromName(name));
const validId = (id) => typeof id === 'string' && id.length >= 8 && id.length <= 64;
const XFER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const readJson = async (req) => { try { return await req.json(); } catch { return {}; } };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Universal Links: lets an iOS app claim branchesthreads.com/go/... links. Set APPLE_APP_ID ("TEAMID.bundle.id").
    if (url.pathname === '/.well-known/apple-app-site-association') {
      if (!env.APPLE_APP_ID) return fetch(req); // not configured: leave it to whatever the site serves
      return json({ applinks: { details: [{ appIDs: [env.APPLE_APP_ID], components: [{ '/': PREFIX + '/*' }] }] } });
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
      for (let i = 0; i < 8; i++) {
        const code = makeCode(new Set());
        const r = await stubFor(env, code).fetch(`https://room/init?code=${code}&size=${size}&vs=${vs}&as=${as}`);
        if (r.ok) return json({ room: code });
      }
      return json({ error: 'Could not allocate a game code, try again.' }, 503);
    }

    if (sub === '/api/push/key') return json({ key: env.VAPID_PUBLIC && env.VAPID_PRIVATE_JWK ? env.VAPID_PUBLIC : null });

    if (sub === '/api/push/subscribe' || sub === '/api/push/unsubscribe') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      const endpoint = sub === '/api/push/subscribe' ? b.sub && b.sub.endpoint : b.endpoint;
      if (sub === '/api/push/subscribe' && !allowedEndpoint(endpoint, env.ALLOW_LOCAL_PUSH === '1')) return json({ error: 'unsupported push service' }, 400);
      const r = await clientFor(env, 'c:' + b.id).fetch('https://client' + sub.replace('/api/push', ''), { method: 'POST', body: JSON.stringify(b) });
      return json({ ok: r.ok }, r.ok ? 200 : 400);
    }

    if (sub === '/api/push/register' || sub === '/api/push/unregister') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      if (b.kind !== 'apns' || !validApnsToken(b.token)) return json({ error: 'bad device' }, 400);
      const r = await clientFor(env, 'c:' + b.id).fetch('https://client' + sub.replace('/api/push', ''), { method: 'POST', body: JSON.stringify({ token: b.token, sandbox: !!b.sandbox }) });
      return json({ ok: r.ok }, r.ok ? 200 : 400);
    }

    if (sub === '/api/push/status') { // lets an app check its own registration and the last answer Apple gave
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      const r = await clientFor(env, 'c:' + b.id).fetch('https://client/status', { method: 'POST', body: '{}' });
      return new Response(r.body, { headers: { 'Content-Type': 'application/json' } });
    }

    if (sub === '/api/transfer') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      const payload = JSON.stringify({ id: b.id, name: String(b.name || '').slice(0, 16), rooms: (Array.isArray(b.rooms) ? b.rooms : []).map(normCode).filter((c) => CODE_RE.test(c)).slice(0, 30) });
      for (let i = 0; i < 8; i++) {
        let code = ''; const rnd = crypto.getRandomValues(new Uint8Array(8));
        for (const x of rnd) code += XFER_ALPHABET[x % XFER_ALPHABET.length];
        const r = await clientFor(env, 't:' + code).fetch('https://client/transfer', { method: 'POST', body: payload });
        if (r.ok) return json({ code: code.slice(0, 4) + '-' + code.slice(4), expiresInMinutes: 10 });
      }
      return json({ error: 'Could not make a code, try again.' }, 503);
    }

    if (sub === '/api/claim') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const code = normCode((await readJson(req)).code);
      if (code.length !== 8) return json({ error: 'That code doesn’t look right.' }, 400);
      const r = await clientFor(env, 't:' + code).fetch('https://client/claim', { method: 'POST', body: '{}' });
      if (!r.ok) return json({ error: 'That code is wrong or has expired.' }, 404);
      return new Response(r.body, { headers: { 'Content-Type': 'application/json' } });
    }

    // People you've played, and challenges waiting for you. Friends are named by an opaque handle, never their id.
    if (sub === '/api/friends') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      const mine = await askClient(env, b.id, '/friends');
      const friends = await Promise.all(mine.friends.map(async (f) => ({
        friend: f.handle, name: f.name, lastPlayed: f.at, reachable: await reachable(env, f.id),
      })));
      return json({ friends, challenges: mine.challenges });
    }

    if (sub === '/api/challenge') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      const b = await readJson(req);
      if (!validId(b.id)) return json({ error: 'bad id' }, 400);
      const f = await askClient(env, b.id, '/challenging', { handle: String(b.friend || '') });
      if (f.error) return json({ error: f.error }, f.status);
      const size = [9, 13, 19].includes(Number(b.size)) ? Number(b.size) : 19;
      const name = cleanName(b.name);
      const notify = await reachable(env, f.id);
      let room = '';
      for (let i = 0; i < 8 && !room; i++) {
        const code = makeCode(new Set());
        if ((await stubFor(env, code).fetch(`https://room/init?code=${code}&size=${size}`)).ok) room = code;
      }
      if (!room) return json({ error: 'Could not allocate a game code, try again.' }, 503);
      // Without notifications we can't reach them, so leave their seat open for an invite link.
      if (!notify) return json({ room, sent: false });
      await stubFor(env, room).fetch('https://room/challenge', { method: 'POST', body: JSON.stringify({ from: { id: b.id, name }, to: { id: f.id, name: f.name } }) });
      await askClient(env, f.id, '/challenged', { room, from: name, size });
      const pushed = await askClient(env, f.id, '/push', { title: `${name} challenges you`, body: `A ${size}×${size} game is waiting. Tap to play.`, room });
      return json({ room, sent: pushed.sent > 0 });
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

const askClient = async (env, id, path, body = {}) =>
  (await clientFor(env, 'c:' + id).fetch('https://client' + path, { method: 'POST', body: JSON.stringify(body) })).json();

const reachable = async (env, id) => {
  const s = await askClient(env, id, '/status');
  return (s.apns > 0 && apnsConfigured(env)) || (s.web > 0 && !!env.VAPID_PRIVATE_JWK);
};

export class GoRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.room = null;
    this.botAt = 0; // when the computer player should next act (0 = nothing pending)
    this.conns = new Map(); // socket -> the connection object the Room knows about
    // Answer keepalives without waking a hibernating room. Matches the clients' exact text.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      if (saved) {
        this.room = this.hook(Room.deserialize(saved));
        if (this.room.botNeeded()) { this.botAt = Date.now() + 1500; await ctx.storage.setAlarm(this.botAt); }
      }
      // Waking from hibernation: the sockets are still open, so put their players back in the room.
      for (const ws of ctx.getWebSockets()) this.connFor(ws);
    });
  }

  // Push notifications are delivered by the recipient's own GoClient object.
  hook(room) {
    room.requestBot = (ms) => { this.botAt = Date.now() + ms; };
    room.notify = (toId, payload) => {
      this.ctx.waitUntil(
        clientFor(this.env, 'c:' + toId).fetch('https://client/push', { method: 'POST', body: JSON.stringify(payload) }).catch(() => {}),
      );
    };
    room.nudge = async (toId, payload) => {
      if (!validId(toId)) return false;
      const r = await askClient(this.env, toId, '/push', payload);
      return r.sent > 0;
    };
    room.met = (a, b) => {
      if (!validId(a.id) || !validId(b.id)) return;
      this.ctx.waitUntil(Promise.all([
        askClient(this.env, a.id, '/met', { id: b.id, name: b.name }),
        askClient(this.env, b.id, '/met', { id: a.id, name: a.name }),
      ]).catch(() => {}));
    };
    return room;
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      if (this.room) return new Response('exists', { status: 409 });
      this.room = this.hook(new Room(url.searchParams.get('code'), Number(url.searchParams.get('size'))));
      const vs = url.searchParams.get('vs');
      if (vs) this.room.addBot(vs, Number(url.searchParams.get('as')) === 2 ? 2 : 1);
      await this.save();
      return new Response('ok');
    }
    if (url.pathname === '/challenge') {
      if (!this.room) return new Response('none', { status: 404 });
      const { from, to } = await req.json();
      this.room.challenge(from, to);
      await this.save();
      return new Response('ok');
    }
    if (url.pathname === '/summary') {
      if (!this.room) return new Response('none', { status: 404 });
      // Games that began before friends were recorded count too, once a player lists them.
      // (Stored without save(), so listing a game doesn't postpone its expiry.)
      if (this.room.colorOf(url.searchParams.get('id') || '') && this.room.pair()) await this.ctx.storage.put('room', this.room.serialize());
      return new Response(JSON.stringify(this.room.summary(url.searchParams.get('id') || '')), { headers: { 'Content-Type': 'application/json' } });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ code: (url.searchParams.get('r') || '').toUpperCase(), joined: false });
    return new Response(null, { status: 101, webSocket: client });
  }

  // The attachment survives hibernation; the connection object is rebuilt from it.
  connFor(ws) {
    let conn = this.conns.get(ws);
    if (conn) return conn;
    const a = ws.deserializeAttachment() || {};
    conn = { id: a.id || null, away: !!a.away, joined: !!a.joined, code: a.code, send: (o) => { try { ws.send(JSON.stringify(o)); } catch {} } };
    this.conns.set(ws, conn);
    if (conn.joined && this.room) this.room.conns.add(conn);
    return conn;
  }

  remember(ws, { code, id, joined, away }) {
    try { ws.serializeAttachment({ code, id, joined, away }); } catch {}
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 4096) return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const conn = this.connFor(ws);
    if (!this.room) {
      conn.send({ t: 'error', fatal: true, room: conn.code, message: 'No game found with that code.' });
      return ws.close(1000, 'no such room');
    }
    if (msg.t === 'join') {
      const id = String(msg.id || '').slice(0, 64);
      if (!id) return;
      conn.id = id; conn.joined = true;
      this.room.join(conn, msg.name);
    } else if (conn.joined) {
      this.room.handle(conn, msg);
    }
    this.remember(ws, conn);
    await this.save();
  }

  async webSocketClose(ws, code) {
    try { ws.close(code, 'closing'); } catch {} // finish the closing handshake (some codes can't be echoed)
    await this.drop(ws);
  }

  async webSocketError(ws) { await this.drop(ws); }

  async drop(ws) {
    const conn = this.connFor(ws);
    this.conns.delete(ws);
    const joined = conn.joined;
    conn.joined = false;
    this.remember(ws, conn);
    if (joined && this.room) { this.room.leave(conn); await this.save(); }
  }

  async save() {
    if (!this.room) return;
    await this.ctx.storage.put('room', this.room.serialize());
    await this.ctx.storage.setAlarm(this.botAt || this.nextAt());
  }

  /** The next time the room needs waking with no one in it: a reminder, a warning, or forgetting it. */
  nextAt() {
    const r = this.room;
    return Math.max(Date.now() + 1000, Math.min(r.touched + r.keepMs(), r.nextNotice()));
  }

  // Runs the computer player when it is due; otherwise sends any reminders or expiry warning due, and forgets a
  // game nobody is in once it has been quiet for room.keepMs().
  async alarm() {
    if (this.room && this.botAt) {
      // Woken early (the constructor has just rescheduled the computer's turn): wait for it.
      if (Date.now() < this.botAt - 100) return this.ctx.storage.setAlarm(this.botAt);
      this.botAt = 0;
      this.room.botStep();
      return this.save();
    }
    if (!this.room) return;
    const now = Date.now();
    const notices = this.room.nextNotice();
    if (now >= notices - 1000) this.room.sendNotices(now);
    // Only forget a game that has really been quiet that long (alarms set under an older rule may fire early).
    if (now >= this.room.touched + this.room.keepMs() - 1000) {
      if (this.room.conns.size === 0) {
        this.room = null;
        return this.ctx.storage.deleteAll();
      }
      this.room.touched = now; // someone's here: that counts as activity
    }
    await this.ctx.storage.put('room', this.room.serialize());
    await this.ctx.storage.setAlarm(Math.max(this.nextAt(), now + HOUR_MS / 60));
  }
}

/**
 * One per person (named "c:<clientId>") holding their push subscriptions, and one per
 * transfer code (named "t:<CODE>") that lives for 10 minutes and can be claimed once.
 */
export class GoClient {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    const url = new URL(req.url);
    const b = await req.json().catch(() => ({}));
    const st = this.ctx.storage;
    const ok = (o = {}) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });

    switch (url.pathname) {
      case '/subscribe': {
        const sub = b.sub;
        if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return new Response('bad sub', { status: 400 });
        const subs = ((await st.get('subs')) || []).filter((s) => s.endpoint !== sub.endpoint);
        subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
        await st.put('subs', subs.slice(-5));
        return ok();
      }
      case '/unsubscribe': {
        await st.put('subs', ((await st.get('subs')) || []).filter((s) => s.endpoint !== b.endpoint));
        return ok();
      }
      case '/register': { // an iOS app's APNs token
        if (!validApnsToken(b.token)) return new Response('bad token', { status: 400 });
        const devs = ((await st.get('apns')) || []).filter((d) => d.token !== b.token);
        devs.push({ token: b.token, sandbox: !!b.sandbox });
        await st.put('apns', devs.slice(-5));
        return ok();
      }
      case '/met': { // someone this person has played
        const all = (await st.get('friends')) || [];
        const old = all.find((f) => f.id === b.id);
        const entry = { id: b.id, name: b.name, handle: old ? old.handle : crypto.randomUUID(), at: Date.now(), asked: old ? old.asked : 0 };
        await st.put('friends', [entry, ...all.filter((f) => f.id !== b.id)].slice(0, 20));
        return ok();
      }
      case '/friends': {
        const challenges = ((await st.get('challenges')) || []).filter((c) => Date.now() - c.at < IDLE_MS);
        return ok({ friends: (await st.get('friends')) || [], challenges });
      }
      case '/challenging': { // this person wants to challenge one of their friends
        const all = (await st.get('friends')) || [];
        const f = all.find((x) => x.handle === b.handle);
        if (!f) return ok({ error: 'You can only challenge people you’ve played.', status: 404 });
        if (Date.now() - (f.asked || 0) < CHALLENGE_GAP_MS) return ok({ error: `You just challenged ${f.name}. Give it a minute.`, status: 429 });
        f.asked = Date.now();
        await st.put('friends', all);
        return ok({ id: f.id, name: f.name });
      }
      case '/challenged': {
        const list = ((await st.get('challenges')) || []).filter((c) => Date.now() - c.at < IDLE_MS);
        list.push({ room: b.room, from: b.from, size: b.size, at: Date.now() });
        await st.put('challenges', list.slice(-10));
        return ok();
      }
      case '/status': {
        return ok({ apns: ((await st.get('apns')) || []).length, web: ((await st.get('subs')) || []).length, last: (await st.get('apnsLast')) || null });
      }
      case '/unregister': {
        await st.put('apns', ((await st.get('apns')) || []).filter((d) => d.token !== b.token));
        return ok();
      }
      case '/push': {
        const subs = (await st.get('subs')) || [], devs = (await st.get('apns')) || [];
        const payload = { title: String(b.title || 'GoTime').slice(0, 80), body: String(b.body || '').slice(0, 160), room: b.room };
        let sent = 0;
        if (subs.length && this.env.VAPID_PRIVATE_JWK) {
          const allowLocal = this.env.ALLOW_LOCAL_PUSH === '1';
          const results = await Promise.all(subs.map((s) => (allowedEndpoint(s.endpoint, allowLocal)
            ? sendPush(s, payload, this.env).catch(() => 0) : Promise.resolve(410))));
          const keep = subs.filter((_, i) => results[i] !== 404 && results[i] !== 410);
          if (keep.length !== subs.length) await st.put('subs', keep);
          sent += results.filter((r) => r >= 200 && r < 300).length;
        }
        if (devs.length && apnsConfigured(this.env)) {
          const results = await Promise.all(devs.map((d) => sendApns(d, payload, this.env).catch(() => ({ status: 0 }))));
          const keep = devs.filter((_, i) => !results[i].gone);
          if (keep.length !== devs.length) await st.put('apns', keep);
          await st.put('apnsLast', { status: results[0].status, reason: results[0].reason || '', at: Date.now() }); // for /api/push/status
          sent += results.filter((r) => r.status === 200).length;
        }
        return ok({ sent });
      }
      case '/transfer': {
        if (await st.get('xfer')) return new Response('exists', { status: 409 });
        await st.put('xfer', b);
        await st.setAlarm(Date.now() + 10 * 60 * 1000);
        return ok();
      }
      case '/claim': {
        const x = await st.get('xfer');
        if (!x) return new Response('none', { status: 404 });
        await st.deleteAll();
        return ok(x);
      }
    }
    return new Response('not found', { status: 404 });
  }

  // Transfer codes expire. (Client objects never set an alarm.)
  async alarm() { await this.ctx.storage.deleteAll(); }
}
