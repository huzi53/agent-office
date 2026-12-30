// Agent Office server: serves the page and streams new hook events (Server-Sent Events).
// Run: node server.js   then open http://localhost:4777
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 4777;
const FILE = path.join(os.homedir(), '.claude', 'agent-office', 'events.jsonl');
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/logic.mjs': ['logic.mjs', 'text/javascript; charset=utf-8'] };

// Complete lines in bytes [from, to) of a file. Each line's id is the byte position just after it,
// so a reconnecting page (Last-Event-ID) resumes exactly where it stopped: nothing lost, nothing twice.
function readLines(file, from, to) {
  if (to <= from) return { lines: [], end: from };
  const buf = Buffer.alloc(to - from), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const lines = []; let start = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 10) {
    const text = buf.toString('utf8', start, i).trim();
    if (text) lines.push({ id: from + i + 1, text });
    start = i + 1;
  }
  return { lines, end: from + start }; // a half-written last line waits for the next read
}

const clients = new Set();
let offset = 0; // end of the last complete line already sent to live pages
const size = () => { try { return fs.statSync(FILE).size; } catch { return 0; } };
const send = (res, l) => res.write(`id: ${l.id}\ndata: ${l.text}\n\n`);

function poll() {
  const s = size();
  if (s < offset) offset = 0; // the hook rotated the file
  if (s === offset) return;
  const { lines, end } = readLines(FILE, offset, s);
  offset = end;
  for (const l of lines) for (const c of clients) send(c, l);
}

if (require.main === module) {
  offset = readLines(FILE, 0, size()).end;
  setInterval(poll, 250);

  http.createServer((req, res) => {
    // only answer to our own address: stops a website reaching this page via DNS rebinding
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return res.writeHead(403).end();
    if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const last = Number(req.headers['last-event-id']);
      const { lines } = readLines(FILE, 0, offset);
      // a reconnect gets only what it missed; a fresh page (or one from before a rotation) gets the whole log, so the plan
      // and the counters are right after a reload in the middle of a long job (the hook keeps the file under 1 MB)
      for (const l of last > 0 && last <= offset ? lines.filter(l => l.id > last) : lines) send(res, l);
      res.write('event: ready\ndata: {}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    const file = STATIC[req.url.split('?')[0]];
    if (!file) return res.writeHead(404).end();
    // This page can read every logged prompt, so it may only run code from here and the 3D library's CDN, and may only
    // talk to this server and the two hosts the robot model comes from. Only itself and the trading dashboard may frame it.
    res.writeHead(200, { 'Content-Type': file[1], 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' blob: https://raw.githubusercontent.com https://threejs.org; img-src 'self' data: blob:; frame-ancestors 'self' http://localhost:3000 http://127.0.0.1:3000" });
    fs.createReadStream(path.join(__dirname, file[0])).pipe(res);
  }).listen(PORT, '127.0.0.1', () => console.log(`Agent Office on http://localhost:${PORT}`));
}

module.exports = { readLines }; // for self-check
