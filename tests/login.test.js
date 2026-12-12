// Run: node --test tests/login.test.js   Starts a real server with throwaway accounts.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn, execFileSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-')), env = { ...process.env, USERS_FILE: path.join(dir, 'users.json'), DECISIONS_FILE: path.join(dir, 'decisions.json'), PORT: '3987', HOST: '127.0.0.1' };
const S = path.join(__dirname, '../server/server.js'), U = 'http://127.0.0.1:3987', run = (...a) => execFileSync('node', [S, ...a], { env, encoding: 'utf8' });
const add = n => /Password: (\S+)/.exec(run('add-user', n))[1];
const get = (p, cookie = '') => fetch(U + p, { redirect: 'manual', headers: { cookie } });
const login = (user, password, headers = {}) => fetch(U + '/login', { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ user, password }) });
let child;
test.before(async () => { child = spawn('node', [S], { env }); await new Promise(r => child.stdout.on('data', d => /Open http/.test(d) && r())); });
test.after(() => { child.kill(); fs.rmSync(dir, { recursive: true }); });

test('nothing is served without signing in', async () => {
  for (const p of ['/', '/app.js', '/engine.js', '/sample-data.js', '/map-data.js', '/style.css', '/private/users.json', '/../private/users.json', '/constructor']) {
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
test('shared decisions: one state for everyone signed in, and every change names who made it', async () => {
  const ca = (await login('ana', add('ana'))).headers.get('set-cookie').split(';')[0], cb = (await login('ben', add('ben'))).headers.get('set-cookie').split(';')[0];
  const post = (c, body) => fetch(U + '/api/decide', { method: 'POST', headers: { cookie: c, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await fetch(U + '/api/decide', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await post(ca, { report_id: 'R1', d: 'bad', s: 1 })).status, 400);
  assert.equal((await post(ca, { report_id: '../x', d: 'use', s: 1 })).status, 400);
  assert.equal((await post(ca, { report_id: 'R1', owner: 'Janitor' })).status, 400);
  assert.equal((await post(ca, { report_id: 'R1', due: 'soon' })).status, 400);
  assert.equal((await post(ca, { report_id: 'R1', d: 'use', s: 42 })).status, 200);
  // Ben saw version 1 (Ana's decision). Ana's decision was version 1, so Ben's save is based on the latest.
  const j = await (await post(cb, { report_id: 'R1', v: 1, owner: 'Programs Manager', next: 'Call P-014 for the corrected total', due: '2026-12-20' })).json();
  assert.equal(j.decisions.R1.d, 'use'); assert.equal(j.decisions.R1.by, 'ana'); assert.equal(j.decisions.R1.edited_by, 'ben'); assert.equal(j.decisions.R1.v, 2);
  assert.deepStrictEqual(j.log.map(l => [l.by, l.what]), [['ana', 'decision'], ['ben', 'owner'], ['ben', 'next step'], ['ben', 'due']]);
  // Ana still has version 1 on screen. Her undo must be refused, and the response must say what changed.
  const stale = await post(ca, { report_id: 'R1', v: 1, d: null });
  assert.equal(stale.status, 409); const sj = await stale.json(); assert.match(sj.error, /^ben changed this report/); assert.equal(sj.decisions.R1.d, 'use');
  const st = await (await get('/api/state', cb)).json(); assert.equal(st.me, 'ben'); assert.ok(st.roles.includes('Programs Manager'));
  assert.equal((await post(ca, { report_id: 'R1', v: 2, d: null })).status, 200); assert.equal((await (await get('/api/state', cb)).json()).decisions.R1.d, undefined);
  assert.equal((await get('/api/state')).status, 401);
});
test('refuses forms from other sites and oversized forms', async () => {
  assert.equal((await login('maria', 'x', { origin: 'https://evil.example' })).status, 403); assert.equal((await login('maria', 'x'.repeat(5000))).status, 413);
});
