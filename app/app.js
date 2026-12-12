/* The page. All rules live in engine.js. */
{
  const E = window.Engine, $ = id => document.getElementById(id), fmt = E.fmt;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthName = m => m ? MON[+m.slice(5) - 1] : '';
  const day = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${MON[+iso.slice(5, 7) - 1].slice(0, 3)} ${+iso.slice(8)}` : iso || 'no date';
  const plural = (n, w, ws) => `${fmt(n)} ${n === 1 ? w : ws || w + 's'}`;
  // "Partner 001 (P-001)" when the partner list is loaded, otherwise the ID alone.
  const pn = id => res?.names?.[id] ? `${res.names[id]} (${id})` : id;
  const LEVEL = { fix: 'Must fix', check: 'Worth a look', ok: 'Ready' };
  const DONE = { use: 'Suggestion used', keep: 'Kept as sent', ask: 'Asking the partner' };

  let data = {}, names = [], sample = false, month = null, res = null, notes = [];
  let filter = 'open', query = '', draft = null, signals = Object.keys(E.SIGNALS);
  let saved = {}, online = false, who = null, log = [], roles = [];
  try { saved = JSON.parse(localStorage.getItem('report-decisions') || '{}'); } catch { /* private window */ }
  // Hosted (signed in on the server): decisions are shared. Opened as a file: they stay on this computer.
  const remember = () => { if (online) return; try { localStorage.setItem('report-decisions', JSON.stringify(saved)); } catch { /* fine without */ } };

  // A decision belongs to exact numbers. If the partner sends a corrected report, the old decision no longer applies.
  const stamp = r => { let h = 7; for (const c of JSON.stringify([r.raw, r.zips])) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
  const decided = r => saved[r.id]?.s === stamp(r) ? saved[r.id].d : undefined;
  const decisions = () => Object.fromEntries(res.reports.map(r => [r.id, decided(r)]).filter(x => x[1]));
  const isOpen = r => r.level !== 'ok' && !['use', 'keep'].includes(decided(r));
  const state = r => ['use', 'keep'].includes(decided(r)) ? 'ok' : r.level;

  /* ---------- files ---------- */
  function add(files) {
    for (const [name, text] of files) {
      const f = E.readFile(name, text);
      if (f.error) { notes.push({ bad: true, text: f.error }); continue; }
      data[f.type] = E.mergeRows(f.type, data[f.type], f.rows);
      names = names.filter(n => n.name !== name).concat({ name, type: f.type, rows: f.rows.length });
    }
  }
  function reset() { data = {}; names = []; notes = []; month = null; draft = null; query = ''; filter = 'open'; }
  function loadSample() { reset(); sample = true; add(window.SAMPLE.november); refresh(); }
  async function upload(list) {
    const files = await Promise.all([...list].map(async f => [f.name, /\.(xlsx?|pdf|docx?|numbers|png|jpe?g)$/i.test(f.name) ? null : await f.text()]));
    const good = files.filter(f => f[1] != null), usable = good.some(f => !E.readFile(...f).error);
    if (sample && usable) { reset(); sample = false; } else notes = [];
    for (const f of files) if (f[1] == null) notes.push({ bad: true, text: `${f[0]} isn’t a CSV file. In Excel or Airtable, save or download it as CSV, then drop it here.` });
    add(good); month = null; refresh();
  }
  const DROP = $('drop');
  for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, e => { e.preventDefault(); DROP.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, e => { e.preventDefault(); DROP.classList.remove('over'); });
  document.addEventListener('drop', e => { if (e.dataTransfer.files.length) upload(e.dataTransfer.files); });
  $('file').addEventListener('change', e => { upload([...e.target.files]); e.target.value = ''; });
  $('sample').onclick = () => { if (!online) { saved = {}; remember(); } loadSample(); };
  $('practice').onclick = () => { add(window.SAMPLE.october); refresh(); toast('October added. See “Made-up numbers?”'); filter = 'patterns'; query = ''; location.hash = 'reports'; view(); };
  $('clear').onclick = () => { reset(); sample = false; if (!online) { saved = {}; remember(); } refresh(); };
  $('month').onchange = e => { month = e.target.value; draft = null; refresh(); };

  /* ---------- getting things out ---------- */
  let timer; function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(timer); timer = setTimeout(() => $('toast').classList.remove('on'), 3500); }
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copying was blocked. Select the text and copy it.'); } }
  let hosted = null; window.claude?.use?.('downloads').then(d => { hosted = d; }).catch(() => {});
  async function save(filename, rows) {
    const text = E.toCSV(rows);
    if (window.claude?.use) {
      if (!hosted) { await copy(text); return; }
      try { await hosted.save({ filename, data: new Blob(['﻿' + text], { type: 'text/csv' }) }); } catch { toast('The file was not saved.'); }
      return;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' })); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast(`Saved ${filename}`);
  }

  /* ---------- drafts. Polite and specific; never sent from here ---------- */
  function askDraft(r) {
    return `Hello ${pn(r.partner)},\n\nThank you for sending your ${monthName(month)} report. Before we add it to the totals, could you check this for us?\n\n` +
      r.flags.map(f => `- ${f.title}. ${f.why}`).join('\n') + `\n\nIf a number needs to change, reply with the right one. If it is correct as sent, just tell us that.\n\nThank you,\nMontgomery County Food Bank Programs`;
  }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  let asOf = today(), me = '', called = {}, quiet = false;
  try { me = localStorage.getItem('report-sender') || ''; called = JSON.parse(localStorage.getItem('report-calls') || '{}'); } catch { /* private window */ }
  const STEPS = { email: ['3 days late', 'Gentle email'], text: ['1 week late', 'Text message'], call: ['More than 2 weeks late', 'Phone call'] };
  const sign = () => `${me ? me + '\n' : ''}Montgomery County Food Bank Programs`;
  const callKey = m => `${month}|${m.partner}`;
  const toCall = () => res.missing.filter(m => !m.link2feed && !called[callKey(m)] && E.urgency(res.due, asOf).step === 'call');
  const subject = m => `A friendly reminder: ${pn(m.partner)}’s ${monthName(month)} report`;
  function remind(m, step) {
    const days = E.urgency(res.due, asOf).days, kind = `${monthName(month)} ${m.kind.toLowerCase()} report`.replace('  ', ' ');
    if (step === 'text') return `Hi ${pn(m.partner)}, this is ${me ? me + ' from' : ''} Montgomery County Food Bank. We still need your ${kind}, due ${day(res.due)}. Could you send it today or tomorrow? If you’re stuck, reply here and I’ll help.`.replace('is  ', 'is ');
    if (step === 'call') return `- Say who you are, and ask how things are going at ${pn(m.partner)}.\n- Their ${kind} was due ${day(res.due)} and is ${days} days late.\n- Ask what is holding it up: the form, the counts, or someone being away?\n- Offer to fill it in together on the phone: households, people, ages, veterans, ethnicity and ZIP codes.\n- If they had no distribution in ${monthName(month)}, note that instead.\n- Agree on a day they will send it.`;
    return `Hello ${pn(m.partner)} team,\n\nThank you for all you do for our neighbors. This is a friendly reminder that we don’t have your ${kind} yet. It was due ${day(res.due)}, and we know how busy things get.\n\nWhen you have a few minutes, could you send it through the usual form? We need households, people, ages, veterans, ethnicity and people by ZIP code.\n\nIf you had no distribution in ${monthName(month)}, or if anything is making the report hard to finish, just reply and I’ll help.\n\nThank you,\n${sign()}`;
  }
  function popCalls() {
    const l = quiet || !res.due ? [] : toCall(), box = $('calls');
    if (!l.length) { if (box.open) box.close(); return; }
    $('calllist').innerHTML = l.map(m => `<section><h3>Call ${esc(pn(m.partner))}</h3><p class="dim">${esc(m.kind)} report, ${E.urgency(res.due, asOf).days} days late</p><ul>${remind(m, 'call').split('\n').map(t => `<li>${esc(t.slice(2))}</li>`).join('')}</ul><button class="main" data-called="${esc(m.partner)}">I called them</button></section>`).join('');
    if (!box.open) box.showModal();
  }

  /* ---------- views ---------- */
  const hot = r => { const m = {}; for (const f of r.flags) for (const k of f.fields) m[k] = m[k] === 'fix' ? 'fix' : f.level; return m; };
  // The next-step form: owner role, due date and the next action, shared with everyone signed in.
  function nextForm(r) {
    if (!online || !(r.flags.length || decided(r))) return '';
    const s = saved[r.id] || {}, opt = roles.map(x => `<option ${x === s.owner ? 'selected' : ''}>${esc(x)}</option>`).join('');
    return `<details class="next" data-report="${esc(r.id)}"${s.next ? ' open' : ''}><summary>${s.next ? 'Next step: ' + esc(s.next) : 'Add next step'}</summary><div class="act"><div class="row"><label>Owner <select data-field="owner"><option value="">Nobody yet</option>${opt}</select></label><label>Due <input type="date" data-field="due" value="${esc(s.due || '')}"></label></div><label class="wide">Next step <input data-field="next" maxlength="300" value="${esc(s.next || '')}"></label><div class="row"><button data-act="next" data-id="${esc(r.id)}">Save next step</button><span class="dim">${s.edited_by ? `Last changed by ${esc(s.edited_by)}` : ''}</span></div></div></details>`;
  }
  // Writes one change to the shared log. Returns false (and says why) if the server refuses it.
  async function post(r, fields) {
    // v is the version of this report the page last saw. The server refuses the save if someone changed it since.
    const out = await fetch('/api/decide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report_id: r.id, s: stamp(r), v: saved[r.id]?.v || 0, ...fields }) });
    const j = await out.json().catch(() => ({}));
    if (j.decisions) { saved = j.decisions; log = j.log; }
    if (!out.ok) { toast(j.error || 'Not saved. Try again.'); if (out.status === 409) refresh(); return false; }
    return true;
  }
  async function saveNext(id) {
    const r = res.reports.find(x => x.id === id), box = document.querySelector(`.next[data-report="${CSS.escape(id)}"]`);
    if (!r || !box) return;
    const v = f => box.querySelector(`[data-field="${f}"]`).value;
    if (await post(r, { owner: v('owner'), due: v('due'), next: v('next') })) { refresh(); toast('Next step saved.'); }
  }
  const card = r => cardBase(r).replace(/<\/article>$/, nextForm(r) + '</article>');
  function cardBase(r) {
    const h = hot(r), fix = Object.assign({}, ...r.flags.map(f => f.fix || {})), d = decided(r);
    const val = (k, v) => k in fix ? `<s>${fmt(v)}</s>${fmt(fix[k])}` : fmt(v);
    const cells = [...E.COUNTS.map(f => [f, E.LABEL[f], Number.isNaN(r.n[f]) ? null : r.n[f]]), ...r.zips.map(z => ['zip:' + z.zip, 'ZIP ' + z.zip, z.people])];
    const what = fix.exclude ? 'Leave out the copy' : Object.keys(fix).length > 1 ? 'Use the suggested numbers' : Object.keys(fix).length ? `Use ${fmt(Object.values(fix)[0])}` : '';
    const btn = (a, t, c = '') => `<button class="${c}" data-act="${a}" data-id="${esc(r.id)}" aria-pressed="${d === a}">${t}</button>`;
    return `<article class="rep" id="r-${esc(r.id)}"><header><h3>${esc(pn(r.partner))}</h3><span class="chip ${state(r)}">${d ? DONE[d] : LEVEL[r.level]}</span><span class="dim">${esc(r.kind)}${r.date ? `, ${day(esc(r.date))}` : ''} · ${esc(r.id)} · sent ${day(esc(r.submitted))}</span></header>
      <div class="why">${r.flags.map(f => `<h4>${esc(f.title)}</h4><p>${esc(f.why)}</p>`).join('') || '<p>Nothing looks wrong in this report.</p>'}</div>
      <div class="cells">${cells.filter(([k]) => showAll.has(r.id) || h[k] || (h.zip && k.startsWith('zip:'))).map(([k, l, v]) => `<div class="${h[k] || (h.zip && k.startsWith('zip:')) ? 'hot ' + (h[k] || h.zip) : ''}"><small>${esc(l)}</small><b>${val(k, v)}</b></div>`).join('')}</div>
      <button class="plain" data-all="${esc(r.id)}">${showAll.has(r.id) ? 'Show only the flagged numbers' : 'Show all numbers'}</button>
      ${r.flags.length ? `<div class="act"><div class="row">${r.fixable ? btn('use', what, 'main') : btn('keep', 'Keep as sent', 'main')}${r.fixable ? btn('keep', 'Keep as sent', 'plain') : ''}${btn('ask', 'Ask the partner', 'plain')}</div>${draft === r.id ? `<textarea id="draft" aria-label="Draft message">${esc(askDraft(r))}</textarea><div class="row"><button class="main" data-act="copydraft">Copy message</button><span class="dim">This report stays out of the totals until you choose a number.</span></div>` : ''}</div>` : ''}</article>`;
  }
  const rank = { fix: 0, check: 1, ok: 2 };
  const showAll = new Set();
  const listed = () => res.reports.filter(r => filter === 'all' || (filter === 'open' ? isOpen(r) : r.flags.length && !isOpen(r)))
    .filter(r => !query || `${pn(r.partner)} ${r.id} ${r.kind} ${r.zips.map(z => z.zip).join(' ')}`.toLowerCase().includes(query)).sort((a, b) => rank[a.level] - rank[b.level] || (a.id < b.id ? -1 : 1));
  function reportList() {
    if (filter === 'patterns') return VIEWS.patterns.html();
    const l = listed();
    if (!l.length) return `<p>${query ? 'No report matches that search.' : filter === 'open' ? 'Every flagged report has a decision.' : 'Nothing here yet.'}</p>`;
    if (filter !== 'all') return l.map(card).join('');
    return `<div class="scroll"><table class="all"><thead><tr><th>Partner</th><th>Status</th>${E.COUNTS.map(f => `<th class="num">${E.LABEL[f]}</th>`).join('')}<th class="num">ZIP total</th></tr></thead><tbody>${l.map(r => { const h = hot(r), z = Object.keys(h).find(k => k.startsWith('zip'));
      return `<tr><td><button class="plain" data-open="${esc(r.id)}">${esc(pn(r.partner))}</button></td><td>${decided(r) ? DONE[decided(r)] : LEVEL[r.level]}</td>${E.COUNTS.map(f => `<td class="num ${h[f] ? 'hot ' + h[f] : ''}">${Number.isNaN(r.n[f]) ? '?' : fmt(r.n[f])}</td>`).join('')}<td class="num ${z ? 'hot ' + h[z] : ''}">${r.zipSum == null ? 'none' : fmt(r.zipSum)}</td></tr>`; }).join('')}</tbody></table></div>`;
  }
  const VIEWS = {
    reports: { tab: 'Check reports', n: () => res.reports.filter(isOpen).length, html() {
      const open = res.reports.filter(isOpen).length, done = res.reports.filter(r => r.flags.length && !isOpen(r)).length;
      return `<h2>Reports that need a person</h2><p>Highlighted numbers don’t fit with the rest of the report. “Must fix” reports stay out of the totals until you decide.</p>
      <div class="bar"><button data-filter="open" aria-pressed="${filter === 'open'}">To review (${open})</button><button data-filter="done" aria-pressed="${filter === 'done'}">Decided (${done})</button><button data-filter="patterns" aria-pressed="${filter === 'patterns'}">Made-up numbers? (${res.reports.filter(r => r.flags.some(f => f.pattern)).length})</button><button data-filter="all" aria-pressed="${filter === 'all'}">All reports (${res.reports.length})</button><input id="q" type="search" placeholder="Find a partner, report or ZIP" aria-label="Find a partner, report or ZIP" value="${esc(query)}"></div><div id="list">${reportList()}</div>`;
    } },
    missing: { tab: 'Who hasn’t reported', n: () => res.missing.length, html() {
      if (!data.expected) return need('expected', 'to see who still owes a report');
      const u = E.urgency(res.due, asOf), one = m => {
        const head = `<header><h3>${esc(pn(m.partner))}</h3>${m.link2feed || u.step === 'wait' ? '' : `<span class="chip ${u.step === 'email' ? '' : u.step === 'text' ? 'check' : 'fix'}">${STEPS[u.step][1]}</span>`}<span class="dim">${esc(m.kind)}${m.short > 1 ? `, ${m.short} reports` : ''}${u.days > 0 ? `, ${plural(u.days, 'day')} late` : ''}</span></header>`;
        if (m.link2feed) return head + '<p>This partner is on Link2Feed, so staff pull these numbers. No reminder needed.</p>';
        if (u.step === 'wait') return head + `<p>${u.days > 0 ? `The first reminder is due at ${E.SET.emailAfter} days late.` : 'Not late yet.'}</p>`;
        const id = 'rem-' + m.partner, msg = remind(m, u.step), done = called[callKey(m)];
        if (u.step === 'call') return head + `<div class="act"><ul>${msg.split('\n').map(t => `<li>${esc(t.slice(2))}</li>`).join('')}</ul><div class="row"><button class="${done ? '' : 'main'}" data-called="${esc(m.partner)}">${done ? `Called ${day(done)}. Undo` : 'I called them'}</button></div></div>`;
        return head + `<div class="act">${u.step === 'email' ? `<p><b>Subject:</b> ${esc(subject(m))}</p>` : ''}<textarea id="${esc(id)}" ${u.step === 'text' ? 'class="short"' : ''} aria-label="Reminder for ${esc(pn(m.partner))}">${esc(msg)}</textarea><div class="row"><button class="main" data-copy="${esc(id)}">Copy ${u.step === 'email' ? 'email' : 'text'}</button><button data-compose="${u.step}" data-partner="${esc(m.partner)}">Open in ${u.step === 'email' ? 'email' : 'Messages'}</button></div></div>`;
      };
      return `<h2>${res.missing.length ? `${plural(res.missing.length, 'report is', 'reports are')} still missing` : 'Every report is in'}</h2><p>${fmt(res.owed)} were owed for ${monthName(month)}, due ${day(res.due)}. The reminder gets firmer the later a report is. You can edit it, and you send it yourself.</p>
      <ol class="steps">${Object.entries(STEPS).map(([k, [when, what]]) => `<li ${k === u.step ? 'aria-current="step"' : ''}><b>${what}</b>${when}</li>`).join('')}</ol>
      <div class="bar"><label>Your name, for the sign-off<input id="me" autocomplete="name" value="${esc(me)}"></label><label>Show reminders as of<input id="asof" type="date" value="${asOf}"></label></div>
      ${res.missing.map(m => `<article class="rep">${one(m)}</article>`).join('')}
      ${res.unexpected.length ? `<p class="note">Reported but not on the list of who owes one: ${esc(res.unexpected.map(pn).join(', '))}.</p>` : ''}
      <h2 style="margin-top:24px">${plural(res.late.length, 'report')} came in after ${day(res.due)}</h2>${res.late.length ? `<p>${[...res.late].sort((a, b) => a.submitted < b.submitted ? 1 : -1).map(r => `${esc(pn(r.partner))}, ${day(esc(r.submitted))}`).join('; ')}</p>` : ''}`;
    } },
    patterns: { hidden: true, tab: 'Made-up numbers?', n: () => res.reports.filter(r => r.flags.some(f => f.pattern)).length, html() {
      const T = [['copied_month', 'Same as last month', 'All 11 counts match the month before', 1], ['scaled', 'Last month, scaled', 'Every count moved by the same percentage', 1], ['copied_partner', 'Same as another partner', 'Two partners share every age and ethnicity count'], ['round', 'Too many round numbers', 'More counts end in zero than chance allows'], ['one_each', 'One person per household', 'Households equal people, yet children are listed']];
      const by = id => res.reports.filter(r => r.flags.some(f => f.id === id)), hits = res.reports.filter(r => r.flags.some(f => f.pattern));
      return `<h2>Numbers that may have been made up</h2><p>Real counts are uneven. These five checks look for numbers that are too tidy or were copied. A match is a reason to ask, not proof: a partner may be estimating, or may have misread the form.</p>
      <div class="tests">${T.map(([id, t, d, prior]) => `<b>${t}</b><span class="d dim">${d}</span><span>${prior && !res.prior ? `Needs ${monthName(E.prevMonth(month))}’s reports` : by(id).length ? `<b>${by(id).length} found</b>` : 'None found'}</span>`).join('')}</div>
      ${names.some(n => n.name.startsWith('practice')) ? '<p class="note">October is a practice file we invented, with copied numbers planted in it. P-024 and P-044 did nothing wrong in the food bank’s sample.</p>' : ''}${hits.map(card).join('')}`;
    } },
    areas: { tab: 'Where help is needed', html() {
      const a = E.areas(data, res, decisions(), signals), S = Object.keys(E.SIGNALS);
      if (!a.rows.length || !a.rows.some(r => r.score != null)) return need('byzip', 'to compare areas');
      const max = Object.fromEntries(S.map(k => [k, Math.max(...a.rows.map(r => r[k] || 0), 1e-9)])), top = a.rows.slice(0, 3);
      const show = { served: r => fmt(r.served), often: r => r.often == null ? 'none' : r.often.toFixed(2), perSite: r => r.sites === 0 ? 'No site' : r.perSite == null ? 'none' : fmt(Math.round(r.perSite)) };
      const none = a.rows.filter(r => r.sites === 0 && r.unique), freq = a.rows.filter(r => r.frequent >= E.SET.smallCell).sort((x, y) => y.frequent / y.unique - x.frequent / x.unique), fm = freq.length ? freq[0].frequent / freq[0].unique : 1, hidden = a.rows.filter(r => r.frequent != null && r.frequent < E.SET.smallCell);
      return `<h2>Montgomery County ZIP codes that stand out for need</h2><p>We line up the county’s ${a.rows.length} ZIP codes on each ticked signal, from lowest to highest, and average their places. Untick a signal to see how the order changes.</p>
      <div class="three">${top.map(r => `<div><b>${esc(r.zip)}</b>${esc(r.town)}<p>${[`${fmt(r.served)} people served`, r.often && `${r.often.toFixed(1)} visit days each`, r.sites != null && (r.sites ? plural(r.sites, 'partner site') : 'no partner site')].filter(Boolean).join(', ')}</p></div>`).join('')}</div>
      ${countyMap(a)}
      ${compare(a)}
      ${charts(a)}
      <h2>All ${a.rows.length} ZIP codes</h2>
      <div class="zips"><div class="h">ZIP code</div>${S.map(k => `<div class="h"><label title="${E.SIGNALS[k].help}"><input type="checkbox" id="s-${k}" data-signal="${k}" ${signals.includes(k) ? 'checked' : ''}>${E.SIGNALS[k].label}</label></div>`).join('')}<div class="h u">Different people</div>
      ${a.rows.map(r => `<div><span><b>${esc(r.zip)}</b> ${esc(r.town)}</span></div>${S.map(k => `<div class="mb">${r.sites === 0 && k === 'perSite' ? '' : `<i style="width:${(60 * (r[k] || 0) / max[k]).toFixed(1)}%"></i>`}<span>${r.small && k !== 'served' ? 'under ' + E.SET.smallCell : show[k](r)}</span></div>`).join('')}<div class="u">${r.small ? 'under ' + E.SET.smallCell : r.unique == null ? (a.now ? 'no visits' : 'none') : fmt(r.unique)}</div>`).join('')}</div>
      <p style="margin-top:16px" class="dim">People served comes from form reports and can count someone more than once.${a.heldOut ? ` ${plural(a.heldOut, 'report')} still waiting for a decision ${a.heldOut === 1 ? 'is' : 'are'} left out, so the order may shift.` : ''}${a.noZip ? ` ${plural(a.noZip, 'report')} came without ZIP codes, mostly from Link2Feed.` : ''} A ZIP code can also look quiet because people there can’t reach a pantry.</p>
      ${none.length ? `<p class="note">No partner site on the list: ${none.map(r => `${esc(r.zip)} ${esc(r.town)}, where ${fmt(r.unique)} different people still visited a pantry somewhere`).join('; ')}.</p>` : ''}
      ${a.now ? `<div class="two"><section><h2>Where people come back most often</h2><p>Share of people who visited on ${E.SET.frequentDays} or more days in ${monthName(month)}.</p>${freq.map(r => `<div class="zips" style="grid-template-columns:120px minmax(0,1fr)"><div><span><b>${esc(r.zip)}</b> ${esc(r.town)}</span></div><div class="mb" style="flex-direction:row;align-items:center!important"><i style="width:${(45 * r.frequent / r.unique / fm).toFixed(1)}%"></i><span>${Math.round(100 * r.frequent / r.unique)}% (${r.frequent} people)</span></div></div>`).join('')}${hidden.length ? `<p class="dim" style="margin-top:12px">Not shown because fewer than ${E.SET.smallCell} people did: ${hidden.map(r => esc(r.zip)).join(', ')}. Groups that small could point to a person.</p>` : ''}</section>
      <section><h2>${fmt(a.now.people)} different people, ${fmt(a.now.records)} visit records</h2><p>Each random key is counted once for the month, under the ZIP code it gave most often. Two records on the same day count as one visit day.</p><table><tbody>
      <tr><td>Anonymous records, which can’t be counted once</td><td class="num">${fmt(a.now.anonymous)}</td></tr><tr><td>People with no ZIP code on any visit</td><td class="num">${fmt(a.now.noZip)}</td></tr><tr><td>Possible double entries: same person, day, partner and program</td><td class="num">${fmt(a.now.doubles)}</td></tr>${a.beyond ? `<tr><td>People living outside the county’s ZIP codes</td><td class="num">${fmt(a.beyond)}</td></tr>` : ''}</tbody></table><p class="dim" style="margin-top:12px">The visit file covers ${new Set(data.visits.map(v => v.partner_id)).size} partners, so these are not county totals.</p></section></div>` : need('visits', 'to count each person once')}`;
    } },
    activity: { hidden: true, tab: 'Who did what', n: () => log.length, html() {
      if (!online) return '<h2>Who did what</h2><p class="note">This shows the shared log when the tool is run from the server and you are signed in. Here, decisions are saved only on this computer.</p>';
      return `<h2>Who did what</h2><p>Every decision and next step, newest first, with who made it. The log is kept on the server and can’t be edited from the page.</p>${log.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>Report</th><th>What</th><th>Value</th></tr></thead><tbody>${log.slice().reverse().map(l => `<tr><td>${esc(l.at.replace('T', ' ').slice(0, 16))}</td><td>${esc(l.by)}</td><td>${esc(l.report_id)}</td><td>${esc(l.what)}</td><td>${esc(l.value)}</td></tr>`).join('')}</tbody></table></div>` : '<p>Nothing yet.</p>'}`;
    } },
    send: { tab: 'Totals to send', html() {
      const t = E.totals(res, decisions()), nm = E.nextMonth(month), d = n => `${MON[+nm.slice(5) - 1].slice(0, 3)} ${n}`, z = Object.values(t.zip).reduce((a, b) => a + b, 0);
      return `${schedule()}<h2>${monthName(month)} totals</h2>${t.waiting.length ? `<p class="note bad">Not final: ${plural(t.waiting.length, 'report is', 'reports are')} waiting for a decision and left out of these totals. ${t.waiting.map(i => esc(pn(res.reports.find(r => r.id === i).partner))).join(', ')}.</p>` : '<p class="note">Every report that had to be fixed has a decision.</p>'}${res.missing.length ? `<p>${plural(res.missing.length, 'partner report')} not in yet: ${esc(res.missing.map(m => pn(m.partner)).join(', '))}.</p>` : ''}
      <div class="row" style="margin:16px 0"><button class="main" data-save="totals">Totals for leadership (${d(8)}) and Houston’s survey (${d(10)})</button><button class="main" data-save="zip">ZIP file for Houston (${d(15)})</button><button data-save="flags">Flag list with reasons</button></div>
      <div class="two"><section><h3>${plural(t.counted, 'report')} counted</h3><table><tbody>${E.COUNTS.map(f => `<tr><td>${E.LABEL[f]}</td><td class="num">${fmt(t.ready[f])}</td></tr>`).join('')}</tbody></table></section>
      <section><h3>By kind of report</h3><table><thead><tr><th></th><th class="num">Reports</th><th class="num">Households</th><th class="num">People</th></tr></thead><tbody>${Object.entries(t.byKind).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${fmt(v.reports)}</td><td class="num">${fmt(v.households)}</td><td class="num">${fmt(v.people)}</td></tr>`).join('')}</tbody></table>
      <p style="margin-top:20px">The ZIP file has ${fmt(z)} people from ${plural(t.zipReports, 'report')}. ${t.noZip ? `${plural(t.noZip, 'counted report')} came without ZIP codes. Add those from Link2Feed before sending.` : ''}</p>${t.zipMismatch.length ? `<p class="note">ZIP codes still don’t match the total on ${esc(t.zipMismatch.join(', '))}, which you kept as sent.</p>` : ''}</section></div>`;
    } }
  };
  // The three places each month's numbers go, and the day of the next month each is due.
  const DEADLINES = [
    [8, 'Leadership', 'The food bank’s own leaders see the totals first: how many households and people were served.'],
    [10, 'Houston Food Bank’s survey', 'Houston Food Bank supplies this food bank and sends a survey each month. It asks for the same kind of totals.'],
    [15, 'ZIP code file to Houston', 'The people served, split up by ZIP code. It shows Houston where the people being helped live.']
  ];
  function schedule() {
    const nm = E.nextMonth(month), rows = DEADLINES.map(([n, who, what]) => { const iso = `${nm}-${String(n).padStart(2, '0')}`; return { iso, who, what, past: E.urgency(iso, today()).days }; });
    const next = rows.find(x => x.past <= 0), when = n => n > 0 ? `${plural(n, 'day')} ago` : n === 0 ? 'Today' : n === -1 ? 'Tomorrow' : `In ${-n} days`;
    return `<h2>Where ${monthName(month)}’s numbers go</h2><p>Partner reports are due ${day(res.due)}. That leaves ${DEADLINES[0][0] - E.SET.dueDay} days to chase late partners and fix mistakes before the first deadline.</p>
      <ol class="steps due">${rows.map(x => `<li ${x === next ? 'aria-current="step"' : ''}><b>${day(x.iso)}: ${x.who}</b><span>${when(x.past)}</span><p>${x.what}</p></li>`).join('')}</ol>`;
  }
  // Side by side view of up to three ZIP codes, for this month and any other month that is loaded.
  let picked = [];
  function compare(a) {
    const zips = a.rows.map(r => r.zip).sort();
    if (!picked.length) picked = [a.rows[0].zip, a.rows[1]?.zip || '', ''];
    const chosen = [...new Set(picked.filter(z => zips.includes(z)))], row = z => a.rows.find(r => r.zip === z);
    const months = E.months(data).map(m => { const c = E.check(data, m), d = Object.fromEntries(c.reports.map(r => [r.id, decided(r)]).filter(x => x[1])); return { m, t: E.totals(c, d) }; }).filter(x => x.t.zipReports);
    const lines = [
      ...months.map(x => [`People served, ${monthName(x.m)} ${x.m.slice(0, 4)}`, z => fmt(x.t.zip[z] || 0)]),
      ...a.trend.map((m, i) => [`Different people, ${monthName(m)} ${m.slice(0, 4)}`, z => row(z).trend[i] == null ? `Under ${E.SET.smallCell}` : fmt(row(z).trend[i])]),
      ...(a.now ? [['Visit days per person', z => row(z).often == null ? 'none' : row(z).often.toFixed(2)],
        [`Came ${E.SET.frequentDays} or more days`, z => row(z).frequent >= E.SET.smallCell ? fmt(row(z).frequent) : `Under ${E.SET.smallCell}`]] : []),
      ...(data.partners ? [['Partner sites', z => fmt(row(z).sites)], ['People per partner site', z => row(z).sites ? fmt(Math.round(row(z).perSite)) : 'No site']] : []),
      ['Place in the need ranking', z => `${a.rows.indexOf(row(z)) + 1} of ${a.rows.length}`]
    ];
    const select = i => `<label>ZIP code ${i + 1}<select id="cmp${i}" data-cmp="${i}"><option value="">None</option>${zips.map(z => `<option value="${esc(z)}" ${picked[i] === z ? 'selected' : ''}>${esc(z)} ${esc(row(z).town)}</option>`).join('')}</select></label>`;
    return `<section class="compare"><h2>Compare ZIP codes</h2><div class="bar">${[0, 1, 2].map(select).join('')}</div>${chosen.length ? `<div class="scroll"><table><thead><tr><th></th>${chosen.map(z => `<th class="num">${esc(z)}<br>${esc(row(z).town)}</th>`).join('')}</tr></thead><tbody>${lines.map(([label, get]) => `<tr><td>${label}</td>${chosen.map(z => `<td class="num">${get(z)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="dim">Pick a ZIP code to see its numbers.</p>'}
      <p class="dim" style="margin-top:8px">To compare months, drop in both months’ report and ZIP code files together.</p></section>`;
  }
  /* ---------- charts. Hover any mark for its number; every number is also written out ---------- */
  const HUES = ['#2a78d6', '#eb6834', '#1baf7a']; // checked for color-blind viewers on white
  const svg = (w, h, label, body) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${body}</svg>`;
  const txt = (x, y, t, anchor = 'middle', cls = '') => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${esc(t)}</text>`;

  // Trend: one line per picked ZIP code.
  function lineChart(a) {
    const zips = [...new Set(picked.filter(z => a.rows.some(r => r.zip === z)))], series = zips.map(z => ({ z, v: a.rows.find(r => r.zip === z).trend }));
    if (a.trend.length < 2) return '<p class="dim">A trend needs visits from at least two months.</p>';
    if (!series.length) return '<p class="dim">Pick a ZIP code above to see its trend.</p>';
    const max = Math.ceil(Math.max(...series.flatMap(s => s.v.filter(v => v != null)), 10) * 1.15 / 10) * 10;
    const x = i => 44 + i * 248 / (a.trend.length - 1), y = v => 190 - 170 * v / max;
    let out = [0, max / 2, max].map(v => `<line class="grid" x1="36" x2="300" y1="${y(v)}" y2="${y(v)}"/>${txt(30, y(v) + 4, fmt(v), 'end', 'dim')}`).join('');
    out += a.trend.map((m, i) => txt(x(i), 212, monthName(m).slice(0, 3), 'middle', 'dim')).join('');
    const ends = series.map((s, k) => ({ k, v: s.v.at(-1) })).filter(e => e.v != null).map(e => ({ ...e, y: y(e.v) })).sort((p, q) => p.y - q.y);
    ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 15) e.y = ends[i - 1].y + 15; });
    series.forEach((s, k) => {
      let d = '', pen = 'M'; s.v.forEach((v, i) => { if (v == null) pen = 'M'; else { d += `${pen}${x(i)} ${y(v)}`; pen = 'L'; } });
      out += `<path d="${d}" fill="none" stroke="${HUES[k]}" stroke-width="2"/>` + s.v.map((v, i) => v == null ? '' : `<circle cx="${x(i)}" cy="${y(v)}" r="5" fill="${HUES[k]}" stroke="#fff" stroke-width="2"><title>${esc(s.z)}, ${monthName(a.trend[i])}: ${fmt(v)} people</title></circle>`).join('');
    });
    out += ends.map(e => txt(304, e.y + 4, fmt(e.v), 'start')).join('');
    return svg(340, 220, `Different people per month for ZIP codes ${zips.join(', ')}`, out) + `<p class="legend">${series.map((s, k) => `<span><i style="background:${HUES[k]}"></i>${esc(s.z)}</span>`).join('')}</p>`;
  }

  // Histogram: how many days each person visited. Small groups at the long end are pooled so nobody can be picked out.
  function histogram(now) {
    const top = 6, bins = Array.from({ length: top }, (_, i) => ({ from: i + 1, n: 0 }));
    for (const [days, n] of Object.entries(now.byDays)) bins[Math.min(+days, top) - 1].n += n;
    while (bins.length > 1 && bins.at(-1).n < E.SET.smallCell) { const last = bins.pop(); bins.at(-1).n += last.n; bins.at(-1).pooled = true; }
    if (bins.at(-1).from === top) bins.at(-1).pooled = true;
    const max = Math.max(...bins.map(b => b.n), 1), w = 300 / bins.length;
    return svg(340, 220, `People by number of visit days in ${monthName(now.month)}`, bins.map((b, i) => {
      const h = 160 * b.n / max, left = 20 + i * w, name = `${b.from}${b.pooled ? '+' : ''}`, n = b.n < E.SET.smallCell ? `<${E.SET.smallCell}` : fmt(b.n);
      return `<rect x="${left + 1}" y="${190 - h}" width="${w - 2}" height="${h}" fill="${HUES[0]}"><title>${name} visit days: ${n} people</title></rect>${txt(left + w / 2, 184 - h, n)}${txt(left + w / 2, 208, name, 'middle', 'dim')}`;
    }).join('') + '<line class="grid" x1="20" x2="320" y1="190" y2="190"/>') + '<p class="dim center">Days visited in the month</p>';
  }

  // Donut: the age mix of everyone on the reports counted so far.
  function donut(ready) {
    const parts = E.AGES.map((k, i) => ({ label: E.LABEL[k], v: ready[k], c: HUES[i] })), total = parts.reduce((s, p) => s + p.v, 0);
    if (!total) return '<p class="dim">No age numbers yet.</p>';
    const C = 2 * Math.PI * 70; let at = 0;
    const rings = parts.map(p => { const len = C * p.v / total, out = `<circle cx="110" cy="100" r="70" fill="none" stroke="${p.c}" stroke-width="36" stroke-dasharray="${Math.max(len - 2, 0)} ${C - Math.max(len - 2, 0)}" stroke-dashoffset="${-at}" transform="rotate(-90 110 100)"><title>${p.label}: ${fmt(p.v)} people</title></circle>`; at += len; return out; }).join('');
    return svg(220, 200, 'Age mix of people served', rings + txt(110, 98, fmt(total), 'middle', 'big') + txt(110, 118, 'people', 'middle', 'dim')) +
      `<p class="legend">${parts.map(p => `<span><i style="background:${p.c}"></i>${esc(p.label)}: <b>${Math.round(100 * p.v / total)}%</b></span>`).join('')}</p>`;
  }

  function charts(a) {
    return `<div class="charts"><figure><h3>Trend by ZIP code</h3><p>Different people each month, for the ZIP codes picked above.</p>${lineChart(a)}</figure>
      ${a.now ? `<figure><h3>How often people come</h3><p>People by number of visit days in ${monthName(month)}, from partners with visit records.</p>${histogram(a.now)}</figure>` : ''}
      <figure><h3>Who is being served</h3><p>Age mix on the ${monthName(month)} reports counted so far, county-wide.</p>${donut(E.totals(res, decisions()).ready)}</figure></div>`;
  }

  // County map. Darker red means the ZIP code ranks higher for need with the signals ticked below.
  const SHADES = ['#fbe4e5', '#f5b5b9', '#e8787f', '#cc3a45', '#8c0f19'];
  function countyMap(a) {
    const M = window.MAP; if (!M) return '';
    const ranked = a.rows.filter(r => r.score != null), shade = r => r.score == null ? null : SHADES.length - 1 - Math.floor(ranked.indexOf(r) * SHADES.length / ranked.length);
    const tip = r => `${r.zip} ${r.town}: ${r.score == null ? 'not ranked' : `number ${ranked.indexOf(r) + 1} of ${ranked.length} for need`}. ${fmt(r.served)} people served${r.sites == null ? '' : `, ${plural(r.sites, 'partner site')}`}.`;
    const shapes = a.rows.filter(r => M.zips[r.zip]).map(r => `<path d="${M.zips[r.zip].d}" fill="${shade(r) == null ? '#e3e5e7' : SHADES[shade(r)]}"><title>${esc(tip(r))}</title></path>`).join('');
    const labels = a.rows.filter(r => M.zips[r.zip]).map(r => `<text x="${M.zips[r.zip].at[0]}" y="${M.zips[r.zip].at[1] + 4}" class="${shade(r) >= 3 ? 'on' : ''}">${esc(r.zip)}</text>`).join('');
    const [bx, by] = M.bank.at;
    return `<section class="mapcard"><h2>Montgomery County, Texas</h2><p>Darker ZIP codes need more focus. Hover over one to see its numbers.</p>
      <svg viewBox="0 0 ${M.w} ${M.h}" role="img" aria-label="Map of Montgomery County ZIP codes shaded by need. The food bank is in ZIP code 77385."><clipPath id="county"><path d="${M.county}"/></clipPath><g class="zipshapes" clip-path="url(#county)">${shapes}</g><path class="county" d="${M.county}"/>${labels}
      <g class="bank"><title>Montgomery County Food Bank, ${esc(M.bank.address)}</title><line x1="${bx}" y1="${by}" x2="524" y2="162"/><circle class="halo" cx="${bx}" cy="${by}" r="18"/><circle cx="${bx}" cy="${by}" r="11"/><path d="M${bx - 5} ${by}L${bx} ${by - 5}L${bx + 5} ${by}V${by + 5}H${bx - 5}Z"/><rect x="508" y="132" width="104" height="30" rx="6"/><text x="560" y="152">Food bank</text></g></svg>
      <p class="legend">${[['Most focus', 4], ['', 3], ['', 2], ['', 1], ['Least', 0]].map(([l, i]) => `<span><i style="background:${SHADES[i]}"></i>${l}</span>`).join('')}<span><i class="pin"></i>Food bank</span><span><i class="line"></i>Montgomery County line</span></p>
      <p class="dim src">${esc(M.bank.address)}. Boundaries from the U.S. Census Bureau. Trimmed to the county line: the parts of ZIP codes that reach into other counties aren’t drawn. White areas inside the line aren’t in the 21 ZIP codes on the list.</p></section>`;
  }

  const need = (type, why) => `<p class="note">Add the “${E.TYPES[type].name}” file ${why}.</p>`;

  const SAVE = {
    totals() { const t = E.totals(res, decisions()); save(`totals-${month}.csv`, [['measure', 'total'], ['reports_counted', t.counted], ['reports_waiting_for_decision', t.waiting.length], ['reports_missing', res.missing.length], ...E.COUNTS.map(f => [f, t.ready[f]])]); },
    zip() { const t = E.totals(res, decisions()), town = new Map(E.areaOf(data).map(z => [z.zip, z.town])); save(`people-by-zip-${month}.csv`, [['reporting_month', 'zip', 'town', 'people'], ...Object.keys(t.zip).sort().map(z => [month, z, town.get(z) || 'outside service area', t.zip[z]])]); },
    flags() { const s = r => saved[r.id] || {}; save(`flags-${month}.csv`, [['report_id', 'partner_id', 'partner_name', 'level', 'what', 'why', 'suggestion', 'decision', 'decided_by', 'owner', 'next_step', 'due'], ...res.reports.flatMap(r => r.flags.map(f => [r.id, r.partner, res.names[r.partner] || '', LEVEL[f.level], f.title, f.why, f.fix ? Object.entries(f.fix).map(([k, v]) => k === 'exclude' ? 'leave out' : `${k} = ${v}`).join('; ') : '', DONE[decided(r)] || 'open', decided(r) ? s(r).by || '' : '', s(r).owner || '', s(r).next || '', s(r).due || '']))]); }
  };

  /* ---------- drawing ---------- */
  function frame() {
    const t = E.totals(res, decisions()), f = res.reports.filter(r => r.level === 'fix' && state(r) !== 'ok').length;
    $('headline').textContent = !res.reports.length ? 'Drop in the monthly reports to start' : f ? `${f} of ${res.reports.length} reports need a fix before ${monthName(month)} goes out` : `${monthName(month)}’s ${res.reports.length} reports are ready${res.missing.length ? `, ${res.missing.length} still missing` : ''}`;
    $('figures').innerHTML = !res.reports.length ? '' : [['People, as sent in', fmt(t.sent.people)], ['People, checked so far', fmt(t.ready.total_individuals)], ['Worth a look', fmt(res.reports.filter(r => state(r) === 'check').length)], ['Reports missing', data.expected ? fmt(res.missing.length) : 'unknown']].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    const worst = new Map(); for (const r of res.reports) { const o = worst.get(r.partner); if (!o || rank[state(r)] < rank[state(o)]) worst.set(r.partner, r); }
    const all = [...new Set([...worst.keys(), ...res.missing.map(m => m.partner)])].sort();
    $('wall').innerHTML = all.map(p => { const r = worst.get(p), s = r ? state(r) : 'missing', l = r ? LEVEL[s] : 'Not in yet'; return `<button class="${s}" ${r ? `data-open="${esc(r.id)}"` : 'data-go="missing"'} title="${esc(pn(p))}: ${l}" aria-label="${esc(pn(p))}: ${l}">${esc(p.replace(/^P-/, ''))}</button>`; }).join('');
    document.querySelector('.key').hidden = !all.length;
    $('loaded').innerHTML = names.length ? `${sample ? '<b>Showing the invented sample data.</b> ' : ''}${names.map(n => `${E.TYPES[n.type].name} (${fmt(n.rows)} rows)`).join(', ')}` : 'No files loaded.';
    $('practice').hidden = !sample || names.some(n => n.name.startsWith('practice'));
    $('notes').innerHTML = (res.away?.length ? `<p class="note">Montgomery County only. Left out because their site is outside the service area: ${esc(res.away.join(', '))}.</p>` : '') + notes.map(n => `<p class="note ${n.bad ? 'bad' : ''}">${esc(n.text)}</p>`).join('');
  }
  function view() {
    const at = VIEWS[location.hash.slice(1)] && !VIEWS[location.hash.slice(1)].hidden ? location.hash.slice(1) : 'reports';
    $('tabs').innerHTML = Object.entries(VIEWS).filter(([, v]) => !v.hidden).map(([k, v]) => `<a href="#${k}" ${k === at ? 'aria-current="page"' : ''}>${v.tab}${v.n && res.reports.length ? ` <span>${v.n()}</span>` : ''}</a>`).join('');
    $('view').innerHTML = res.reports.length ? VIEWS[at].html() + (at === 'send' ? VIEWS.activity.html() : '') : '<h2>Nothing to check yet</h2><p>Start with the monthly reports file. Add the ZIP code file, the list of who owes a report, the visits and the partner list to switch on the other tabs.</p>';
  }
  function refresh() {
    const ms = E.months(data); if (!ms.includes(month)) month = ms.at(-1) || null;
    $('month').innerHTML = ms.map(m => `<option value="${m}" ${m === month ? 'selected' : ''}>${monthName(m)} ${m.slice(0, 4)}</option>`).join(''); $('month').hidden = !ms.length;
    res = month ? E.check(data, month) : { reports: [], missing: [], late: [], unexpected: [], prior: 0 };
    if (data.reports && !month) notes.push({ bad: true, text: 'The reports need a reporting_month like 2026-11.' });
    frame(); view(); popCalls();
  }
  function open(id) {
    const r = res.reports.find(x => x.id === id); query = r.partner.toLowerCase(); filter = isOpen(r) ? 'open' : r.flags.length ? 'done' : 'all';
    if (filter === 'all') { if (location.hash !== '#reports') history.replaceState(null, '', '#reports'); view(); $('list').innerHTML = card(r); } else { if (location.hash !== '#reports') history.replaceState(null, '', '#reports'); view(); }
    $('tabs').scrollIntoView({ block: 'start' });
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.act === 'copydraft') copy($('draft').value);
    else if (d.act === 'next') saveNext(d.id);
    else if (d.act) {
      const r = res.reports.find(x => x.id === d.id), again = decided(r) === d.act;
      if (online) { if (!await post(r, { d: again ? null : d.act })) return; }
      else if (again) delete saved[r.id]; else saved[r.id] = { d: d.act, s: stamp(r) };
      draft = d.act === 'ask' && !again ? r.id : null; remember(); const y = scrollY; frame(); view(); scrollTo(0, y);
      toast(again ? 'Decision undone' : d.act === 'ask' ? 'Message drafted. Copy it when it’s ready.' : `${pn(r.partner)}: ${DONE[d.act].toLowerCase()}. Undo it under “Decided”.`);
    }
    else if (d.filter) { filter = d.filter; query = ''; view(); }
    else if (d.open) open(d.open);
    else if (d.all) { showAll.has(d.all) ? showAll.delete(d.all) : showAll.add(d.all); view(); }
    else if (d.go) { location.hash = d.go; $('tabs').scrollIntoView({ block: 'start' }); }
    else if (d.copy) copy($(d.copy).value);
    else if (d.save) SAVE[d.save]();
    else if (d.compose) {
      const m = res.missing.find(x => x.partner === d.partner), text = encodeURIComponent($('rem-' + d.partner).value);
      location.href = d.compose === 'email' ? `mailto:?subject=${encodeURIComponent(subject(m))}&body=${text}` : `sms:?&body=${text}`;
    }
    else if (d.called) {
      const k = `${month}|${d.called}`; if (called[k]) delete called[k]; else called[k] = today();
      try { localStorage.setItem('report-calls', JSON.stringify(called)); } catch { /* fine without */ }
      popCalls(); view();
    }
    else if (b.id === 'later') { quiet = true; $('calls').close(); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'q') { query = e.target.value.trim().toLowerCase(); $('list').innerHTML = reportList(); }
    if (e.target.dataset.signal) { const k = e.target.dataset.signal, next = signals.includes(k) ? signals.filter(s => s !== k) : [...signals, k]; if (next.length) signals = next; else toast('Keep at least one signal ticked.'); view(); $('s-' + k).focus(); }
  });
  document.addEventListener('change', e => {
    if (e.target.dataset.cmp) { picked[+e.target.dataset.cmp] = e.target.value; view(); $(e.target.id).focus(); }
    if (e.target.id === 'me') { me = e.target.value.trim(); try { localStorage.setItem('report-sender', me); } catch { /* fine without */ } view(); }
    if (e.target.id === 'asof') { asOf = e.target.value || today(); quiet = false; view(); popCalls(); }
  });
  $('calls').addEventListener('cancel', () => { quiet = true; });
  addEventListener('hashchange', view);
  // Ask the server who is signed in and what has been decided. If there is no server, carry on from this computer.
  fetch('/api/state').then(r => r.ok ? r.json() : null).then(s => { if (s) { online = true; who = s.me; roles = s.roles || []; saved = s.decisions || {}; log = s.log || []; } }).catch(() => {}).finally(loadSample);
}
