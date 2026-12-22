import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer } from '../server.mjs';
import { NOW } from './helpers.js';

const TOKEN = 'twilio-auth-token';
const sign = (url, params) => crypto.createHmac('sha1', TOKEN).update(url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');

test('sign-in, visits from the API, a review request, a recall booked by reply, and STOP', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecoming-'));
  const sent = [];
  let clock = NOW;
  const sender = { email: async (s, m) => { sent.push({ channel: 'email', ...m }); }, text: async (s, m) => { sent.push({ channel: 'text', ...m }); } };
  const server = await createServer({ env: { HOMECOMING_PASSWORD: 'correct horse', HOMECOMING_PUBLIC_URL: 'https://smile.example' }, dataDir: dir, log: () => {}, now: () => clock, sender });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch(base + p, { method, headers: { 'X-Homecoming': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* xml */ }
    return { status: res.status, data };
  };
  const sms = (params) => call('POST', '/twilio/sms', new URLSearchParams(params).toString(), { 'X-Twilio-Signature': sign('https://smile.example/twilio/sms', params) });
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    const saved = await call('POST', '/api/settings', { practice: 'Fern Dental', phone: '212 555 0100', reviewLink: 'https://g.page/r/fern/review', twilio: { sid: 'AC' + 'a'.repeat(32), token: TOKEN, from: '+12125550199' }, manager: { name: 'Jo Fern', email: 'jo@fern.example' } });
    assert.equal(saved.status, 200);
    const key = saved.data.settings.apiKey;
    assert.match(key, /^hc_/);
    // Visits from the practice software, with the API key.
    const visit = { name: 'Ola Berg', mobile: '212 555 0177', at: new Date(NOW - 3600e3).toISOString(), provider: 'Dr. Fern', texts: 'yes' };
    assert.equal((await call('POST', '/api/v1/visits', visit, { Authorization: 'Bearer nope' })).status, 401);
    const ok = await call('POST', '/api/v1/visits', { visits: [visit, { name: 'Later', mobile: '212 555 0178', at: new Date(NOW + 864e5).toISOString() }] }, { Authorization: `Bearer ${key}` });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.results.map((r) => r.ok), [true, false]);
    // Three hours later the review request goes out.
    clock = NOW + 3 * 3600e3;
    await server.hc.tick();
    assert.equal(sent.length, 1);
    assert.match(sent[0].body, /^Hi Ola, thanks for coming in to Fern Dental today\. .*https:\/\/g\.page\/r\/fern\/review/);
    // A reply that isn't a booking goes to the manager; STOP stops texts. Unsigned texts are refused.
    assert.equal((await call('POST', '/twilio/sms', new URLSearchParams({ From: '+12125550177', Body: 'hi' }).toString())).status, 403);
    assert.equal((await sms({ From: '+12125550177', Body: 'Thank you, Dr. Fern was great' })).status, 200);
    assert.equal(sent.at(-1).channel, 'text'); // no mail server set: kept in Messages only
    const st = (await call('GET', '/api/state')).data;
    assert.equal(st.inbox[0].body, 'Thank you, Dr. Fern was great');
    // Recall: add an opening, make Ola due, and let them book by replying 1.
    const pid = st.patients.find((p) => p.name === 'Ola Berg').id;
    await call('POST', `/api/patients/${pid}`, { recallDue: '2026-12-17' });
    await call('POST', '/api/openings', { date: '2026-12-21', times: '09:30, 14:00', provider: 'Sam' });
    clock = Date.parse('2026-12-17T15:00:00Z');
    await server.hc.tick();
    assert.match(sent.at(-1).body, /Reply 1 for Mon 9:30 AM or 2 for Mon 2 PM, or call us on \(212\) 555-0100\./);
    await sms({ From: '+12125550177', Body: '1' });
    assert.match(sent.at(-1).body, /^You're booked for Monday December 21 at 9:30 AM with Sam at Fern Dental\./);
    assert.equal((await call('GET', '/api/state')).data.toSchedule[0].name, 'Ola Berg');
    await sms({ From: '+12125550177', Body: 'STOP' });
    assert.equal((await call('GET', '/api/state')).data.patients.find((p) => p.id === pid).texts, false);
    server.store.flush();
    assert.ok(!fs.readFileSync(path.join(dir, 'homecoming.json'), 'utf8').includes(TOKEN));
    assert.equal((await call('GET', '/app/')).status, 200);
    assert.equal((await call('POST', '/api/settings', { practice: 'x' }, { 'X-Homecoming': '0' })).status, 403);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
