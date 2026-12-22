// Your practice settings, patients, visits, openings, texts and review counts, kept in one JSON
// file (or in memory, for the demo). Your Twilio token, mail password and Google key are kept
// encrypted.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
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

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
