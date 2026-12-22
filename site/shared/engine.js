// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing your Twilio token, mail password and Google key with
// WebCrypto, so the same code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (mail and Twilio passwords) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`homecoming-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Homecoming doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Homecoming couldn\'t open a saved token. Was HOMECOMING_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON (or text) over HTTP for Twilio and your calendar: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Your practice settings, patients, visits, openings, texts and review counts, kept in one JSON
// file (or in memory, for the demo). Your Twilio token, mail password and Google key are kept
// encrypted.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
  practice: 'Your practice', phone: '', tz: 'America/New_York',
  reviewLink: '',
  review: { on: true, delayHours: 3, everyMonths: 12 },
  recall: { on: true, months: 6, followupDays: 7, maxTexts: 2, name: 'check-up' },
  quiet: { from: '09:00', to: '20:00' },
  manager: { name: '', email: '' },
  google: { placeId: '', key: null },
  twilio: { sid: '', token: null, from: '' },
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
  apiKey: '',
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), patients: [], visits: [], openings: [], texts: [], reviews: [], logs: [], ...(saved ?? {}) };
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  patient(id) { return this.find('patients', id, 'patient'); }
  opening(id) { return this.find('openings', id, 'opening'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in homecoming.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'homecoming.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, defaultSettings, Store, fileStore };
})();
mods["when"] = (function () {
// Dates and times in a time zone: yours, or the person you're calling.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["contacts"] = (function () {
// Cleaning contact details, and reading a CSV of clients.

const cleanEmail = (s) => {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return '';
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : null;
};

/** Phone numbers as +15551234567. A number without a country code gets the default one. */
function cleanPhone(s, country = '1') {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (country === '1' && digits.length === 10) return `+1${digits}`;
  if (country === '1' && digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${country}${digits.replace(/^0/, '')}` : null;
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Pulls the usual columns out of a CSV row, whatever the export called them. */
function fromRow(r) {
  const pick = (...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
  const name = pick('name', 'full_name', 'contact', 'contact_name') || [pick('first_name', 'firstname', 'first'), pick('last_name', 'lastname', 'last')].filter(Boolean).join(' ');
  return { name, email: pick('email', 'email_address', 'e_mail'), phone: pick('phone', 'phone_number', 'mobile', 'cell'), company: pick('company', 'business', 'organization', 'organisation'), notes: pick('notes', 'note', 'message') };
}

return { cleanEmail, cleanPhone, firstName, parseCsv, fromRow };
})();
mods["core"] = (function () {
// Homecoming: after each visit, one text asking for a Google review (the same text to every
// patient); when a patient is due back, a text offering two open times they can book by replying
// 1 or 2; any reply that isn't a booking goes to your office manager; and a monthly report.
// Also the dashboard's routes, shared by the server and the demo.
// Texts go only to patients marked as agreeing to texts, and say nothing about treatment.
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { local, at, validZone, addDays } = mods["when"];
const { cleanEmail, cleanPhone, firstName, parseCsv } = mods["contacts"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 864e5;
/** "+12125550142" as "(212) 555-0142". */
function nicePhone(p) { const d = String(p ?? '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}` : p ?? ''; }
const initials = (name) => String(name ?? '').trim().split(/\s+/).map((w) => w[0]?.toUpperCase() ?? '').slice(0, 2).join('');
const yes = (v) => /^(y|yes|true|1|x|opted ?in|agreed)$/i.test(String(v ?? '').trim());
/** A date from a CSV in the usual shapes: 2026-03-14, 3/14/2026, 14.03.2026 (day first only with dots). */
function toDate(v) {
  const s = String(v ?? '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const addMonths = (date, n) => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`; };
const RECALL = { none: 'Not due', due: 'Due', offered: 'Texted', booked: 'Booked by text', call: 'Needs a call', away: 'No texts' };

class Homecoming {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, fetch: f = null, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, fetch: f, demo });
  }
  static async create(opts) {
    const h = new Homecoming(opts);
    h.box = await sealer(opts.secret);
    if (!h.settings.apiKey) { h.settings.apiKey = `hc_${newSecret(24)}`; h.store.save(); }
    return h;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  get tz() { return this.settings.tz; }
  today() { return local(this.now(), this.tz).date; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async open(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  async seal(v) { return this.box.seal({ v }); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('practice' in b) s.practice = clean(b.practice, 80) || 'Your practice';
    if ('phone' in b) { const p = cleanPhone(b.phone); if (p === null) throw new InputError('That phone number doesn\'t look right.'); s.phone = p; }
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/New_York.`); s.tz = b.tz; }
    if ('reviewLink' in b) { const l = clean(b.reviewLink, 300); if (l && !/^https:\/\/\S+$/.test(l)) throw new InputError('Paste your review link, starting with https://. Google Business Profile gives you one under "Ask for reviews".'); s.reviewLink = l; }
    if (b.review) {
      const r = { ...s.review, ...b.review };
      const d = Number(r.delayHours), e = Number(r.everyMonths);
      if (!(d >= 0 && d <= 48)) throw new InputError('Send the review request from 0 to 48 hours after the visit.');
      if (!(Number.isInteger(e) && e >= 1 && e <= 36)) throw new InputError('Ask each patient at most once every 1 to 36 months.');
      s.review = { on: Boolean(r.on), delayHours: d, everyMonths: e };
    }
    if (b.recall) {
      const r = { ...s.recall, ...b.recall };
      for (const [k, lo, hi] of [['months', 1, 24], ['followupDays', 2, 30], ['maxTexts', 1, 3]]) { const n = Number(r[k]); if (!(Number.isInteger(n) && n >= lo && n <= hi)) throw new InputError(`Choose a whole number from ${lo} to ${hi}.`); r[k] = n; }
      s.recall = { on: Boolean(r.on), months: r.months, followupDays: r.followupDays, maxTexts: r.maxTexts, name: clean(r.name, 40) || 'check-up' };
    }
    if (b.quiet) { const q = { ...s.quiet, ...b.quiet }; if (!TIME.test(q.from) || !TIME.test(q.to) || q.from >= q.to) throw new InputError('Choose when texts may go out, with the start before the end.'); s.quiet = { from: q.from, to: q.to }; }
    if (b.manager) { const e = cleanEmail(b.manager.email ?? s.manager.email); if (e === null) throw new InputError('That email address doesn\'t look right.'); s.manager = { name: clean(b.manager.name ?? s.manager.name, 80), email: e }; }
    if (b.google) {
      const id = clean(b.google.placeId ?? s.google.placeId, 200);
      if (id && !/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new InputError('Paste your Google Place ID. It looks like ChIJ followed by letters and numbers.');
      s.google.placeId = id;
      if (b.google.key) s.google.key = await this.seal(String(b.google.key).trim());
    }
    if (b.twilio) {
      const t = b.twilio;
      const sid = clean(t.sid ?? s.twilio.sid, 64);
      if (sid && !/^AC[0-9a-f]{32}$/i.test(sid)) throw new InputError('Your Twilio account SID starts with AC and has 34 characters.');
      const from = clean(t.from ?? s.twilio.from, 40);
      if (from && !/^(\+\d{8,15}|MG[0-9a-f]{32})$/i.test(from)) throw new InputError('Write the from number like +12125550100, or paste a messaging service SID.');
      s.twilio = { ...s.twilio, sid, from };
      if (t.token) s.twilio.token = await this.seal(String(t.token).trim());
    }
    if (b.mail) {
      const m = b.mail;
      const from = clean(m.from ?? s.mail.from, 200);
      if (from && !/^[^<>]*<?[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}>?$/i.test(from)) throw new InputError('Write the from address like "Brightside Dental <hello@brightside.example>".');
      const port = Number(m.port ?? s.mail.port);
      if (![25, 465, 587, 2525].includes(port)) throw new InputError('Use port 465 or 587 (or 25 or 2525 if your provider says so).');
      s.mail = { ...s.mail, host: clean(m.host ?? s.mail.host, 200), port, user: clean(m.user ?? s.mail.user, 200), from };
      if (m.pass) s.mail.pass = await this.seal(String(m.pass));
    }
    if (b.newApiKey) s.apiKey = `hc_${newSecret(24)}`;
    this.store.save();
  }
  textReady() { const t = this.settings.twilio; return this.demo || Boolean(t.sid && t.token && t.from); }
  mailReady() { const m = this.settings.mail; return this.demo || Boolean(m.host && m.from && m.user && m.pass); }
  quietNow(ms = this.now()) { const q = this.settings.quiet, t = local(ms, this.tz).time; return t < q.from || t >= q.to; }

  /* ------------------------------------------------------------ patients */
  savePatient(id, b) {
    const p = id ? this.store.patient(id) : { id: newId('pt_'), texts: false, firstVisit: '', lastVisit: '', recallDue: '', lastReviewAsk: null, recall: { status: 'none', sends: 0, sentAt: null, offered: [], opening: null }, archived: false, createdAt: this.store.iso() };
    if ('name' in b || !id) { p.name = clean(b.name, 80); if (!p.name) throw new InputError('Write the patient\'s name.'); }
    if ('mobile' in b) { const m = cleanPhone(b.mobile); if (m === null) throw new InputError('That mobile number doesn\'t look right.'); p.mobile = m; }
    if ('email' in b) { const e = cleanEmail(b.email); if (e === null) throw new InputError('That email address doesn\'t look right.'); p.email = e; }
    if ('texts' in b) p.texts = Boolean(b.texts) && Boolean(p.mobile);
    for (const k of ['firstVisit', 'lastVisit', 'recallDue']) if (k in b) { const d = b[k] ? toDate(b[k]) : ''; if (b[k] && !d) throw new InputError('Write dates like 2026-03-14.'); p[k] = d; }
    if ('archived' in b) p.archived = Boolean(b.archived);
    if (!p.mobile && !p.email) p.mobile = p.mobile ?? '';
    if (!id) { if (this.data.patients.some((x) => x.mobile && x.mobile === p.mobile && !x.archived)) throw new InputError('A patient with that mobile number is already here.', 409); this.data.patients.push(p); }
    if (p.recall.status === 'none' && p.recallDue) p.recall.status = 'due';
    this.store.save();
    return p;
  }
  /** A CSV of patients from your practice software. Only "yes" in a texts column means they agreed to texts. */
  importPatients(csv) {
    const rows = parseCsv(csv);
    const r = { added: 0, updated: 0, skipped: 0 };
    for (const row of rows) {
      const pick = (...keys) => { for (const k of keys) if (row[k]) return row[k]; return ''; };
      const name = pick('name', 'patient', 'patient_name', 'full_name') || [pick('first_name', 'first'), pick('last_name', 'last')].filter(Boolean).join(' ');
      const mobile = cleanPhone(pick('mobile', 'cell', 'mobile_phone', 'cell_phone', 'phone'));
      if (!name || mobile === null) { r.skipped++; continue; }
      const fields = { name, mobile: mobile || '', email: cleanEmail(pick('email', 'email_address')) ?? '', lastVisit: toDate(pick('last_visit', 'last_appointment', 'last_seen')), recallDue: toDate(pick('recall_due', 'recall', 'recall_date', 'next_recall', 'due')), firstVisit: toDate(pick('first_visit', 'patient_since', 'first_seen')) || toDate(pick('last_visit', 'last_appointment', 'last_seen')), texts: yes(pick('texts', 'sms', 'text_ok', 'sms_consent', 'consent')) };
      const existing = mobile ? this.data.patients.find((x) => x.mobile === mobile) : null;
      try {
        if (existing) { this.savePatient(existing.id, fields); r.updated++; } else { this.savePatient(null, fields); r.added++; }
      } catch { r.skipped++; }
    }
    this.log('ok', `Imported patients: ${r.added} added, ${r.updated} updated, ${r.skipped} skipped.`);
    return r;
  }
  /** A visit that happened. Sets the last visit and the next recall, and closes any open recall. */
  addVisit(b, { source = 'You' } = {}) {
    let p = b.patient ? this.store.patient(b.patient) : null;
    if (!p) {
      const mobile = cleanPhone(b.mobile);
      if (mobile === null) throw new InputError('That mobile number doesn\'t look right.');
      p = (mobile && this.data.patients.find((x) => x.mobile === mobile)) || this.data.patients.find((x) => x.name.toLowerCase() === clean(b.name).toLowerCase() && !x.archived) || this.savePatient(null, { name: b.name, mobile: mobile || '', texts: yes(b.texts) });
      if (yes(b.texts) && p.mobile && !p.texts && !p.optedOut) p.texts = true;
    }
    const ms = typeof b.at === 'number' ? b.at : b.date && b.time ? at(toDate(b.date) || b.date, b.time, this.tz) : NaN;
    if (!Number.isFinite(ms)) throw new InputError('Give the visit a date and time.');
    if (ms > this.now() + 3600e3) throw new InputError('Add visits once they\'ve happened. A review request goes out a few hours after.');
    const v = { id: newId('vs_'), patient: p.id, at: ms, provider: clean(b.provider, 60), reviewAsked: null, source, createdAt: this.store.iso() };
    this.data.visits.push(v);
    const date = local(ms, this.tz).date;
    if (!p.firstVisit || date < p.firstVisit) p.firstVisit = date;
    if (!p.lastVisit || date > p.lastVisit) p.lastVisit = date;
    const due = b.recallDue ? toDate(b.recallDue) : addMonths(date, this.settings.recall.months);
    if (!p.recallDue || p.recallDue <= addDays(date, 30) || b.recallDue) { p.recallDue = due; p.recall = { status: 'due', sends: 0, sentAt: null, offered: [], opening: null }; }
    this.store.save();
    return v;
  }
  importVisits(csv) {
    const rows = parseCsv(csv);
    const r = { added: 0, skipped: 0 };
    for (const row of rows) {
      const pick = (...keys) => { for (const k of keys) if (row[k]) return row[k]; return ''; };
      try {
        this.addVisit({ name: pick('name', 'patient', 'patient_name') || [pick('first_name'), pick('last_name')].filter(Boolean).join(' '), mobile: pick('mobile', 'cell', 'phone'), date: toDate(pick('date', 'visit_date', 'appointment_date')), time: (pick('time', 'start', 'start_time') || '12:00').slice(0, 5).padStart(5, '0'), provider: pick('provider', 'doctor', 'hygienist'), recallDue: pick('recall_due', 'next_recall'), texts: pick('texts', 'sms', 'sms_consent') }, { source: 'Import' });
        r.added++;
      } catch { r.skipped++; }
    }
    this.log('ok', `Imported visits: ${r.added} added, ${r.skipped} skipped.`);
    return r;
  }

  /* ------------------------------------------------------------ openings */
  addOpenings({ date, times, provider, minutes = 60 }) {
    const d = toDate(date);
    if (!d) throw new InputError('Choose a day.');
    const list = String(Array.isArray(times) ? times.join(',') : times ?? '').split(/[\s,]+/).filter(Boolean).map((t) => t.padStart(5, '0'));
    if (!list.length || list.some((t) => !TIME.test(t))) throw new InputError('Write times like 09:30, 14:00.');
    const added = [];
    for (const t of list) {
      const ms = at(d, t, this.tz);
      if (ms < this.now()) continue;
      if (this.data.openings.some((o) => o.at === ms && o.provider === clean(provider, 60) && !o.removed)) continue;
      const o = { id: newId('op_'), at: ms, date: d, time: t, provider: clean(provider, 60), minutes: Number(minutes) || 60, taken: null, removed: false };
      this.data.openings.push(o); added.push(o);
    }
    this.store.save();
    return added;
  }
  freeOpenings() { return this.data.openings.filter((o) => !o.taken && !o.removed && o.at > this.now() + 12 * 3600e3).sort((a, b) => a.at - b.at); }
  openingLabel(o, long = false) {
    const d = new Date(o.at);
    const day = d.toLocaleDateString('en-US', long ? { weekday: 'long', month: 'long', day: 'numeric', timeZone: this.tz } : { weekday: 'short', timeZone: this.tz });
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: this.tz }).replace(':00 ', ' ');
    return `${day} ${long ? 'at ' : ''}${time}`.replace(/,/g, '');
  }

  /* ------------------------------------------------------------ texts */
  async text(p, kind, body) {
    const t = { id: newId('tx_'), patient: p.id, dir: 'out', kind, body, at: this.store.iso(), status: 'sent', error: null };
    try {
      if (!this.demo) { const s = this.settings.twilio; await this.sender.text({ sid: s.sid, token: await this.open(s.token), from: s.from }, { to: p.mobile, body }); }
    } catch (e) { t.status = 'failed'; t.error = e.message; this.log('warn', `Couldn't text ${initials(p.name)}: ${e.message}`); }
    this.data.texts.unshift(t);
    if (this.data.texts.length > 20000) this.data.texts.length = 20000;
    this.store.save();
    return t.status === 'sent';
  }
  canText(p) { return p.texts && p.mobile && !p.archived && !p.optedOut; }
  reviewText(p) { const s = this.settings; return `Hi ${firstName(p.name)}, thanks for coming in to ${s.practice} today. If you have a minute, we'd love a Google review: ${s.reviewLink} If anything could have gone better, just reply to this text and it goes straight to ${s.manager.name ? `${firstName(s.manager.name)}, our office manager` : 'our office manager'}.`; }
  recallText(p, offered) {
    const s = this.settings, call = s.phone ? `, or call us on ${nicePhone(s.phone)}` : '';
    const first = firstName(p.name);
    if (!offered.length) return `Hi ${first}, you're due for your ${s.recall.name} at ${s.practice}. Reply to this text${call} and we'll find a time.`;
    return `Hi ${first}, you're due for your ${s.recall.name} at ${s.practice}. Reply ${offered.map((o, i) => `${i + 1} for ${this.openingLabel(o)}`).join(' or ')}${call}. Reply STOP to opt out.`;
  }
  /** Every minute: review requests after visits, recall texts on due dates and follow-ups, and the Google review count each day. */
  async tick() {
    const s = this.settings, now = this.now(), today = this.today();
    const r = { reviews: 0, recalls: 0 };
    if (this.quietNow()) return r;
    if (s.review.on && s.reviewLink && this.textReady()) {
      for (const v of this.data.visits.filter((x) => !x.reviewAsked && x.at + s.review.delayHours * 3600e3 <= now && x.at > now - 3 * DAY)) {
        const p = this.data.patients.find((x) => x.id === v.patient);
        v.reviewAsked = 'skipped';
        if (!p || !this.canText(p)) continue;
        if (p.lastReviewAsk && Date.parse(p.lastReviewAsk) > now - s.review.everyMonths * 30.4 * DAY) continue;
        if (await this.text(p, 'review', this.reviewText(p))) { v.reviewAsked = this.store.iso(); p.lastReviewAsk = this.store.iso(); r.reviews++; }
      }
    }
    if (s.recall.on && this.textReady()) {
      for (const p of this.data.patients.filter((x) => x.recallDue && x.recallDue <= today && ['due', 'offered'].includes(x.recall.status) && !x.archived)) {
        if (!this.canText(p)) { p.recall.status = p.recall.status === 'due' ? 'away' : p.recall.status; continue; }
        if (p.recall.status === 'offered' && Date.parse(p.recall.sentAt) > now - s.recall.followupDays * DAY) continue;
        if (p.recall.sends >= s.recall.maxTexts) { p.recall.status = 'call'; continue; }
        const offered = this.freeOpenings().filter((o) => !this.data.patients.some((x) => x !== p && x.recall.status === 'offered' && x.recall.offered.includes(o.id))).slice(0, 2);
        if (await this.text(p, p.recall.sends ? 'recall-again' : 'recall', this.recallText(p, offered))) {
          p.recall = { status: 'offered', sends: p.recall.sends + 1, sentAt: this.store.iso(), offered: offered.map((o) => o.id), opening: null };
          r.recalls++;
        }
      }
    }
    if (s.google.placeId && s.google.key && this.fetch && !this.demo && today > (this.data.reviews.at(-1)?.date ?? '')) await this.fetchReviews().catch((e) => this.log('warn', `Couldn't read your Google review count: ${e.message}`));
    this.store.save();
    return r;
  }
  /** Reads your rating and review count from the Google Places API (New). */
  async fetchReviews() {
    const s = this.settings;
    const res = await this.fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(s.google.placeId)}`, { headers: { 'X-Goog-Api-Key': await this.open(s.google.key), 'X-Goog-FieldMask': 'rating,userRatingCount' }, signal: AbortSignal.timeout(15000) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d?.error?.message ?? `Google answered ${res.status}`);
    this.recordReviews({ count: d.userRatingCount, rating: d.rating, source: 'Google' });
  }
  recordReviews({ count, rating, source = 'You' }) {
    const c = Number(count), r = Number(rating);
    if (!(Number.isInteger(c) && c >= 0)) throw new InputError('Write the number of Google reviews.');
    if (rating !== '' && rating != null && !(r >= 1 && r <= 5)) throw new InputError('Write the rating from 1 to 5.');
    const date = this.today();
    this.data.reviews = this.data.reviews.filter((x) => x.date !== date);
    this.data.reviews.push({ date, count: c, rating: rating === '' || rating == null ? null : Math.round(r * 10) / 10, source });
    this.data.reviews.sort((a, b) => a.date.localeCompare(b.date));
    this.store.save();
  }
  /** A text from a patient: STOP or START, 1 or 2 to book a recall time, or anything else for the office manager. */
  async incomingText(from, body) {
    const mobile = cleanPhone(from);
    const p = this.data.patients.find((x) => x.mobile && x.mobile === mobile);
    const text = clean(body, 1000);
    if (!p) { this.log('ok', `A text came in from a number that isn't a patient here (${nicePhone(mobile)}). It's in Messages.`); this.data.texts.unshift({ id: newId('tx_'), patient: null, from: mobile, dir: 'in', kind: 'note', body: text, at: this.store.iso(), status: 'new' }); this.store.save(); return { kind: 'note' }; }
    const word = text.toUpperCase();
    const inbound = (kind, status = 'new') => { this.data.texts.unshift({ id: newId('tx_'), patient: p.id, dir: 'in', kind, body: text, at: this.store.iso(), status }); this.store.save(); };
    if (/^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT|OPTOUT|REVOKE)$/.test(word)) { p.texts = false; p.optedOut = true; inbound('stop', 'done'); this.log('ok', `${initials(p.name)} replied ${word}, so Homecoming won't text them.`); return { kind: 'stop' }; }
    if (/^(START|UNSTOP)$/.test(word)) { p.texts = true; p.optedOut = false; inbound('start', 'done'); return { kind: 'start' }; }
    const choice = /^\s*([12])\b/.exec(text);
    if (choice && p.recall.status === 'offered' && p.recall.offered.length >= Number(choice[1])) {
      const o = this.data.openings.find((x) => x.id === p.recall.offered[Number(choice[1]) - 1]);
      inbound('booking', 'done');
      if (o && !o.taken && !o.removed && o.at > this.now()) {
        o.taken = p.id;
        p.recall = { ...p.recall, status: 'booked', opening: o.id, bookedAt: this.store.iso(), entered: false };
        await this.text(p, 'booked', `You're booked for ${this.openingLabel(o, true)}${o.provider ? ` with ${o.provider}` : ''} at ${this.settings.practice}. See you then.${this.settings.phone ? ` To change it, call ${nicePhone(this.settings.phone)}.` : ''}`);
        this.log('ok', `${initials(p.name)} booked their ${this.settings.recall.name} by text: ${this.openingLabel(o, true)}. Add it to your schedule.`);
        return { kind: 'booked', opening: o.id };
      }
      await this.text(p, 'taken', `Sorry ${firstName(p.name)}, that time has just been taken. We'll call you to find another.`);
      p.recall.status = 'call';
      this.store.save();
      return { kind: 'taken' };
    }
    inbound('note');
    if (this.settings.manager.email && this.mailReady()) {
      try {
        if (!this.demo) { const m = this.settings.mail; await this.sender.email({ host: m.host, port: m.port, user: m.user, pass: await this.open(m.pass) }, { from: m.from, to: this.settings.manager.email, subject: `A text from ${p.name}`, text: `${p.name} (${nicePhone(p.mobile)}) texted ${this.settings.practice}:\n\n${text}\n\nReply to them by phone or text. This message is in Homecoming under Messages.`, id: newId('m_') }); }
      } catch (e) { this.log('warn', `Couldn't email the office manager about a text: ${e.message}`); }
    }
    return { kind: 'note' };
  }

  /* ------------------------------------------------------------ views */
  month(ym) {
    const [y, m] = ym.split('-').map(Number);
    const start = `${ym}-01`, end = addMonths(start, 1);
    const inMonth = (iso) => { const d = local(Date.parse(iso), this.tz).date; return d >= start && d < end; };
    const out = this.data.texts.filter((t) => t.dir === 'out' && t.status === 'sent' && inMonth(t.at));
    const snaps = this.data.reviews;
    const before = [...snaps].reverse().find((x) => x.date <= start), last = [...snaps].reverse().find((x) => x.date <= end && x.date > start);
    return {
      month: ym, label: new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      reviewRequests: out.filter((t) => t.kind === 'review').length,
      newReviews: before && last ? last.count - before.count : null, reviews: last?.count ?? null, rating: last?.rating ?? null,
      recallTexts: out.filter((t) => t.kind === 'recall' || t.kind === 'recall-again').length,
      recallsBooked: this.data.patients.filter((p) => p.recall.bookedAt && inMonth(p.recall.bookedAt)).length,
      newPatients: this.data.patients.filter((p) => p.firstVisit >= start && p.firstVisit < end).length,
      visits: this.data.visits.filter((v) => inMonth(new Date(v.at).toISOString())).length,
      notes: this.data.texts.filter((t) => t.dir === 'in' && t.kind === 'note' && inMonth(t.at)).length,
      optOuts: this.data.texts.filter((t) => t.kind === 'stop' && inMonth(t.at)).length,
    };
  }
  patientView(p) {
    const o = p.recall.opening ? this.data.openings.find((x) => x.id === p.recall.opening) : null;
    const today = this.today();
    const status = p.recall.status === 'due' && p.recallDue > today ? 'none' : p.recall.status;
    const late = p.recallDue && p.recallDue < today ? Math.floor((Date.parse(today) - Date.parse(p.recallDue)) / (30.4 * DAY)) : 0;
    return { id: p.id, name: p.name, initials: initials(p.name), mobile: p.mobile, mobileNice: nicePhone(p.mobile), email: p.email, texts: p.texts, optedOut: Boolean(p.optedOut), firstVisit: p.firstVisit, lastVisit: p.lastVisit, recallDue: p.recallDue, monthsLate: late, recall: status, recallLabel: RECALL[status], sends: p.recall.sends, booked: o ? { label: this.openingLabel(o, true), provider: o.provider, entered: Boolean(p.recall.entered) } : null, archived: p.archived };
  }
  state() {
    const today = this.today(), ym = today.slice(0, 7);
    const prev = addMonths(`${ym}-01`, -1).slice(0, 7);
    const pts = this.data.patients.filter((p) => !p.archived).map((p) => this.patientView(p));
    const s = this.settings;
    return {
      demo: this.demo, now: this.now(), today, publicUrl: this.publicUrl, recallStatuses: RECALL, textReady: this.textReady(),
      settings: { ...s, twilio: { sid: s.twilio.sid, from: s.twilio.from, tokenSet: Boolean(s.twilio.token) }, mail: { host: s.mail.host, port: s.mail.port, user: s.mail.user, from: s.mail.from, passSet: Boolean(s.mail.pass) }, google: { placeId: s.google.placeId, keySet: Boolean(s.google.key) } },
      thisMonth: this.month(ym), lastMonth: this.month(prev),
      toSchedule: pts.filter((p) => p.recall === 'booked' && !p.booked?.entered),
      needCall: pts.filter((p) => p.recall === 'call'),
      overdue: pts.filter((p) => p.recallDue && p.recallDue < today && ['due', 'offered', 'call', 'away'].includes(p.recall)).sort((a, b) => a.recallDue.localeCompare(b.recallDue)),
      patients: pts.sort((a, b) => a.name.localeCompare(b.name)),
      openings: this.data.openings.filter((o) => !o.removed && o.at > this.now() - DAY).sort((a, b) => a.at - b.at).map((o) => ({ ...o, label: this.openingLabel(o, true), takenBy: o.taken ? initials(this.data.patients.find((p) => p.id === o.taken)?.name) : null })),
      inbox: this.data.texts.filter((t) => t.dir === 'in' && t.kind === 'note').slice(0, 100).map((t) => ({ ...t, name: this.data.patients.find((p) => p.id === t.patient)?.name ?? nicePhone(t.from) })),
      texts: this.data.texts.slice(0, 200).map((t) => ({ ...t, name: this.data.patients.find((p) => p.id === t.patient)?.name ?? nicePhone(t.from) })),
      reviews: this.data.reviews.slice(-60),
      visits: this.data.visits.slice(-40).reverse().map((v) => ({ ...v, name: this.data.patients.find((p) => p.id === v.patient)?.name ?? '' })),
      logs: this.data.logs.slice(0, 200),
    };
  }
}

/** The dashboard's routes. */
async function dashboard(h, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...h.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { await h.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/patients' && method === 'POST') { const p = h.savePatient(null, body); return st({ patient: p.id, message: 'Added.' }); }
    if (path === '/api/patients/import' && method === 'POST') { const r = h.importPatients(body.csv); return st({ message: `${r.added} added, ${r.updated} updated${r.skipped ? `, ${r.skipped} skipped (no name, or a phone number that didn't look right)` : ''}.` }); }
    if ((m = path.match(/^\/api\/patients\/(pt_[a-z0-9]+)$/)) && method === 'POST') { h.savePatient(m[1], body); return st({ message: 'Saved.' }); }
    if ((m = path.match(/^\/api\/patients\/(pt_[a-z0-9]+)\/(entered|called)$/)) && method === 'POST') {
      const p = h.store.patient(m[1]);
      if (m[2] === 'entered') p.recall.entered = true; else { p.recall.status = 'none'; p.recall.called = h.store.iso(); }
      h.store.save();
      return st({ message: m[2] === 'entered' ? 'Marked as on your schedule.' : 'Marked as called.' });
    }
    if (path === '/api/visits' && method === 'POST') { h.addVisit(body); return st({ message: 'Visit added. The review request goes out later.' }); }
    if (path === '/api/visits/import' && method === 'POST') { const r = h.importVisits(body.csv); return st({ message: `${r.added} visits added${r.skipped ? `, ${r.skipped} skipped` : ''}.` }); }
    if (path === '/api/openings' && method === 'POST') { const a = h.addOpenings(body); return st({ message: `${a.length} ${a.length === 1 ? 'opening' : 'openings'} added.` }); }
    if ((m = path.match(/^\/api\/openings\/(op_[a-z0-9]+)\/remove$/)) && method === 'POST') { const o = h.store.opening(m[1]); if (o.taken) throw new InputError('Someone has booked that time.', 409); o.removed = true; h.store.save(); return st({ message: 'Removed.' }); }
    if (path === '/api/reviews' && method === 'POST') { h.recordReviews(body); return st({ message: 'Saved.' }); }
    if ((m = path.match(/^\/api\/texts\/(tx_[a-z0-9]+)\/done$/)) && method === 'POST') { const t = h.data.texts.find((x) => x.id === m[1]); if (t) t.status = 'done'; h.store.save(); return st(); }
    if (path === '/api/tick' && method === 'POST') { const r = await h.tick(); return st({ message: `${r.reviews} review requests and ${r.recalls} recall texts sent.` }); }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { nicePhone, initials, toDate, RECALL, Homecoming, dashboard };
})();
mods["sim"] = (function () {
// The demo: a made-up dental practice with its patients, a few weeks of visits, review requests,
// recall texts and replies, run through the same code as the real thing. Used by the in-browser
// demo, the tests and the screenshots. Nothing is sent and nobody here is real.
const { at, addDays } = mods["when"];

const DEMO_NOW = Date.parse('2026-12-16T19:10:00Z'); // a Wednesday, 2:10 PM in New York
const TZ = 'America/New_York';
const FIRST = ['Maya', 'Jordan', 'Asha', 'Tom', 'Sofia', 'Sam', 'Priya', 'Ben', 'Lena', 'Omar', 'Grace', 'Luis', 'Hannah', 'Dev', 'Rosa', 'Kai', 'Nora', 'Eli', 'Zoe', 'Marcus', 'Ines', 'Theo', 'Ruth', 'Ivan', 'Leah', 'Noah', 'Ada', 'Felix', 'Mina', 'Owen'];
const LAST = ['Rivera', 'Lee', 'Kumar', 'Meyer', 'Nunes', 'Clarke', 'Shah', 'Okafor', 'Berg', 'Haddad', 'Kim', 'Ortiz', 'Walsh', 'Patel', 'Diaz', 'Ito', 'Byrne', 'Novak', 'Grant', 'Bell', 'Costa', 'Hughes', 'Adler', 'Petrov', 'Stein', 'Moreau', 'Quinn', 'Lund', 'Sato', 'Reid'];

async function demoSetup(h, clock) {
  const start = clock.t;
  const T = (date, time) => at(date, time, TZ);
  clock.t = Date.parse('2026-10-15T14:00:00Z');
  await h.saveSettings({ practice: 'Brightside Dental', phone: '+1 212 555 0186', tz: TZ, reviewLink: 'https://g.page/r/brightside-dental-demo/review', manager: { name: 'Carla Mendes', email: 'office@brightside.example' }, review: { on: true, delayHours: 3, everyMonths: 12 }, recall: { on: true, months: 6, followupDays: 7, maxTexts: 2, name: 'check-up' } });
  // Patients: some due back soon or late, with texts agreed by most.
  const pts = FIRST.map((f, i) => h.savePatient(null, { name: `${f} ${LAST[i]}`, mobile: `+1 212 555 ${String(1100 + i * 7).padStart(4, '0')}`, texts: i % 9 !== 4, firstVisit: `20${18 + (i % 7)}-0${1 + (i % 9)}-1${i % 9}`, lastVisit: '', recallDue: '' }));
  const byName = (n) => pts.find((p) => p.name.startsWith(n));
  // Review counts read in October, November and December.
  for (const [d, c, r] of [['2026-10-01', 22, 4.8], ['2026-11-01', 25, 4.8], ['2026-12-01', 31, 4.9]]) { clock.t = T(d, '12:00'); h.recordReviews({ count: c, rating: r, source: 'Google' }); }
  // Visits in November and December, each with its review request a few hours later.
  const visits = [];
  pts.forEach((p, i) => { if (i < 22) visits.push([p, addDays('2026-11-16', (i * 5) % 30), ['09:00', '10:30', '13:00', '14:30', '16:00'][i % 5], i % 2 ? 'Dr. Patel' : 'Sam (hygienist)']); });
  visits.push([byName('Maya'), '2026-12-16', '09:30', 'Sam (hygienist)'], [byName('Ruth'), '2026-12-16', '11:00', 'Dr. Patel']);
  visits.sort((a, b) => (a[1] + a[2]).localeCompare(b[1] + b[2]));
  for (const [p, d, t, prov] of visits) {
    clock.t = T(d, t) + 50 * 60e3;
    if (clock.t > DEMO_NOW) continue;
    h.addVisit({ patient: p.id, at: T(d, t), provider: prov });
    clock.t = T(d, t) + 3.2 * 3600e3;
    if (clock.t <= DEMO_NOW) await h.tick();
  }
  // New patients this month: two who first came in December.
  for (const n of ['Mina', 'Owen']) { const p = byName(n); p.firstVisit = '2026-12-07'; }
  // Patients whose recall came due: some long ago (they never came back), some this month.
  const due = [['Jordan', '2026-09-10'], ['Asha', '2026-07-02'], ['Tom', '2026-04-20'], ['Sofia', '2026-01-15'], ['Priya', '2026-12-01'], ['Ben', '2026-12-03'], ['Lena', '2026-12-08'], ['Omar', '2026-12-10'], ['Grace', '2026-12-15']];
  for (const [n, d] of due) { const p = byName(n); p.recallDue = d; p.lastVisit = addDays(d, -182); p.recall = { status: 'due', sends: 0, sentAt: null, offered: [], opening: null }; }
  // Open hygiene times for the next two weeks.
  clock.t = T('2026-11-30', '08:00');
  for (let i = 0; i < 18; i++) { const d = addDays('2026-12-01', i); const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); if (wd === 0 || wd === 6) continue; h.addOpenings({ date: d, times: i % 2 ? '09:30, 16:00' : '11:00, 14:30', provider: 'Sam (hygienist)', minutes: 60 }); }
  // Recall texts go out on the due dates, and patients reply, in the order it happened.
  const events = [
    ...['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-14', '2026-12-15'].map((d) => [T(d, '10:00'), () => h.tick()]),
    [T('2026-12-01', '10:40'), () => h.incomingText(byName('Priya').mobile, '1')],
    [T('2026-12-03', '12:15'), () => h.incomingText(byName('Ben').mobile, '2')],
    [T('2026-12-08', '18:05'), () => h.incomingText(byName('Lena').mobile, 'Can I come in the week after Christmas instead?')],
    [T('2026-12-10', '10:20'), () => h.incomingText(byName('Omar').mobile, '1')],
    [T('2026-12-15', '19:40'), () => h.incomingText(byName('Grace').mobile, '2')],
  ].sort((x, y) => x[0] - y[0]);
  for (const [t, fn] of events) { clock.t = t; await fn(); }
  // A private note after a visit, and a new review count today.
  clock.t = T('2026-12-16', '13:05'); await h.incomingText(byName('Maya').mobile, 'Thanks! The wait was a bit long today, but Sam was lovely as always.');
  clock.t = T('2026-12-16', '12:00'); h.recordReviews({ count: 48, rating: 4.9, source: 'Google' });
  for (const n of ['Priya', 'Ben', 'Omar']) byName(n).recall.entered = true;
  clock.t = start;
  h.log('ok', 'Demo set up: Brightside Dental.');
  return { pts, byName };
}

return { DEMO_NOW, demoSetup };
})();
window.HomecomingEngine = mods;
})();
