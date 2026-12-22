/* Homecoming's dashboard: today's work, patients and recall, open times, messages, the monthly
   report and settings. On GitHub Pages (or with #demo) it runs a demo: the same code, with a
   made-up dental practice, kept in this tab. Nobody in it is real and nothing is sent. */
(function () {
  'use strict';
  var E = window.HomecomingEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('homecoming-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('homecoming-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null;
  var ui = { busy: false, filter: 'all', q: '', month: 'this' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function ago(iso) { var s = Math.round((S.now - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function niceDate(d) { return d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === S.today.slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' }) : ''; }
  function recall(p) { return el('span', { class: 'st ' + p.recall, text: p.recall === 'none' && p.recallDue ? 'Due ' + niceDate(p.recallDue) : p.recallLabel }); }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Homecoming': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.patients && r.data.openings) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    D = await E.core.Homecoming.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', publicUrl: 'https://recall.brightside.example', demo: true });
    await E.sim.demoSetup(D, CLOCK);
    S = D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); var q = h.split('?'); return { parts: (q[0] || 'today').split('/'), query: new URLSearchParams(q[1] || '') }; }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route().parts;
    var nav = { patient: 'patients' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'patients') page = patientsPage();
    else if (v[0] === 'patient' && S.patients.find(function (p) { return p.id === v[1]; })) page = patientPage(S.patients.find(function (p) { return p.id === v[1]; }));
    else if (v[0] === 'openings') page = openingsPage();
    else if (v[0] === 'messages') page = messagesPage();
    else if (v[0] === 'report') page = reportPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = todayPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* ------------------------------------------------------------ today */
  function figures(m) {
    return el('div', { class: 'stats' }, [
      el('div', { class: 'stat' }, [el('b', { text: m.newReviews === null ? '–' : (m.newReviews >= 0 ? '+' : '') + m.newReviews }), el('span', { text: 'new Google reviews' + (m.rating ? ', rated ' + m.rating : '') })]),
      el('div', { class: 'stat' }, [el('b', { text: String(m.recallsBooked) }), el('span', { text: 'recalls booked by text' })]),
      el('div', { class: 'stat' }, [el('b', { text: String(m.newPatients) }), el('span', { text: 'new patients' })]),
      el('div', { class: 'stat' }, [el('b', { text: String(m.reviewRequests) }), el('span', { text: 'review requests sent' })]),
    ]);
  }
  function personRow(p, extra, actions) {
    return el('div', { class: 'prow' }, [el('a', { href: '#/patient/' + p.id, class: 'who' }, [el('span', { class: 'av', text: p.initials }), el('span', {}, [el('b', { text: p.name }), el('span', { class: 'meta', text: [p.mobileNice, extra].filter(Boolean).join(' · ') })])]), el('span', { class: 'acts' }, actions || [])]);
  }
  function todayPage() {
    var unread = S.inbox.filter(function (t) { return t.status === 'new'; });
    return el('div', {}, [head(S.thisMonth.label + ' so far', [el('a', { class: 'btn', href: '#/report', text: 'Monthly report' })]),
      figures(S.thisMonth),
      S.toSchedule.length ? el('div', { class: 'card attn' }, [el('h2', { text: 'Booked by text: add to your schedule' }), el('div', {}, S.toSchedule.map(function (p) { return personRow(p, p.booked.label + (p.booked.provider ? ' with ' + p.booked.provider : ''), [el('button', { class: 'btn small primary', type: 'button', text: 'It\'s on the schedule', onclick: function () { act('POST', '/api/patients/' + p.id + '/entered', {}); } })]); }))]) : null,
      unread.length ? el('div', { class: 'card' }, [el('h2', { text: 'Replies for ' + (S.settings.manager.name ? S.settings.manager.name.split(' ')[0] : 'the office') }), el('div', {}, unread.map(noteRow))]) : null,
      S.needCall.length ? el('div', { class: 'card' }, [el('h2', { text: 'Due back, no reply: give them a call' }), el('div', {}, S.needCall.map(function (p) { return personRow(p, p.recallDue ? 'due ' + niceDate(p.recallDue) + (p.monthsLate ? ', ' + p.monthsLate + ' mo late' : '') : '', [el('a', { class: 'btn small', href: 'tel:' + p.mobile, text: 'Call' }), el('button', { class: 'btn small', type: 'button', text: 'Called', onclick: function () { act('POST', '/api/patients/' + p.id + '/called', {}); } })]); }))]) : null,
      !S.toSchedule.length && !unread.length && !S.needCall.length ? el('p', { class: 'card meta', text: 'Nothing needs you today. Review requests and recall texts go out on their own.' }) : null,
    ]);
  }
  function noteRow(t) {
    return el('div', { class: 'note-row' }, [el('div', {}, [el('b', { text: t.name }), el('span', { class: 'meta', text: ' · ' + ago(t.at) }), el('p', { text: t.body })]), t.status === 'new' ? el('button', { class: 'btn small', type: 'button', text: 'Done', onclick: function () { act('POST', '/api/texts/' + t.id + '/done', {}); } }) : null]);
  }

  /* ------------------------------------------------------------ patients */
  function patientsPage() {
    var q = el('input', { id: 'pt-search', type: 'search', placeholder: 'Find a patient', value: ui.q, oninput: function () { ui.q = q.value; render(); } });
    var tabs = [['all', 'All'], ['overdue', 'Overdue'], ['offered', 'Texted'], ['booked', 'Booked by text'], ['call', 'Needs a call'], ['away', 'No texts']];
    var list = (ui.filter === 'overdue' ? S.overdue : S.patients.filter(function (p) { return ui.filter === 'all' || p.recall === ui.filter || (ui.filter === 'away' && !p.texts); })).filter(function (p) { return !ui.q || p.name.toLowerCase().indexOf(ui.q.toLowerCase()) >= 0; });
    var csv = el('textarea', { id: 'pt-csv', rows: 4, placeholder: 'name,mobile,email,last visit,recall due,texts\nMaya Rivera,212 555 0101,maya@example.com,2026-06-12,2026-12-12,yes' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var f = file.files[0]; if (f) f.text().then(function (t) { csv.value = t; }); } });
    var f = { name: el('input', { id: 'np-name' }), mobile: el('input', { id: 'np-mobile', type: 'tel' }), recall: el('input', { id: 'np-recall', type: 'date' }), texts: el('input', { type: 'checkbox', id: 'np-texts' }) };
    return el('div', {}, [head('Patients', [q]),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.filter === t[0] ? 'on' : '', 'aria-pressed': ui.filter === t[0] ? 'true' : 'false', text: t[1], onclick: function () { ui.filter = t[0]; render(); } }); })),
      el('div', { class: 'card table-wrap' }, [list.length ? el('table', {}, [el('thead', {}, [el('tr', {}, ['Patient', 'Last visit', 'Recall', 'Texts'].map(function (x) { return el('th', { text: x }); }))]), el('tbody', {}, list.slice(0, 300).map(function (p) { return el('tr', {}, [el('td', {}, [el('a', { href: '#/patient/' + p.id, text: p.name })]), el('td', { text: niceDate(p.lastVisit) }), el('td', {}, [recall(p), p.monthsLate ? el('span', { class: 'meta', text: ' ' + p.monthsLate + ' mo late' }) : null]), el('td', { text: p.optedOut ? 'Replied STOP' : p.texts ? 'Yes' : 'No' })]); }))]) : el('p', { class: 'meta', text: 'No patients here.' })]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/patients', { name: f.name.value, mobile: f.mobile.value, recallDue: f.recall.value, texts: f.texts.checked }); } }, [el('h2', { text: 'Add a patient' }), el('div', { class: 'two-col' }, [field('Name', f.name), field('Mobile', f.mobile)]), field('Recall due', f.recall), check('They agreed to get texts from the practice', f.texts), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add patient' })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import patients' }), el('p', { class: 'meta', text: 'A CSV export from your practice software, with name, mobile, last visit and recall due date. Only "yes" in a texts (or SMS consent) column means they agreed to texts; everyone else gets none. Patients with the same mobile are updated.' }), file, csv, el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Import', onclick: function () { act('POST', '/api/patients/import', { csv: csv.value }); } })])]),
    ]);
  }
  function patientPage(p) {
    var f = { name: el('input', { id: 'pp-name', value: p.name }), mobile: el('input', { id: 'pp-mobile', value: p.mobile, type: 'tel' }), email: el('input', { id: 'pp-email', value: p.email || '', type: 'email' }), recall: el('input', { id: 'pp-recall', type: 'date', value: p.recallDue }), texts: el('input', { type: 'checkbox', id: 'pp-texts', checked: p.texts, disabled: p.optedOut }) };
    var vd = el('input', { id: 'pv-date', type: 'date', value: S.today }), vt = el('input', { id: 'pv-time', type: 'time', value: '09:00' }), vp = el('input', { id: 'pv-prov' });
    var texts = S.texts.filter(function (t) { return t.patient === p.id; });
    return el('div', {}, [head(p.name, [p.mobile ? el('a', { class: 'btn', href: 'tel:' + p.mobile, text: 'Call' }) : null]),
      el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('span', { class: 'tags' }, [recall(p), p.optedOut ? el('span', { class: 'badge bad', text: 'Replied STOP' }) : null]), el('span', { class: 'meta', text: 'First visit ' + (niceDate(p.firstVisit) || 'unknown') + ' · last visit ' + (niceDate(p.lastVisit) || 'unknown') })]), p.booked ? el('p', { text: 'Booked by text: ' + p.booked.label + (p.booked.provider ? ' with ' + p.booked.provider : '') + (p.booked.entered ? '.' : '. Add it to your schedule.') }) : null]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/patients/' + p.id, { name: f.name.value, mobile: f.mobile.value, email: f.email.value, recallDue: f.recall.value, texts: f.texts.checked }); } }, [el('div', { class: 'two-col' }, [field('Name', f.name), field('Mobile', f.mobile)]), el('div', { class: 'two-col' }, [field('Email', f.email), field('Recall due', f.recall)]), check(p.optedOut ? 'They replied STOP. Texts stay off until they reply START.' : 'They agreed to get texts from the practice', f.texts), el('div', { class: 'row' }, [el('button', { class: 'btn', type: 'submit', text: 'Save' }), el('button', { class: 'btn small', type: 'button', text: 'Archive', onclick: function () { act('POST', '/api/patients/' + p.id, { archived: true }).then(function (r) { if (r) location.hash = '#/patients'; }); } })])]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/visits', { patient: p.id, date: vd.value, time: vt.value, provider: vp.value }); } }, [el('h2', { text: 'Add a visit' }), el('div', { class: 'inline' }, [field('Date', vd), field('Time', vt), field('With', vp)]), el('p', { class: 'meta', text: 'Sets their last visit and next recall, and their review request goes out a few hours later (once a year at most).' }), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add visit' })])]),
      el('div', { class: 'card' }, [el('h2', { text: 'Texts' }), texts.length ? el('div', { class: 'chat' }, texts.slice().reverse().map(function (t) { return el('div', { class: 'bubble ' + t.dir }, [el('span', { class: 'by', text: (t.dir === 'in' ? p.name.split(' ')[0] : S.settings.practice) + ' · ' + ago(t.at) }), el('p', { text: t.body })]); })) : el('p', { class: 'meta', text: 'No texts yet.' })]),
    ]);
  }

  /* ------------------------------------------------------------ openings */
  function openingsPage() {
    var f = { date: el('input', { id: 'op-date', type: 'date', value: S.today }), times: el('input', { id: 'op-times', placeholder: '09:30, 14:00' }), provider: el('input', { id: 'op-prov', placeholder: 'e.g. Sam (hygienist)' }) };
    var days = {};
    S.openings.forEach(function (o) { (days[o.date] = days[o.date] || []).push(o); });
    return el('div', {}, [head('Openings'),
      el('p', { class: 'meta', text: 'Open times in your hygiene schedule that patients can book by replying to a recall text. Each text offers the next two free ones. When a patient books one, add it to your schedule.' }),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/openings', { date: f.date.value, times: f.times.value, provider: f.provider.value }); } }, [el('div', { class: 'inline' }, [field('Day', f.date), field('Times', f.times, 'Separated by commas'), field('With', f.provider)]), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add openings' })])]),
      Object.keys(days).length ? el('div', { class: 'card' }, Object.keys(days).sort().map(function (d) { return el('div', { class: 'opday' }, [el('b', { text: new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) }), el('div', { class: 'tags' }, days[d].map(function (o) { return el('span', { class: 'slot' + (o.taken ? ' taken' : '') }, [el('span', { text: new Date(o.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: S.settings.tz }) + (o.provider ? ' · ' + o.provider : '') + (o.taken ? ' · ' + o.takenBy : '') }), o.taken ? null : el('button', { class: 'x', type: 'button', 'aria-label': 'Remove ' + o.label, text: '×', onclick: function () { act('POST', '/api/openings/' + o.id + '/remove', {}); } })]); }))]); })) : el('p', { class: 'card meta', text: 'No openings yet. Without them, recall texts ask patients to reply or call to book.' }),
    ]);
  }

  /* ------------------------------------------------------------ messages, report */
  var KINDS = { review: 'Review request', recall: 'Recall', 'recall-again': 'Recall, second text', booked: 'Booked', taken: 'Time taken', note: 'Reply', booking: 'Booking reply', stop: 'STOP', start: 'START' };
  function messagesPage() {
    return el('div', {}, [head('Messages', [el('button', { class: 'btn', type: 'button', text: 'Send what\'s due now', onclick: function () { act('POST', '/api/tick', {}); } })]),
      el('div', { class: 'card' }, [el('h2', { text: 'Replies' }), el('p', { class: 'meta', text: S.settings.manager.email ? 'Each reply is also emailed to ' + S.settings.manager.email + '.' : 'Add the office manager\'s email under Settings to get each reply by email too.' }), S.inbox.length ? el('div', {}, S.inbox.map(noteRow)) : el('p', { class: 'meta', text: 'No replies yet.' })]),
      el('div', { class: 'card table-wrap' }, [el('h2', { text: 'Every text' }), el('table', {}, [el('tbody', {}, S.texts.slice(0, 150).map(function (t) { return el('tr', {}, [el('td', { class: 'meta', text: ago(t.at) }), el('td', { text: (t.dir === 'in' ? 'From ' : 'To ') + t.name }), el('td', { text: KINDS[t.kind] || t.kind }), el('td', { class: t.status === 'failed' ? 'bad-text msg' : 'msg', text: t.status === 'failed' ? 'Failed: ' + t.error : t.body })]); }))])])]);
  }
  function reportPage() {
    var m = ui.month === 'last' ? S.lastMonth : S.thisMonth;
    var count = el('input', { id: 'rv-count', type: 'number', min: 0, class: 'w90' }), rating = el('input', { id: 'rv-rating', type: 'number', min: 1, max: 5, step: '0.1', class: 'w90' });
    var row = function (k, v) { return el('tr', {}, [el('th', { scope: 'row', text: k }), el('td', { class: 'num', text: v })]); };
    return el('div', {}, [head('Monthly report', [el('button', { class: 'btn', type: 'button', text: ui.month === 'last' ? 'This month' : 'Last month', onclick: function () { ui.month = ui.month === 'last' ? 'this' : 'last'; render(); } }), el('button', { class: 'btn', type: 'button', text: 'Print', onclick: function () { window.print(); } })]),
      el('div', { class: 'card report' }, [el('p', { class: 'kicker', text: S.settings.practice }), el('h2', { text: m.label }), figures(m),
        el('table', { class: 'kv' }, [el('tbody', {}, [row('Google reviews at the end', m.reviews === null ? 'not read yet' : String(m.reviews) + (m.rating ? ', rated ' + m.rating : '')), row('Review requests sent', String(m.reviewRequests)), row('Visits', String(m.visits)), row('Recall texts sent', String(m.recallTexts)), row('Recalls booked by text', String(m.recallsBooked)), row('New patients', String(m.newPatients)), row('Replies to the office', String(m.notes)), row('Patients who replied STOP', String(m.optOuts))])]),
        el('p', { class: 'meta', text: 'New reviews are the change in your Google review count over the month. Google decides which reviews it shows, and some reviews come from patients who weren\'t asked, so this counts all of them.' })]),
      S.settings.google.keySet ? el('p', { class: 'meta', text: 'Your review count is read from Google once a day.' }) : el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/reviews', { count: count.value, rating: rating.value }); } }, [el('h2', { text: 'Today\'s Google review count' }), el('p', { class: 'meta', text: 'Write it in now and then (it\'s on your Google Business Profile), or add a Google Places API key under Settings to read it every day.' }), el('div', { class: 'inline' }, [field('Reviews', count), field('Rating', rating)]), el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Save' })])]),
    ]);
  }

  /* ------------------------------------------------------------ settings, logs */
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var f = { practice: inp('s-practice', s.practice), phone: inp('s-phone', s.phone, { type: 'tel' }), tz: inp('s-tz', s.tz), link: inp('s-link', s.reviewLink, { placeholder: 'https://g.page/r/...' }), revOn: el('input', { type: 'checkbox', id: 's-rev-on', checked: s.review.on }), delay: inp('s-delay', s.review.delayHours, { type: 'number', class: 'w90' }), every: inp('s-every', s.review.everyMonths, { type: 'number', class: 'w90' }),
      recOn: el('input', { type: 'checkbox', id: 's-rec-on', checked: s.recall.on }), months: inp('s-months', s.recall.months, { type: 'number', class: 'w90' }), follow: inp('s-follow', s.recall.followupDays, { type: 'number', class: 'w90' }), max: inp('s-max', s.recall.maxTexts, { type: 'number', class: 'w90' }), rname: inp('s-rname', s.recall.name), qFrom: inp('s-qfrom', s.quiet.from, { type: 'time' }), qTo: inp('s-qto', s.quiet.to, { type: 'time' }),
      mName: inp('s-mname', s.manager.name), mEmail: inp('s-memail', s.manager.email, { type: 'email' }), place: inp('s-place', s.google.placeId), gKey: el('input', { id: 's-gkey', type: 'password', autocomplete: 'off', placeholder: s.google.keySet ? 'Saved. Paste a new one to change it.' : '' }),
      tSid: inp('s-t-sid', s.twilio.sid), tToken: el('input', { id: 's-t-token', type: 'password', autocomplete: 'off', placeholder: s.twilio.tokenSet ? 'Saved. Paste a new one to change it.' : '' }), tFrom: inp('s-t-from', s.twilio.from),
      mHost: inp('s-m-host', s.mail.host), mPort: inp('s-m-port', s.mail.port, { type: 'number', class: 'w90' }), mUser: inp('s-m-user', s.mail.user), mPass: el('input', { id: 's-m-pass', type: 'password', autocomplete: 'off', placeholder: s.mail.passSet ? 'Saved. Type a new one to change it.' : '' }), mFrom: inp('s-m-from', s.mail.from) };
    var save = function (e) { e.preventDefault(); act('POST', '/api/settings', { practice: f.practice.value, phone: f.phone.value, tz: f.tz.value, reviewLink: f.link.value, review: { on: f.revOn.checked, delayHours: f.delay.value, everyMonths: f.every.value }, recall: { on: f.recOn.checked, months: f.months.value, followupDays: f.follow.value, maxTexts: f.max.value, name: f.rname.value }, quiet: { from: f.qFrom.value, to: f.qTo.value }, manager: { name: f.mName.value, email: f.mEmail.value }, google: DEMO ? undefined : { placeId: f.place.value, key: f.gKey.value }, twilio: DEMO ? undefined : { sid: f.tSid.value, token: f.tToken.value, from: f.tFrom.value }, mail: DEMO ? undefined : { host: f.mHost.value, port: f.mPort.value, user: f.mUser.value, pass: f.mPass.value, from: f.mFrom.value } }); };
    var base = S.publicUrl || 'https://your-homecoming';
    return el('form', { onsubmit: save }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your practice' }), el('div', { class: 'two-col' }, [field('Practice name', f.practice), field('Phone', f.phone, 'In recall texts, for patients who\'d rather call')]), field('Time zone', f.tz), el('div', { class: 'two-col' }, [field('Office manager', f.mName, 'Replies go to them'), field('Their email', f.mEmail)])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Review requests' }), check('Ask for a review after each visit', f.revOn), field('Your Google review link', f.link, 'On your Google Business Profile, under "Ask for reviews"'), el('div', { class: 'inline' }, [field('Hours after the visit', f.delay), field('At most once every (months)', f.every)]), el('p', { class: 'meta', text: 'Every patient gets the same text, with the review link and a way to reply privately. Google doesn\'t allow asking only happy patients, or offering anything for a review.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Recall' }), check('Text patients when they\'re due back', f.recOn), el('div', { class: 'inline' }, [field('Months between visits', f.months), field('Text again after (days)', f.follow), field('Texts at most', f.max)]), field('What to call the visit', f.rname, 'In the text: "you\'re due for your check-up"'), el('div', { class: 'inline' }, [field('Texts only from', f.qFrom), field('Until', f.qTo)])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Google review count (optional)' }), el('div', { class: 'two-col' }, [field('Place ID', f.place, 'From Google\'s Place ID finder'), field('Google Places API key', f.gKey)]), el('p', { class: 'meta', text: 'Reads your rating and review count once a day for the report. Without it, write the count in on the Monthly report page now and then.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Texts (Twilio)' }), DEMO ? el('p', { class: 'note', text: 'In the demo, nothing is sent.' }) : null, el('div', { class: 'two-col' }, [field('Account SID', f.tSid), field('Auth token', f.tToken)]), field('From number', f.tFrom, 'Or a messaging service SID'), el('p', { class: 'meta', text: 'Set your number\'s "A message comes in" webhook to ' + base + '/twilio/sms, so replies and STOPs reach Homecoming. Register the number for business texting (A2P 10DLC) first.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Email, for replies (optional)' }), el('div', { class: 'two-col' }, [field('SMTP server', f.mHost), field('Port', f.mPort, '465 or 587')]), el('div', { class: 'two-col' }, [field('User name', f.mUser), field('Password', f.mPass)]), field('From', f.mFrom)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your practice software' }), el('p', { class: 'meta', text: 'Send finished visits to ' + base + '/api/v1/visits with this key, from your practice software, Zapier or a script. Or import a CSV of the day\'s visits on a patient\'s page.' }), el('div', { class: 'linkbox' }, [el('code', { text: DEMO ? 'hc_demo-key-not-real' : s.apiKey }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(s.apiKey); } }), el('button', { class: 'btn small', type: 'button', text: 'Make a new key', onclick: function () { if (confirm('Make a new key? The old one stops working.')) act('POST', '/api/settings', { newApiKey: true }); } })])]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Homecoming': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
