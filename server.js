const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { Rooms } = require('./lib/room.js');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const SHARED = path.join(__dirname, 'shared');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function serve(req, res) {
  if (req.method === 'POST' && new URL(req.url, 'http://x').pathname === '/api/new') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1024) req.destroy(); });
    req.on('end', () => {
      let size = 19; try { size = Number(JSON.parse(body).size); } catch {}
      const room = rooms.create(size);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ room: room.code }));
    });
    return;
  }
  if (req.method === 'POST' && new URL(req.url, 'http://x').pathname === '/api/games') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let id = '', codes = [];
      try { const b = JSON.parse(body); id = String(b.id || ''); codes = Array.isArray(b.rooms) ? b.rooms.slice(0, 30) : []; } catch {}
      const games = [], missing = [];
      for (const c of codes) { const r = rooms.get(c); if (r) games.push(r.summary(id)); else missing.push(c); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ games, missing }));
    });
    return;
  }
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  // The rules engine is shared with the browser, so serve it from /go.js.
  const file = p === '/go.js' ? path.join(SHARED, 'go.js') : path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC) && !file.startsWith(SHARED)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const rooms = new Rooms();
const server = http.createServer(serve);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws) => {
  const conn = { id: null, room: null, send: (o) => ws.readyState === 1 && ws.send(JSON.stringify(o)) };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'join') {
      const id = String(msg.id || '').slice(0, 64);
      if (!id) return;
      if (conn.room) conn.room.leave(conn);
      conn.id = id;
      const room = rooms.get(msg.room);
      if (!room) return conn.send({ t: 'error', fatal: true, message: `No game found with code ${String(msg.room || '').toUpperCase().slice(0, 6)}.` });
      conn.room = room;
      room.join(conn, msg.name);
      return;
    }
    if (conn.room) conn.room.handle(conn, msg);
  });

  ws.on('close', () => { if (conn.room) conn.room.leave(conn); });
  ws.on('error', () => {});
});

// Keep connections alive through proxies / flaky phone networks.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`GoTime listening on http://localhost:${PORT}`));
}
module.exports = { server };
