// The demo: a made-up dental practice with its patients, a few weeks of visits, review requests,
// recall texts and replies, run through the same code as the real thing. Used by the in-browser
// demo, the tests and the screenshots. Nothing is sent and nobody here is real.
import { at, addDays } from './when.js';

export const DEMO_NOW = Date.parse('2026-12-16T19:10:00Z'); // a Wednesday, 2:10 PM in New York
const TZ = 'America/New_York';
const FIRST = ['Maya', 'Jordan', 'Asha', 'Tom', 'Sofia', 'Sam', 'Priya', 'Ben', 'Lena', 'Omar', 'Grace', 'Luis', 'Hannah', 'Dev', 'Rosa', 'Kai', 'Nora', 'Eli', 'Zoe', 'Marcus', 'Ines', 'Theo', 'Ruth', 'Ivan', 'Leah', 'Noah', 'Ada', 'Felix', 'Mina', 'Owen'];
const LAST = ['Rivera', 'Lee', 'Kumar', 'Meyer', 'Nunes', 'Clarke', 'Shah', 'Okafor', 'Berg', 'Haddad', 'Kim', 'Ortiz', 'Walsh', 'Patel', 'Diaz', 'Ito', 'Byrne', 'Novak', 'Grant', 'Bell', 'Costa', 'Hughes', 'Adler', 'Petrov', 'Stein', 'Moreau', 'Quinn', 'Lund', 'Sato', 'Reid'];

export async function demoSetup(h, clock) {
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
