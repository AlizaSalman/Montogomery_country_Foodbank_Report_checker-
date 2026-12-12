/* Staff login for the partner report checker. Plain Node, nothing to install.
     node server/server.js                    start the site
     node server/server.js add-user maria     add someone, or give them a new password
     node server/server.js remove-user maria  remove someone; they are signed out at once
     node server/server.js users              list accounts
   Uploaded reports never reach this server. They are read in the browser. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 3000, HOST = process.env.HOST || '127.0.0.1';
const USERS = process.env.USERS_FILE || path.join(__dirname, '../private/users.json');
const HOURS = 8, TRIES = 5, LOCK_MIN = 15;
const NAME = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/* ---------- accounts: only scrambled (scrypt) passwords are stored ---------- */
function users() {
  let text;
  try { text = fs.readFileSync(USERS, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  return JSON.parse(text);
}
function saveUsers(u) {
  fs.mkdirSync(path.dirname(USERS), { recursive: true, mode: 0o700 });
  fs.writeFileSync(USERS + '.new', JSON.stringify(u, null, 1), { mode: 0o600 }); fs.renameSync(USERS + '.new', USERS);
}
const scramble = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? no(e) : ok(k)));
const own = (o, k) => Object.hasOwn(o, k) ? o[k] : null;
async function passwordOk(name, pw) {
  const u = own(users(), name);
  // Do the same work for an unknown name, so timing doesn't reveal who has an account.
  const got = await scramble(pw, u ? u.salt : 'nobody');
  return crypto.timingSafeEqual(got, u ? Buffer.from(u.hash, 'hex') : Buffer.alloc(32)) && !!u;
}

/* ---------- sessions: kept in memory, so a restart signs everyone out ---------- */
const sessions = new Map(), misses = new Map();
setInterval(() => { const now = Date.now(); for (const [k, s] of sessions) if (s.until < now) sessions.delete(k); for (const [k, m] of misses) if (m.until < now) misses.delete(k); }, 60000).unref();
const token = req => /(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
function who(req) {
  const s = sessions.get(token(req)); if (!s || s.until < Date.now()) return null;
  const u = own(users(), s.name);
  return u && u.hash === s.hash ? s.name : null; // removed, or password changed: signed out
}

/* ---------- pages ---------- */
const APP = path.join(__dirname, '../app');
const FILES = { '/app.js': 'text/javascript', '/engine.js': 'text/javascript', '/sample-data.js': 'text/javascript', '/style.css': 'text/css' };
const HEAD = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
};
const send = (res, code, type, body, more) => { res.writeHead(code, { ...HEAD, 'Content-Type': type + '; charset=utf-8', ...more }); res.end(body); };
const go = (res, to, more) => { res.writeHead(303, { ...HEAD, Location: to, ...more }); res.end(); };
const loginPage = (res, code, error) => send(res, code, 'text/html', fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8').replace('<!--error-->', error ? `<p class="err" role="alert">${error}</p>` : ''));
const homePage = name => fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
  .replace('<!--account-->', `<form class="account" method="post" action="/logout"><span>Signed in as ${name}</span><button>Sign out</button></form>`);
const cookie = (req, value, age) => `session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

async function body(req) {
  let s = ''; for await (const c of req) { s += c; if (s.length > 4096) throw Object.assign(new Error('too big'), { code: 413 }); }
  return new URLSearchParams(s);
}
function sameSite(req) { // refuse forms posted from other websites
  const o = req.headers.origin; if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

async function handle(req, res) {
  const url = req.url.split('?')[0], name = who(req);
  if (req.method === 'POST') {
    if (!sameSite(req)) return send(res, 403, 'text/plain', 'Refused');
    if (url === '/logout') { sessions.delete(token(req)); return go(res, '/login', { 'Set-Cookie': cookie(req, '', 0) }); }
    if (url !== '/login') return send(res, 404, 'text/plain', 'Not found');
    const f = await body(req), user = (f.get('user') || '').trim().toLowerCase(), pw = f.get('password') || '';
    const m = misses.get(user);
    if (m && m.n >= TRIES && m.until > Date.now()) return loginPage(res, 429, `Too many tries. Wait ${LOCK_MIN} minutes, then try again.`);
    // Count the try before checking it, so many at once can't slip through.
    if (misses.size > 10000) misses.clear();
    misses.set(user, { n: (m && m.until > Date.now() ? m.n : 0) + 1, until: Date.now() + LOCK_MIN * 60000 });
    if (!await passwordOk(user, pw)) return loginPage(res, 401, 'That username and password don’t match.');
    misses.delete(user);
    const t = crypto.randomBytes(32).toString('hex');
    sessions.set(t, { name: user, hash: users()[user].hash, until: Date.now() + HOURS * 3600000 });
    return go(res, '/', { 'Set-Cookie': cookie(req, t, HOURS * 3600) });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Not allowed');
  if (url === '/login') return name ? go(res, '/') : loginPage(res, 200);
  if (!name) return go(res, '/login'); // everything past here needs a signed-in employee
  if (url === '/') return send(res, 200, 'text/html', homePage(name));
  if (Object.hasOwn(FILES, url)) return send(res, 200, FILES[url], fs.readFileSync(path.join(APP, url)));
  send(res, 404, 'text/plain', 'Not found');
}
const server = http.createServer((req, res) => handle(req, res).catch(e => { if (e.code !== 413) console.error(e); if (!res.headersSent) send(res, e.code === 413 ? 413 : 500, 'text/plain', 'Something went wrong'); }));

async function main([cmd, raw]) {
  const name = (raw || '').toLowerCase();
  if (cmd === 'users') return console.log(Object.keys(users()).join('\n') || 'No accounts yet.');
  if (cmd === 'add-user') {
    if (!NAME.test(name)) return console.error('Use letters, numbers, dots or dashes, like: add-user maria');
    const pw = crypto.randomBytes(12).toString('hex').match(/.{6}/g).join('-'), salt = crypto.randomBytes(16).toString('hex'), u = users();
    u[name] = { salt, hash: (await scramble(pw, salt)).toString('hex') }; saveUsers(u);
    return console.log(`Username: ${name}\nPassword: ${pw}\nShown once. Give it to them privately. To replace it, run this again.`);
  }
  if (cmd === 'remove-user') { const u = users(); if (!own(u, name)) return console.error('No such account.'); delete u[name]; saveUsers(u); return console.log(`Removed ${name}.`); }
  if (cmd) return console.error('Commands: add-user NAME, remove-user NAME, users');
  if (!Object.keys(users()).length) console.log('No accounts yet. Add one with: node server/server.js add-user NAME');
  server.listen(PORT, HOST, () => console.log(`Open http://localhost:${PORT}`));
}
main(process.argv.slice(2));
