/* Partner report checker: all the rules, no page code.
   Runs in the browser (window.Engine) and in Node (for tests). Nothing here uses the network. */
(function (root) {
  const AGES = ['age_0_17', 'age_18_64', 'age_65_plus'];
  const ETHS = ['eth_black', 'eth_hispanic', 'eth_white', 'eth_asian', 'eth_other'];
  const COUNTS = ['total_households', 'total_individuals', ...AGES, 'veterans', ...ETHS];
  const LABEL = {
    total_households: 'Households', total_individuals: 'People', age_0_17: 'Age 0–17', age_18_64: 'Age 18–64',
    age_65_plus: 'Age 65+', veterans: 'Veterans', eth_black: 'Black', eth_hispanic: 'Hispanic',
    eth_white: 'White', eth_asian: 'Asian', eth_other: 'Other'
  };
  // Thresholds staff may want to tune. Every one of these is our starting guess, not food bank policy.
  const SET = {
    dueDay: 3,               // reports due on this day of the next month
    emailAfter: 3, textAfter: 7, callAfter: 15, // days late: 3 = gentle email, 7 = text, more than 14 = call
    maxPeoplePerHousehold: 8,
    usualLow: 0.5, usualHigh: 2,     // households against the partner's usual size
    changeCheck: 0.5, changeFix: 2,  // change from last month: +/-50% check, +200% must fix
    frequentDays: 4,         // visit days in a month that count as frequent
    smallCell: 5             // never show a count of frequent visitors below this
  };
  // Montgomery County Food Bank's service area, from its own list. An uploaded ZIP code file replaces this one.
  const COUNTY = [['77301', 'Conroe'], ['77302', 'Conroe'], ['77303', 'Conroe'], ['77304', 'Conroe'], ['77306', 'Conroe'], ['77316', 'Montgomery'], ['77318', 'Willis'], ['77354', 'Magnolia'], ['77355', 'Magnolia'], ['77356', 'Montgomery'], ['77357', 'New Caney'], ['77362', 'Pinehurst'], ['77365', 'Porter'], ['77378', 'Willis'], ['77380', 'The Woodlands'], ['77381', 'The Woodlands'], ['77382', 'The Woodlands'], ['77384', 'Conroe'], ['77385', 'Conroe'], ['77386', 'Spring'], ['77873', 'Richards']].map(([zip, town]) => ({ zip, town }));
  const areaOf = d => (d.zips || COUNTY).filter(z => !/^n/i.test(z.in_mcfb_service_area || ''));
  const fmt = n => n == null ? 'blank' : Number(n).toLocaleString('en-US');
  const sum = a => a.reduce((x, y) => x + y, 0);
  const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

  /* ---------- reading files ---------- */
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = text.replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/, 1)[0];
    const sep = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const head = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    return { head, rows: rows.filter(r => r.some(c => c.trim() !== '')).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))) };
  }

  const TYPES = {
    reports: { name: 'Monthly reports', need: ['report_id', 'partner_id', 'reporting_month', 'total_households', 'total_individuals'] },
    byzip: { name: 'People by ZIP code', need: ['report_id', 'zip', 'people'] },
    expected: { name: 'Who owes a report', need: ['partner_id', 'reports_due'] },
    visits: { name: 'De-identified visits', need: ['visit_id', 'visit_date', 'person_key', 'home_zip'] },
    partners: { name: 'Partner list', need: ['partner_id', 'families_per_week'] },
    zips: { name: 'Service area ZIP codes', need: ['zip', 'town'] }
  };
  const PRIVATE = new Set(['name', 'firstname', 'lastname', 'fullname', 'surname', 'address', 'street', 'phone', 'mobile', 'email', 'ssn', 'social', 'dob', 'birth', 'birthdate', 'birthday', 'license', 'medical', 'diagnosis', 'health', 'medicaid', 'snap', 'routing', 'account']);
  const AGENCY = new Set(['partner', 'agency', 'pantry', 'site', 'organization']);

  // Returns a reason to refuse the file, or null. Runs before anything is kept or shown.
  function privacyProblem({ head, rows }) {
    for (const h of head) {
      const t = h.split('_');
      if (t.some(w => PRIVATE.has(w)) && !(t.includes('name') && t.some(w => AGENCY.has(w)))) return `it has a column called “${h}”`;
    }
    for (const r of rows) for (const h of head) {
      const v = r[h];
      if (/\b\d{3}-\d{2}-\d{4}\b/.test(v)) return `the “${h}” column has something shaped like a Social Security number`;
      if (/\S+@\S+\.\S+/.test(v)) return `the “${h}” column has an email address`;
      if (/(\(\d{3}\)\s*|\b\d{3}[-.])\d{3}[-.]\d{4}\b/.test(v)) return `the “${h}” column has a phone number`;
    }
    return null;
  }
  function readFile(name, text) {
    const t = parseCSV(text);
    if (!t.rows.length) return { error: `${name} has no rows.` };
    const p = privacyProblem(t);
    if (p) return { error: `${name} was not loaded: ${p}. Personal details stay out of this tool.`, private: true };
    const type = Object.keys(TYPES).find(k => TYPES[k].need.every(c => t.head.includes(c)));
    if (!type) return { error: `${name} isn’t a file this tool knows. Its columns don’t match any of the expected exports.` };
    return { type, rows: t.rows, name };
  }
  // Later files win when the same record shows up twice.
  function mergeRows(type, old, rows) {
    const key = { reports: 'report_id', byzip: 'report_id', visits: 'visit_id' }[type];
    if (!key || !old) return rows;
    const ids = new Set(rows.map(r => r[key]));
    return old.filter(r => !ids.has(r[key])).concat(rows);
  }

  /* ---------- checking one report ---------- */
  function num(v) {
    if (v == null || String(v).trim() === '') return null;
    const s = String(v).replace(/[,\s]/g, '');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  const group = (n, fields) => {
    const v = fields.map(f => n[f]);
    return { sum: sum(v.map(x => x || 0)), blank: fields.filter(f => n[f] == null), any: v.some(x => x != null) };
  };
  // If only one entry is big enough to hold the whole overcount, that entry must be the wrong one
  // (assuming a single mistake).
  function onlySuspect(entries, over) {
    const c = entries.filter(([, v]) => v >= over);
    return c.length === 1 ? { key: c[0][0], was: c[0][1], now: c[0][1] - over } : null;
  }

  function checkNumbers(r) {
    const n = r.n, flags = [], add = (id, level, title, why, fields, fix) => flags.push({ id, level, title, why, fields: fields || [], fix: fix || null });
    const bad = COUNTS.filter(f => Number.isNaN(n[f]) || n[f] < 0 || (n[f] != null && n[f] % 1));
    if (bad.length) { add('unreadable', 'fix', 'A count isn’t a usable number', `${bad.map(f => `${LABEL[f]} reads “${r.raw[f]}”`).join('; ')}.`, bad); return flags; }
    const H = n.total_households, P = n.total_individuals;
    if (!H || !P) { add('no_total', 'fix', 'A total is missing', `${!H ? 'Households' : 'People'} is blank or zero.`, [!H ? 'total_households' : 'total_individuals']); return flags; }
    const age = group(n, AGES), eth = group(n, ETHS), zip = r.zipSum;
    const parts = [];
    if (age.any && !age.blank.length) parts.push(['the age groups', age.sum]);
    if (eth.any && !eth.blank.length) parts.push(['the ethnicity groups', eth.sum]);
    if (zip != null) parts.push(['the ZIP codes', zip]);
    const andList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    const both = v => andList(parts.filter(p => p[1] === v).map(p => p[0]));
    let total = P;

    if (P < H) {
      const swap = parts.some(p => p[1] === H);
      add('swapped', 'fix', swap ? 'Households and people look swapped' : 'Fewer people than households',
        `${fmt(H)} households but only ${fmt(P)} people. Every household has at least one person.` + (swap ? ` ${both(H).replace(/^t/, 'T')} add up to ${fmt(H)}, so that is the people count.` : ''),
        ['total_households', 'total_individuals'], swap ? { total_households: P, total_individuals: H } : null);
      if (!swap) return flags;
      total = H;
    } else {
      // Two or more breakdowns that agree with each other, and not with the total: the total is the typo.
      const agreed = parts.map(p => p[1]).find(v => v !== P && parts.filter(p => p[1] === v).length >= 2);
      if (agreed) {
        const x = P / agreed, zeros = [10, 100, 1000].find(k => x === k);
        add('total_typo', 'fix', 'The people total looks mistyped',
          `The total says ${fmt(P)} people, ${fmt(Math.round(P / H))} per household. ${both(agreed).replace(/^t/, 'T')} each add up to ${fmt(agreed)}.` + (zeros ? ` That is exactly ${zeros} times smaller, so extra zeros were probably typed.` : ''),
          ['total_individuals'], { total_individuals: agreed });
        total = agreed;
      } else if (P / H > SET.maxPeoplePerHousehold)
        add('big_households', 'fix', 'Too many people per household', `${fmt(P)} people in ${fmt(H)} households is ${(P / H).toFixed(1)} each. Most partners report 2 to 4.`, ['total_households', 'total_individuals']);
    }

    for (const [g, fields, what] of [[age, AGES, 'Age groups'], [eth, ETHS, 'Ethnicity groups']]) {
      if (!g.any) { add('no_' + what.slice(0, 3), 'check', `${what} are blank`, `No numbers were filled in.`, fields); continue; }
      const gap = g.sum - total;
      if (g.blank.length) {
        const one = g.blank.length === 1 && gap < 0;
        add('blank_' + what.slice(0, 3), 'check', `${andList(g.blank.map(f => LABEL[f]))} left blank`,
          gap === 0 ? `The other ${what.toLowerCase()} already add up to the total, so this is probably zero.` : `The other ${what.toLowerCase()} add up to ${fmt(g.sum)}, ${fmt(Math.abs(gap))} ${gap < 0 ? 'short of' : 'over'} the ${fmt(total)} total.` + (one ? ` The missing number is probably ${fmt(-gap)}.` : ''),
          g.blank, one ? { [g.blank[0]]: -gap } : gap === 0 && g.blank.length === 1 ? { [g.blank[0]]: 0 } : null);
      } else if (gap) {
        const s = gap > 0 ? onlySuspect(fields.map(f => [f, n[f]]), gap) : null;
        add('sum_' + what.slice(0, 3), 'fix', `${what} don’t add up`,
          `They add up to ${fmt(g.sum)}, but the report says ${fmt(total)} people: ${fmt(Math.abs(gap))} too ${gap > 0 ? 'many' : 'few'}.` + (s ? ` ${LABEL[s.key]} (${fmt(s.was)}) is the only group big enough to hold the mistake. ${fmt(s.now)} would fit.` : ''),
          s ? [s.key] : fields, s ? { [s.key]: s.now } : null);
      }
    }
    if (n.veterans == null) add('blank_vet', 'check', 'Veterans left blank', `The veterans count is blank; the report lists ${fmt(P)} people. Ask the partner whether this is zero or was skipped.`, ['veterans']);
    else if (age.any && !age.blank.length && n.veterans > n.age_18_64 + n.age_65_plus) add('vets', 'fix', 'More veterans than adults', `${fmt(n.veterans)} veterans, but only ${fmt(n.age_18_64 + n.age_65_plus)} adults.`, ['veterans']);

    if (zip != null && zip !== total) {
      const gap = zip - total, s = gap > 0 ? onlySuspect(r.zips.map(z => [z.zip, z.people]), gap) : null;
      add('sum_zip', 'fix', 'ZIP codes don’t add up',
        `People by ZIP code add up to ${fmt(zip)}, but the report says ${fmt(total)}: ${fmt(Math.abs(gap))} too ${gap > 0 ? 'many' : 'few'}.` + (s ? ` ZIP ${s.key} (${fmt(s.was)}) is the only one big enough to hold the mistake. ${fmt(s.now)} would fit.` : ' The numbers alone can’t say which ZIP is wrong.'),
        ['zip' + (s ? ':' + s.key : '')], s ? { ['zip:' + s.key]: s.now } : null);
    }
    return flags;
  }

  // Numbers after a fix is applied, for comparing with other partners and months.
  function applied(r, use) {
    const n = { ...r.n }; let zips = r.zips, exclude = false;
    if (use) for (const f of r.flags) if (f.fix) {
      if (f.fix.exclude) exclude = true;
      for (const k in f.fix) if (k.startsWith('zip:')) zips = zips.map(z => z.zip === k.slice(4) ? { ...z, people: f.fix[k] } : z); else if (k in n) n[k] = f.fix[k];
    }
    return { n, zips, exclude };
  }

  // Chance of seeing at least k multiples of ten among m ordinary counts.
  function roundChance(k, m) {
    let p = 0;
    for (let i = k; i <= m; i++) { let c = 1; for (let j = 0; j < i; j++) c = c * (m - j) / (j + 1); p += c * 0.1 ** i * 0.9 ** (m - i); }
    return p;
  }

  /* ---------- checking the month ---------- */
  const prevMonth = m => { const [y, k] = m.split('-').map(Number); return k === 1 ? `${y - 1}-12` : `${y}-${String(k - 1).padStart(2, '0')}`; };
  const nextMonth = m => { const [y, k] = m.split('-').map(Number); return k === 12 ? `${y + 1}-01` : `${y}-${String(k + 1).padStart(2, '0')}`; };
  function holiday(iso) {
    const [y, m, d] = iso.split('-').map(Number), day = new Date(y, m - 1, d).getDay();
    if (m === 11 && day === 4 && d >= 22 && d <= 28) return 'Thanksgiving Day';
    return { '1-1': 'New Year’s Day', '7-4': 'Independence Day', '12-25': 'Christmas Day' }[`${m}-${d}`] || null;
  }
  const months = d => [...new Set((d.reports || []).map(r => r.reporting_month).filter(m => /^\d{4}-\d{2}$/.test(m)))].sort();

  function build(rows, d, month) {
    const z = new Map();
    for (const x of d.byzip || []) { if (!z.has(x.report_id)) z.set(x.report_id, []); z.get(x.report_id).push({ zip: x.zip, people: num(x.people) || 0 }); }
    return rows.filter(r => r.reporting_month === month).map(raw => {
      const zips = z.get(raw.report_id) || [];
      return {
        id: raw.report_id, partner: raw.partner_id, kind: raw.report_kind || 'Report', date: raw.date_of_distribution || '', source: raw.source || '',
        submitted: raw.submitted_on || '', raw, n: Object.fromEntries(COUNTS.map(f => [f, num(raw[f])])), zips, zipSum: zips.length ? sum(zips.map(x => x.people)) : null, flags: []
      };
    });
  }

  function check(d, month) {
    const area = new Set(areaOf(d).map(z => z.zip)), partner = new Map((d.partners || []).map(p => [p.partner_id, p]));
    // Montgomery County only: partners whose site is in another county are set aside, and the page says so.
    const away = new Set((d.partners || []).filter(p => p.zip && !area.has(p.zip)).map(p => p.partner_id));
    d = { ...d, reports: (d.reports || []).filter(r => !away.has(r.partner_id)), expected: d.expected?.filter(e => !away.has(e.partner_id)) };
    const reports = build(d.reports, d, month), prior = build(d.reports, d, prevMonth(month));
    for (const r of [...reports, ...prior]) r.flags = checkNumbers(r);
    const bestGuess = r => applied(r, true).n;
    const same = (a, b) => COUNTS.every(f => a.n[f] === b.n[f]);
    const pattern = (r, id, title, why, fields) => r.flags.push({ id, level: 'check', pattern: true, title, why, fields: fields || [], fix: null });

    const seen = new Map(), prints = new Map();
    for (const r of [...reports].sort((a, b) => a.submitted < b.submitted ? -1 : a.submitted > b.submitted ? 1 : a.id < b.id ? -1 : 1)) {
      const k = [r.partner, r.kind, r.date].join('|'), first = seen.get(k);
      if (first) {
        const twin = same(r, first);
        r.flags.push({ id: 'duplicate', level: 'fix', title: twin ? 'Sent twice' : 'A second, different report', fields: [],
          why: twin ? `Every number matches ${first.id}, sent ${first.submitted}. Counting both would double ${r.partner}.` : `${r.partner} already sent ${first.id} on ${first.submitted} with different numbers. Ask which one is right.`, fix: twin ? { exclude: true } : null });
      } else seen.set(k, r);
      const fp = [...AGES, ...ETHS].map(f => r.n[f]).join(',');
      const other = prints.get(fp);
      if (other && other.partner !== r.partner && r.n.total_individuals >= 30) pattern(r, 'copied_partner', 'Same numbers as another partner', `Every age and ethnicity count matches ${other.partner} (${other.id}).`, [...AGES, ...ETHS]);
      else if (!other) prints.set(fp, r);
    }

    const size = r => { const w = num(partner.get(r.partner)?.families_per_week); return w ? bestGuess(r).total_households / w : null; };
    const usual = {};
    for (const k of new Set(reports.map(r => r.kind))) usual[k] = median(reports.filter(r => r.kind === k).map(size).filter(Number.isFinite));

    for (const r of reports) {
      const broken = r.flags.some(f => ['unreadable', 'no_total'].includes(f.id)); 
      for (const z of r.zips) if (!area.has(z.zip)) r.flags.push({ id: 'outside', level: 'check', title: 'A ZIP code outside Montgomery County’s service area', why: `${fmt(z.people)} people are listed under ${z.zip}, which isn’t on the service area list. It could be a typo, or neighbors who live outside the county.`, fields: ['zip:' + z.zip], fix: null });
      if (/^\d{4}-\d{2}-\d{2}$/.test(r.date)) {
        const h = holiday(r.date);
        if (!r.date.startsWith(month)) r.flags.push({ id: 'date', level: 'check', title: 'The distribution date is in another month', why: `The report is for ${month}, but the date is ${r.date}.`, fields: ['date'], fix: null });
        else if (h) r.flags.push({ id: 'date', level: 'check', title: 'The distribution date is a holiday', why: `${r.date} was ${h}. Check it against the distribution schedule.`, fields: ['date'], fix: null });
      }
      if (broken) continue;
      const n = bestGuess(r), s = size(r), u = usual[r.kind];
      if (s && u && (s > u * SET.usualHigh || s < u * SET.usualLow)) r.flags.push({ id: 'size', level: 'check', title: 'Far from this partner’s usual size', why: `${fmt(n.total_households)} households. From the partner list we’d expect about ${fmt(Math.round(n.total_households / s * u))}.`, fields: ['total_households'], fix: null });
      if (n.total_households === n.total_individuals && n.age_0_17 > 0) pattern(r, 'one_each', 'One person per household, but children are listed', `${fmt(n.total_households)} households and ${fmt(n.total_individuals)} people, including ${fmt(n.age_0_17)} children. One total may have been copied into the other. Some shelters do count each person separately, so ask.`, ['total_households', 'total_individuals', 'age_0_17']);
      const big = COUNTS.map(f => [f, r.n[f]]).filter(([, v]) => v >= 20), round = big.filter(([, v]) => v % 10 === 0);
      if (big.length >= 6 && roundChance(round.length, big.length) < 0.001) pattern(r, 'round', 'Too many round numbers', `${round.length} of ${big.length} counts end in zero. Real counts do that about 1 time in 10, so these may be estimates.`, round.map(x => x[0]));
      const before = prior.filter(x => x.partner === r.partner && x.kind === r.kind);
      if (before.length === 1 && !(r.kind === 'Mobile market' && before[0].date === r.date)) {
        const b = before[0], bn = bestGuess(b), vals = COUNTS.filter(f => b.n[f] > 0 && r.n[f] != null);
        if (same(r, b)) pattern(r, 'copied_month', 'Same numbers as last month', `All ${COUNTS.length} counts match last month’s report (${b.id}).`, COUNTS);
        else {
          const k = bn.total_individuals ? n.total_individuals / bn.total_individuals : NaN, c = k - 1;
          if (vals.length >= 9 && bn.total_individuals >= 200 && Math.abs(c) > 0.005 && vals.every(f => Math.abs(n[f] - bn[f] * k) <= 0.51 + 0.51 * k)) pattern(r, 'scaled', 'Last month’s numbers, scaled', `Every count is last month’s ${c > 0 ? 'raised' : 'lowered'} by the same ${Math.abs(c * 100).toFixed(0)}%. Real counts move by different amounts.`, COUNTS);
          if (c > SET.changeFix || Math.abs(c) >= SET.changeCheck) r.flags.push({ id: 'change', level: c > SET.changeFix ? 'fix' : 'check', title: 'Big change from last month', why: `${fmt(n.total_individuals)} people, ${c > 0 ? 'up' : 'down'} ${Math.abs(c * 100).toFixed(0)}% from ${fmt(bn.total_individuals)}.`, fields: ['total_individuals'], fix: null });
        }
      }
    }
    for (const r of reports) {
      r.level = r.flags.some(f => f.level === 'fix') ? 'fix' : r.flags.length ? 'check' : 'ok';
      const must = r.flags.filter(f => f.level === 'fix');
      r.fixable = r.flags.some(f => f.fix) && must.every(f => f.fix);
    }
    // Show the partner's name next to its ID wherever a flag mentions one.
    const names = Object.fromEntries((d.partners || []).map(p => [p.partner_id, p.label || p.partner_name || p.agency_name]).filter(x => x[1]));
    for (const r of reports) for (const f of r.flags) f.why = f.why.replace(/\bP-\d+\b/g, id => names[id] ? `${names[id]} (${id})` : id);
    return { month, names, reports, prior: prior.length, away: [...away].sort(), ...chase(d, month, reports) };
  }

  function chase(d, month, reports) {
    const due = `${nextMonth(month)}-${String(SET.dueDay).padStart(2, '0')}`, got = {};
    for (const r of reports) if (!r.flags.some(f => f.fix?.exclude)) got[r.partner] = (got[r.partner] || 0) + 1;
    const exp = d.expected || [], known = new Set(exp.map(e => e.partner_id));
    return {
      due, owed: d.expected ? sum(exp.map(e => num(e.reports_due) || 0)) : null,
      missing: exp.filter(e => (num(e.reports_due) || 0) > (got[e.partner_id] || 0)).map(e => ({ partner: e.partner_id, kind: e.report_kind || '', short: num(e.reports_due) - (got[e.partner_id] || 0), link2feed: /^y/i.test(e.on_link2feed || '') })),
      unexpected: d.expected ? [...new Set(reports.map(r => r.partner))].filter(p => !known.has(p)) : [],
      late: reports.filter(r => r.submitted > due)
    };
  }

  // How hard to chase a missing report, from how many days late it is. Dates are YYYY-MM-DD.
  function urgency(due, today) {
    const n = s => Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8)) / 864e5, days = Math.round(n(today) - n(due));
    return { days, step: days >= SET.callAfter ? 'call' : days >= SET.textAfter ? 'text' : days >= SET.emailAfter ? 'email' : 'wait' };
  }

  /* ---------- what is ready to send ---------- */
  // decisions: { report_id: 'use' | 'keep' | 'ask' }. A report that must be fixed stays out of every total until a person decides.
  function settle(r, decision) {
    const a = applied(r, decision === 'use');
    const waiting = decision === 'ask' || (r.level === 'fix' && decision !== 'use' && decision !== 'keep');
    return { ...a, waiting, counted: !waiting && !a.exclude };
  }
  function totals(res, decisions) {
    const out = { sent: { households: 0, people: 0 }, ready: Object.fromEntries(COUNTS.map(f => [f, 0])), counted: 0, waiting: [], dropped: [], byKind: {}, zip: {}, zipReports: 0, noZip: 0, zipMismatch: [] };
    for (const r of res.reports) {
      out.sent.households += r.n.total_households || 0; out.sent.people += r.n.total_individuals || 0;
      const s = settle(r, decisions[r.id]);
      if (s.waiting) { out.waiting.push(r.id); continue; }
      if (s.exclude) { out.dropped.push(r.id); continue; }
      out.counted++;
      for (const f of COUNTS) out.ready[f] += s.n[f] || 0;
      const k = out.byKind[r.kind] ??= { reports: 0, households: 0, people: 0 };
      k.reports++; k.households += s.n.total_households || 0; k.people += s.n.total_individuals || 0;
      if (s.zips.length) {
        out.zipReports++; for (const z of s.zips) out.zip[z.zip] = (out.zip[z.zip] || 0) + z.people;
        if (sum(s.zips.map(z => z.people)) !== s.n.total_individuals) out.zipMismatch.push(r.id);
      } else out.noZip++;
    }
    return out;
  }

  /* ---------- areas ---------- */
  // A person is counted once per month, in the ZIP they gave most often (latest wins a tie).
  // Several records on the same day are one visit day.
  function reach(visits, month) {
    const people = new Map(); let records = 0, anonymous = 0, noZip = 0, doubles = 0; const seen = new Set();
    for (const v of visits) {
      if (!v.visit_date.startsWith(month)) continue;
      records++;
      if (!v.person_key) { anonymous++; continue; }
      const same = [v.person_key, v.visit_date, v.partner_id, v.program].join('|'); if (seen.has(same)) doubles++; else seen.add(same);
      let p = people.get(v.person_key); if (!p) people.set(v.person_key, p = { days: new Set(), zips: {} });
      p.days.add(v.visit_date);
      if (v.home_zip) { const z = p.zips[v.home_zip] ??= { n: 0, last: '' }; z.n++; if (v.visit_date > z.last) z.last = v.visit_date; }
    }
    const zip = {}, byDays = {}; // byDays[3] = people who visited on 3 different days
    for (const p of people.values()) byDays[p.days.size] = (byDays[p.days.size] || 0) + 1;
    for (const p of people.values()) {
      const best = Object.entries(p.zips).sort((a, b) => b[1].n - a[1].n || (b[1].last > a[1].last ? 1 : -1))[0];
      if (!best) { noZip++; continue; }
      const z = zip[best[0]] ??= { people: 0, days: 0, frequent: 0 };
      z.people++; z.days += p.days.size; if (p.days.size >= SET.frequentDays) z.frequent++;
    }
    return { month, people: people.size, records, anonymous, noZip, doubles, zip, byDays };
  }

  // Three plain signals, each turned into a place in line (0 to 100), then averaged.
  const SIGNALS = {
    served: { label: 'People served', help: 'People on partner reports, by ZIP code' },
    often: { label: 'Visit days per person', help: 'How many days a month the same person comes back' },
    perSite: { label: 'People per partner site', help: 'People served for each food site in that ZIP code' }
  };
  function areas(d, res, decisions, use) {
    const tot = totals(res, decisions), hasVisits = (d.visits || []).some(v => v.visit_date.startsWith(res.month));
    const now = hasVisits ? reach(d.visits, res.month) : null;
    const trend = hasVisits ? [...new Set(d.visits.map(v => v.visit_date.slice(0, 7)))].filter(m => m <= res.month).sort().slice(-3).map(m => reach(d.visits, m)) : [];
    const town = new Map(areaOf(d).map(z => [z.zip, z.town])), sites = {};
    for (const p of d.partners || []) sites[p.zip] = (sites[p.zip] || 0) + 1;
    const rows = areaOf(d).map(({ zip }) => {
      const v = now?.zip[zip], served = tot.zip[zip] || 0, n = sites[zip] || 0;
      // A ZIP with fewer than smallCell people shows no visitor counts at all: one or two people could be picked out.
      const small = !!v && v.people < SET.smallCell;
      return { zip, town: town.get(zip) || '', served, small, unique: small ? null : v?.people ?? null, often: v && !small ? v.days / v.people : null, frequent: v && !small ? v.frequent : null, sites: d.partners ? n : null,
        perSite: d.partners ? served / Math.max(n, 1) : null, trend: trend.map(t => { const c = t.zip[zip]?.people || 0; return c >= SET.smallCell ? c : null; }) };
    });
    for (const k of Object.keys(SIGNALS)) {
      const vals = rows.map(r => r[k]).filter(v => v != null);
      for (const r of rows) (r.rank ??= {})[k] = r[k] == null || vals.length < 2 || !vals.some(v => v > 0) ? null : 100 * vals.filter(v => v < r[k]).length / (vals.length - 1);
    }
    for (const r of rows) { const u = use.map(k => r.rank[k]).filter(v => v != null); r.score = u.length ? sum(u) / u.length : null; }
    rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.served - a.served);
    const beyond = Object.entries(now?.zip || {}).filter(([z]) => !town.has(z)).reduce((n, [, v]) => n + v.people, 0);
    return { rows, beyond, now, trend: trend.map(t => t.month), heldOut: tot.waiting.length, noZip: tot.noZip };
  }

  /* ---------- files out ---------- */
  function toCSV(rows) {
    const cell = v => { v = v == null ? '' : String(v); if (/^[=+\-@\t]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  const Engine = { COUNTY, areaOf, AGES, ETHS, COUNTS, LABEL, SET, TYPES, SIGNALS, fmt, parseCSV, readFile, mergeRows, months, check, settle, totals, reach, areas, toCSV, nextMonth, prevMonth, roundChance, urgency };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine; else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
