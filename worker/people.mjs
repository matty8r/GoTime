/**
 * People, shared by every game on this server: each person's push registrations, friends and challenges
 * (the GoClient Durable Object), and the HTTP endpoints that only concern them.
 */
import { sendPush, allowedEndpoint } from './webpush.mjs';
import { sendApns, apnsConfigured, validApnsToken } from './apns.mjs';
import { cleanName } from '../lib/room.js';

export const CODE_RE = /^[A-Z]{4}$/;
const IDLE_MS = 12 * 60 * 60 * 1000; // challenges lapse after 12h
const CHALLENGE_GAP_MS = 60 * 1000; // one challenge per friend per minute

export const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
export const clientFor = (env, name) => env.CLIENTS.get(env.CLIENTS.idFromName(name));
export const validId = (id) => typeof id === 'string' && id.length >= 8 && id.length <= 64;
const XFER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The second player's name for two people on one phone, from a new-game request's { local: { name } }; '' if it isn't one. */
export const localName = (b) => (b && b.local ? encodeURIComponent([...String(b.local.name || '')].slice(0, 40).join('').toWellFormed() || 'Player 2') : '');
export const readJson = async (req) => { try { return await req.json(); } catch { return {}; } };

export const askClient = async (env, id, path, body = {}) =>
  (await clientFor(env, 'c:' + id).fetch('https://client' + path, { method: 'POST', body: JSON.stringify(body) })).json();

export const reachable = async (env, id) => {
  const s = await askClient(env, id, '/status');
  return (s.apns > 0 && apnsConfigured(env)) || (s.web > 0 && !!env.VAPID_PRIVATE_JWK);
};

/**
 * Answers the endpoints about a person (push, transfer, claim, friends, challenge, games), or returns null if `sub`
 * isn't one of them. `game` = { stub(env, code), create(env, body) -> code or '', extra(body) stored with a challenge,
 * blurb(body) for its notification }.
 */
export async function peopleApi(sub, req, env, game) {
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
      const name = cleanName(b.name);
      const notify = await reachable(env, f.id);
      const room = await game.create(env, b);
      if (!room) return json({ error: 'Could not allocate a game code, try again.' }, 503);
      // Without notifications we can't reach them, so leave their seat open for an invite link.
      if (!notify) return json({ room, sent: false });
      await game.stub(env, room).fetch('https://room/challenge', { method: 'POST', body: JSON.stringify({ from: { id: b.id, name }, to: { id: f.id, name: f.name } }) });
      await askClient(env, f.id, '/challenged', { room, from: name, ...game.extra(b) });
      const pushed = await askClient(env, f.id, '/push', { title: `${name} challenges you`, body: game.blurb(b), room });
      return json({ room, sent: pushed.sent > 0 });
    }

    if (sub === '/api/games') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      let id = '', codes = [];
      try { const b = await req.json(); id = String(b.id || '').slice(0, 64); codes = Array.isArray(b.rooms) ? b.rooms.slice(0, 30) : []; } catch {}
      codes = [...new Set(codes.map((c) => String(c).toUpperCase()).filter((c) => CODE_RE.test(c)))];
      const results = await Promise.all(codes.map(async (code) => {
        const r = await game.stub(env, code).fetch(`https://room/summary?id=${encodeURIComponent(id)}`);
        return r.ok ? await r.json() : code;
      }));
      return json({ games: results.filter((r) => typeof r === 'object'), missing: results.filter((r) => typeof r === 'string') });
    }
    return null;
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
        list.push({ ...b, at: Date.now() });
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
        const payload = { title: String(b.title || this.env.APP_NAME || 'GoTime').slice(0, 80), body: String(b.body || '').slice(0, 160), room: b.room };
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
