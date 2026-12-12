// Run: node --test tests/login.test.js   Starts a real server with throwaway accounts.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn, execFileSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-')), env = { ...process.env, USERS_FILE: path.join(dir, 'users.json'), PORT: '3987', HOST: '127.0.0.1' };
const S = path.join(__dirname, '../server/server.js'), U = 'http://127.0.0.1:3987', run = (...a) => execFileSync('node', [S, ...a], { env, encoding: 'utf8' });
const add = n => /Password: (\S+)/.exec(run('add-user', n))[1];
const get = (p, cookie = '') => fetch(U + p, { redirect: 'manual', headers: { cookie } });
const login = (user, password, headers = {}) => fetch(U + '/login', { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ user, password }) });
let child;
test.before(async () => { child = spawn('node', [S], { env }); await new Promise(r => child.stdout.on('data', d => /Open http/.test(d) && r())); });
test.after(() => { child.kill(); fs.rmSync(dir, { recursive: true }); });

test('nothing is served without signing in', async () => {
  for (const p of ['/', '/app.js', '/engine.js', '/sample-data.js', '/style.css', '/private/users.json', '/../private/users.json', '/constructor']) {
    const r = await get(p, 'session=' + 'a'.repeat(64)); assert.equal(r.status, 303, p); assert.equal(r.headers.get('location'), '/login'); assert.equal(await r.text(), '');
  }
  assert.match(await (await get('/login')).text(), /Staff sign in/);
});
test('sign in, use the site, sign out', async () => {
  const pw = add('maria'), r = await login('Maria', pw); assert.equal(r.status, 303);
  const set = r.headers.get('set-cookie'), c = set.split(';')[0]; assert.match(set, /HttpOnly; SameSite=Lax/);
  const home = await (await get('/', c)).text(); assert.match(home, /Signed in as maria/); assert.doesNotMatch(home, /http-equiv/);
  assert.equal((await get('/app.js', c)).status, 200); assert.equal((await get('/users.json', c)).status, 404);
  assert.ok(!fs.readFileSync(env.USERS_FILE, 'utf8').includes(pw));
  await fetch(U + '/logout', { method: 'POST', redirect: 'manual', headers: { cookie: c } }); assert.equal((await get('/', c)).status, 303);
});
test('removing someone, or changing their password, signs them out', async () => {
  let c = (await login('sam', add('sam'))).headers.get('set-cookie').split(';')[0]; assert.equal((await get('/', c)).status, 200);
  const pw = add('sam'); assert.equal((await get('/', c)).status, 303);
  c = (await login('sam', pw)).headers.get('set-cookie').split(';')[0]; run('remove-user', 'sam'); assert.equal((await get('/', c)).status, 303);
});
test('wrong passwords lock the username, even all at once', async () => {
  const pw = add('lee'), codes = (await Promise.all(Array.from({ length: 8 }, () => login('lee', 'wrong')))).map(r => r.status).sort();
  assert.deepStrictEqual(codes, [401, 401, 401, 401, 401, 429, 429, 429]); assert.equal((await login('lee', pw)).status, 429);
  for (const n of ['nobody', '__proto__', 'constructor', '']) assert.equal((await login(n, 'x')).status, 401, n);
});
test('refuses forms from other sites and oversized forms', async () => {
  assert.equal((await login('maria', 'x', { origin: 'https://evil.example' })).status, 403); assert.equal((await login('maria', 'x'.repeat(5000))).status, 413);
});
