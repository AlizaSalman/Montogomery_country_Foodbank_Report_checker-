// Run: node --test tests/engine.test.js
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const E = require('../app/engine.js'), S = path.join(__dirname, '../samples');
function load(match) {
  const d = {};
  for (const f of fs.readdirSync(S).filter(match)) { const r = E.readFile(f, fs.readFileSync(path.join(S, f), 'utf8')); assert.ok(!r.error, r.error); d[r.type] = E.mergeRows(r.type, d[r.type], r.rows); }
  return d;
}
const nov = load(f => !f.startsWith('practice')), res = E.check(nov, '2026-11');
const ids = (res, p) => res.reports.filter(r => r.partner === p).flatMap(r => r.flags.map(f => f.id));
const row = o => ({ report_id: 'R1', partner_id: 'P-1', reporting_month: '2026-11', report_kind: 'Pantry', submitted_on: '2026-12-01', total_households: '101', total_individuals: '303', age_0_17: '103', age_18_64: '151', age_65_plus: '49', veterans: '11', eth_black: '52', eth_hispanic: '98', eth_white: '121', eth_asian: '13', eth_other: '19', ...o });
const one = (...rows) => E.check({ reports: rows }, '2026-11');

test('finds every planted mistake in November', () => {
  const want = { 'P-014': 'total_typo', 'P-030': 'swapped', 'P-046': 'sum_zip', 'P-049': 'sum_Age', 'P-051': 'duplicate', 'P-055': 'outside', 'P-058': 'blank_Eth', 'P-060': 'total_typo', 'P-063': 'swapped', 'P-086': 'sum_zip', 'P-089': 'date', 'P-091': 'sum_Age' };
  for (const [p, id] of Object.entries(want)) assert.ok(ids(res, p).includes(id), `${p} should have ${id}, has ${ids(res, p)}`);
  assert.deepStrictEqual(res.missing.map(m => m.partner), ['P-010', 'P-061', 'P-081']);
  const extra = [...new Set(res.reports.filter(r => r.flags.length && !want[r.partner]).map(r => r.partner))];
  assert.deepStrictEqual(extra, ['P-079', 'P-080']); // one person per household, with children: worth asking
});
test('suggests the right totals', () => {
  const fix = p => Object.assign({}, ...res.reports.filter(r => r.partner === p).flatMap(r => r.flags.map(f => f.fix || {})));
  assert.equal(fix('P-014').total_individuals, 1894); assert.equal(fix('P-060').total_individuals, 311);
  assert.deepStrictEqual(fix('P-030'), { total_households: 536, total_individuals: 1488 });
});
test('holds reports back until a person decides', () => {
  const t = E.totals(res, {}); assert.equal(t.waiting.length, 9); assert.equal(t.counted, 81);
  const all = Object.fromEntries(t.waiting.map(id => [id, 'use'])), u = E.totals(res, all);
  assert.equal(u.waiting.length, 0); assert.deepStrictEqual(u.dropped, ['R30151']); assert.deepStrictEqual(u.zipMismatch, []);
  assert.equal(E.totals(res, { R30101: 'ask' }).counted, 80);
  assert.equal(nov.reports.find(r => r.report_id === 'R30113').total_individuals, '189400'); // the upload is never changed
});
test('Montgomery County only, even without a ZIP code file', () => {
  const { zips, ...d } = nov, far = { ...d, partners: d.partners.map(p => p.partner_id === 'P-001' ? { ...p, zip: '77002' } : p) };
  assert.deepStrictEqual(E.COUNTY.map(z => z.zip), zips.map(z => z.zip));
  assert.ok(ids(E.check(d, '2026-11'), 'P-055').includes('outside')); assert.deepStrictEqual(res.away, []);
  const r = E.check(far, '2026-11'); assert.deepStrictEqual(r.away, ['P-001']); assert.equal(r.reports.length, 89); assert.equal(r.owed, 91); assert.equal(r.missing.length, 3);
  assert.equal(E.areas(d, res, {}, Object.keys(E.SIGNALS)).rows.length, 21);
});
test('reminders get firmer with time', () => {
  const at = d => E.urgency('2026-12-03', d).step;
  assert.deepStrictEqual(['2026-12-03', '2026-12-05', '2026-12-06', '2026-12-09', '2026-12-10', '2026-12-17', '2026-12-18', '2027-01-05'].map(at), ['wait', 'wait', 'email', 'email', 'text', 'text', 'call', 'call']);
});
test('flags carry partner names with IDs, a sentence and numbers', () => {
  assert.equal(res.names['P-051'], 'Partner 051');
  for (const r of res.reports) for (const f of r.flags) assert.match(f.why, /\d.*\./, `${r.id} ${f.id}`);
  assert.match(res.reports.find(r => r.id === 'R30151').flags[0].why, /Partner 051 \(P-051\)/);
});
test('a clean report has no flags', () => assert.deepStrictEqual(one(row()).reports[0].flags, []));
test('made-up-number patterns', () => {
  const has = (r, id) => r.reports.some(x => x.flags.some(f => f.id === id));
  assert.ok(has(one(row(), row({ report_id: 'R2', partner_id: 'P-2' })), 'copied_partner'));
  assert.ok(has(one(row({ total_households: '100', total_individuals: '300', age_0_17: '100', age_18_64: '150', age_65_plus: '50', eth_black: '50', eth_hispanic: '100', eth_white: '120', eth_asian: '10', eth_other: '20' })), 'round'));
  const d = load(() => true), r = E.check(d, '2026-11'), pats = r.reports.flatMap(x => x.flags.filter(f => /copied_month|scaled|change/.test(f.id)).map(f => x.partner + ' ' + f.id));
  assert.deepStrictEqual(pats, ['P-006 change', 'P-024 copied_month', 'P-036 change', 'P-044 scaled']);
});
test('refuses files with personal details', () => {
  for (const c of ['report_id,first_name\nR1,x', 'visit_id,notes\nV1,call 936-555-0100', 'visit_id,x\nV1,123-45-6789', 'a,home_address\n1,2', 'a,note\n1,me@example.com']) assert.ok(E.readFile('f', c).private, c);
});
test('counts each person once', () => {
  const v = (id, date, key, zip, program = 'TEFAP') => ({ visit_id: id, visit_date: date, person_key: key, partner_id: 'P-1', home_zip: zip, program });
  const r = E.reach([v(1, '2026-11-01', 'a', '1'), v(2, '2026-11-01', 'a', '1', 'Pantry'), v(3, '2026-11-08', 'a', '2'), v(4, '2026-11-09', '', '1'), v(5, '2026-10-09', 'b', '1')], '2026-11');
  assert.equal(r.people, 1); assert.equal(r.anonymous, 1); assert.deepStrictEqual(r.zip, { 1: { people: 1, days: 2, frequent: 0 } });
});
test('spreadsheet-safe CSV', () => { assert.equal(E.toCSV([['=1+1', 'a,b', -5]]), '\'=1+1,"a,b",-5\r\n'); assert.deepStrictEqual(E.parseCSV('a,b\n"x, ""y""",2\r\n').rows, [{ a: 'x, "y"', b: '2' }]); });
test('a ZIP code with fewer than 5 visitors shows no visitor counts', () => {
  const visits = [];
  for (const k of ['aaa', 'bbb']) for (let day = 1; day <= 5; day++) visits.push({ visit_id: k + day, visit_date: `2026-11-${String(day).padStart(2, '0')}`, person_key: k, partner_id: 'P-1', home_zip: '77306', program: 'Pantry', anonymous_visit: 'no' });
  const d = { visits, zips: [{ zip: '77306', town: 'Conroe' }, { zip: '77365', town: 'Montgomery' }], reports: [], partners: [] };
  const rows = E.areas(d, E.check(d, '2026-11'), {}, Object.keys(E.SIGNALS)).rows, r = rows.find(x => x.zip === '77306');
  assert.equal(r.small, true); assert.equal(r.unique, null); assert.equal(r.often, null); assert.equal(r.frequent, null);
  // A ZIP with no visitors at all is unknown, not zero
  const silent = rows.find(x => x.zip === '77365'); assert.equal(silent.unique, null); assert.equal(silent.small, false);
});
