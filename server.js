/* Local preview server. Serves the static files and mimics api/data.js,
   storing the document in .dev-data.json instead of MongoDB, so the app can
   be exercised end to end without a cluster. Not used by Vercel. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8099;
const STORE = path.join(__dirname, '.dev-data.json');
const SECRET = process.env.APP_SECRET || '';

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json'
};

function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch (err) { return null; }
}

function send(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(text);
}

function handleApi(req, res) {
  if (SECRET && req.headers['x-app-secret'] !== SECRET) {
    send(res, 401, { error: 'Wrong or missing passphrase.' });
    return;
  }

  if (req.method === 'GET') {
    send(res, 200, readStore());
    return;
  }

  if (req.method === 'PUT') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch (err) { send(res, 400, { error: 'Bad JSON' }); return; }
      const state = body && body.state;
      if (!state) { send(res, 400, { error: 'Expected a state object.' }); return; }

      const current = readStore();
      const base = Number(body.baseUpdatedAt) || 0;
      if (current && Number(current.updatedAt || 0) > base) {
        send(res, 409, { error: 'Newer data on the server.', state: current });
        return;
      }
      fs.writeFileSync(STORE, JSON.stringify(state, null, 2));
      send(res, 200, { ok: true, updatedAt: state.updatedAt || 0 });
    });
    return;
  }

  send(res, 405, { error: 'Method not allowed.' });
}

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/api/data') { handleApi(req, res); return; }

  if (p === '/') p = '/index.html';
  const file = path.join(__dirname, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'text/plain',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}).listen(PORT, () => console.log('serving on http://127.0.0.1:' + PORT));
