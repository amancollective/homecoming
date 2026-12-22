import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, at } from './helpers.js';
import { dashboard, toDate } from '../src/core.js';

test('a review request goes out a few hours after a visit, the same words for every patient, once a year at most', async () => {
  const { h, clock, sent } = await demo();
  const p = h.savePatient(null, { name: 'Quinn Avery', mobile: '212 555 0199', texts: true });
  const q = h.savePatient(null, { name: 'Robin Hale', mobile: '212 555 0198', texts: false });
  clock.t = at('2026-12-16T20:00:00Z'); // 3 PM
  h.addVisit({ patient: p.id, at: at('2026-12-16T19:30:00Z'), provider: 'Dr. Patel' });
  h.addVisit({ patient: q.id, at: at('2026-12-16T19:30:00Z') });
  await h.tick();
  assert.equal(sent.length, 0); // not yet
  clock.t = at('2026-12-16T22:31:00Z');
  await h.tick();
  assert.equal(sent.length, 1); // Robin didn't agree to texts
  assert.equal(sent[0].to, '+12125550199');
  assert.equal(sent[0].text, 'Hi Quinn, thanks for coming in to Brightside Dental today. If you have a minute, we\'d love a Google review: https://g.page/r/brightside-dental-demo/review If anything could have gone better, just reply to this text and it goes straight to Carla, our office manager.');
  // The next visit, two months later: no second request.
  clock.t = at('2027-02-16T15:00:00Z');
  h.addVisit({ patient: p.id, at: at('2027-02-16T14:00:00Z') });
  clock.t = at('2027-02-16T20:00:00Z');
  await h.tick();
  assert.equal(sent.length, 1);
  // Quiet hours: nothing at night.
  clock.t = at('2027-02-17T03:00:00Z');
  h.addVisit({ patient: h.savePatient(null, { name: 'Night Owl', mobile: '212 555 0197', texts: true }).id, at: at('2027-02-16T23:00:00Z') });
  await h.tick();
  assert.equal(sent.length, 1);
  // The recall date was set six months after the December check-up; a visit in between doesn't move it.
  assert.equal(h.store.patient(p.id).recallDue, '2027-06-16');
});

test('recall: two open times by text, reply 1 or 2 to book, follow-up, then a call list', async () => {
  const { h, clock, sent } = await demo();
  const p = h.savePatient(null, { name: 'Kit Moss', mobile: '212 555 0191', texts: true, recallDue: '2026-12-17' });
  clock.t = at('2026-12-17T15:00:00Z');
  await h.tick();
  const t = sent.find((x) => x.to === '+12125550191');
  assert.match(t.text, /^Hi Kit, you're due for your check-up at Brightside Dental\. Reply 1 for (Fri|Mon) .+ or 2 for .+, or call us on \(212\) 555-0186\. Reply STOP to opt out\.$/);
  const offered = h.store.patient(p.id).recall.offered;
  assert.equal(offered.length, 2);
  // Another patient can't be offered the same two times while Kit decides.
  const other = h.savePatient(null, { name: 'Lou Park', mobile: '212 555 0192', texts: true, recallDue: '2026-12-17' });
  clock.t += 60e3; await h.tick();
  assert.ok(!h.store.patient(other.id).recall.offered.some((id) => offered.includes(id)));
  // Kit replies 2.
  const r = await h.incomingText('+12125550191', '2 please');
  assert.equal(r.kind, 'booked');
  assert.equal(h.store.opening(offered[1]).taken, p.id);
  assert.match(sent.at(-1).text, /^You're booked for .+ with Sam \(hygienist\) at Brightside Dental\. See you then\./);
  assert.ok(h.state().toSchedule.some((x) => x.id === p.id));
  // Lou doesn't answer: one more text after a week, then the call list.
  clock.t += 7 * 864e5 + 60e3; await h.tick();
  assert.equal(h.store.patient(other.id).recall.sends, 2);
  clock.t += 7 * 864e5 + 60e3; await h.tick();
  assert.equal(h.store.patient(other.id).recall.status, 'call');
  assert.ok(h.state().needCall.some((x) => x.id === other.id));
  // A visit closes the recall and sets the next one.
  h.addVisit({ patient: other.id, at: clock.t - 3600e3 });
  assert.equal(h.store.patient(other.id).recall.status, 'due');
});

test('replies: a note goes to the office manager, STOP stops texts, a stale choice is handled', async () => {
  const { h, clock, sent, byName } = await demo();
  const maya = byName('Maya');
  await h.incomingText(maya.mobile, 'Could you send me my last x-ray?');
  const mail = sent.find((x) => x.channel === 'email');
  assert.equal(mail.to, 'office@brightside.example');
  assert.match(mail.text, /Maya Rivera .* texted Brightside Dental:\n\nCould you send me my last x-ray\?/);
  assert.equal(h.state().inbox[0].body, 'Could you send me my last x-ray?');
  await h.incomingText(maya.mobile, 'STOP');
  assert.equal(h.store.patient(maya.id).texts, false);
  assert.equal(h.canText(h.store.patient(maya.id)), false);
  // Someone else took Lena's first time before she answered.
  const lena = byName('Lena');
  const first = h.store.opening(h.store.patient(lena.id).recall.offered[0]);
  first.taken = 'pt_someone';
  await h.incomingText(lena.mobile, '1');
  assert.match(sent.at(-1).text, /that time has just been taken/);
  assert.equal(h.store.patient(lena.id).recall.status, 'call');
  // A number that isn't a patient: kept in Messages.
  assert.equal((await h.incomingText('+19175550000', 'Do you take new patients?')).kind, 'note');
  assert.ok(clock.t);
});

test('imports, the monthly report and settings checks', async () => {
  const { h } = await demo();
  const r = h.importPatients('First Name,Last Name,Cell Phone,Email,Last Visit,Recall Due,SMS Consent\nAnn,Lowe,(212) 555-0170,ann@example.com,6/2/2026,12/2/2026,Y\nBob,Marsh,not a number,,,,\n,,,,,,\nCy,Ng,212-555-0171,,2026-05-01,2026-11-01,no');
  assert.deepEqual(r, { added: 2, updated: 0, skipped: 1 });
  const ann = h.data.patients.find((p) => p.name === 'Ann Lowe');
  assert.equal(ann.recallDue, '2026-12-02');
  assert.equal(ann.texts, true);
  assert.equal(h.data.patients.find((p) => p.name === 'Cy Ng').texts, false);
  const v = h.importVisits('Patient,Mobile,Date,Time,Provider\nAnn Lowe,212 555 0170,2026-12-16,09:00,Dr. Patel\nNew Person,212 555 0172,12/16/2026,10:15,Sam');
  assert.deepEqual(v, { added: 2, skipped: 0 });
  assert.equal(h.data.patients.find((p) => p.name === 'New Person').firstVisit, '2026-12-16');
  const m = h.month('2026-12');
  assert.equal(m.newReviews, 17);
  assert.equal(m.reviews, 48);
  assert.equal(m.recallsBooked, 4);
  assert.equal(m.newPatients, 3);
  assert.equal(toDate('14.03.2026'), '2026-03-14');
  const bad = async (b, re) => { const x = await dashboard(h, 'POST', '/api/settings', b); assert.equal(x.status, 400); assert.match(x.data.error, re); };
  await bad({ reviewLink: 'http://g.page/x' }, /https/);
  await bad({ review: { everyMonths: 0 } }, /1 to 36/);
  await bad({ recall: { maxTexts: 5 } }, /1 to 3/);
  await bad({ quiet: { from: '21:00', to: '08:00' } }, /start before the end/);
  await bad({ google: { placeId: 'x' } }, /Place ID/);
  assert.equal((await dashboard(h, 'POST', '/api/openings', { date: '2026-12-28', times: '09:30, 9:00, 25:00' })).status, 400);
  const ok = await dashboard(h, 'POST', '/api/openings', { date: '2026-12-28', times: '09:30, 9:00', provider: 'Sam (hygienist)' });
  assert.match(ok.data.message, /2 openings added/);
  assert.equal((await dashboard(h, 'POST', '/api/visits', { name: 'Future', mobile: '2125550173', date: '2026-12-30', time: '10:00' })).status, 400);
});
