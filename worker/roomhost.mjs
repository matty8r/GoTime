/**
 * The Durable Object that hosts one game table, for any game whose room class follows lib/room.js.
 * load(saved) rebuilds a room from room.serialize(); create(searchParams) makes a new one from /init.
 */
import { clientFor, askClient, validId } from './people.mjs';

const HOUR_MS = 60 * 60 * 1000;
// How long a room with nobody connected is kept after its last activity is room.keepMs(): a month for a game in play
// (friends often play a move a day), a week for one nobody joined or that's over. Reminders and the expiry warning
// come from room.nextNotice() / sendNotices().

// coach, optional: { stub(env, code) -> the object that judges moves (coach/worker.js), ask(room, m) -> what to send it }.
// It may be killed and restarted at any time, so it's asked twice, and without an answer the game simply goes on unjudged.
const COACH_TRIES = [4500, 3500]; // ms

export const roomHost = ({ load, create, coach }) => class {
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
        this.room = this.hook(load(saved));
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
      this.room = this.hook(create(url.searchParams));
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
      if (msg.t === 'move' || msg.t === 'pass') await this.consult(conn, msg);
      if (!this.room) return;
      this.room.handle(conn, msg);
    }
    this.remember(ws, conn);
    await this.save();
    if (msg.t !== 'chat' && msg.t !== 'away') this.ponder();
  }

  /** The position being decided, so that an answer that comes too late isn't used for another. */
  position() { const r = this.room; return r && `${r.gameNo}:${r.game.moveNumber}:${r.phase}`; }

  /** Before a coached player's move is handled: ask the coach about it, and give the room its answer as room.judge. */
  async consult(conn, msg) {
    const room = this.room; if (!coach) return;
    const n = room.size, m = msg.t === 'pass' ? n * n : msg.y * n + msg.x, at = this.position();
    let v = null;
    room.judge = { verdict: (r, move) => (move === m && this.position() === at ? v : null) };
    const known = room.verdict && room.verdict.key === `${room.game.moveNumber}:${m}`;
    if (known || !room.coachWanted() || room.colorOf(conn.id) !== room.game.turn || !Number.isInteger(m) || m < 0 || m > n * n || (m < n * n && room.game.board[m])) return;
    const judge = room.judge;
    v = await this.askCoach('/verdict', m, COACH_TRIES);
    if (this.room) this.room.judge = judge; // another message may have come and gone meanwhile
  }

  async askCoach(path, m, tries) {
    const body = JSON.stringify(coach.ask(this.room, m)), code = this.room.code;
    for (const ms of tries) {
      try {
        const stub = coach.stub(this.env, code); if (!stub) return null;
        const r = await stub.fetch('https://coach' + path, { method: 'POST', body, signal: AbortSignal.timeout(ms) });
        if (r.ok) return await r.json();
      } catch (e) { console.warn('coach', path, String(e)); }
    }
    return null;
  }

  /** Let the coach read ahead while a coached player is deciding. */
  ponder() {
    if (!coach || !this.room || !this.room.coachWanted() || !this.room.conns.size) return;
    const key = this.position();
    if (this.pondering === key) return;
    this.pondering = key;
    this.ctx.waitUntil(this.askCoach('/think', undefined, [10000]));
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
      await this.save();
      return this.ponder();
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
};
