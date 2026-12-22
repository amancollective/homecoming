import { Store } from '../src/store.js';
import { Homecoming } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** Homecoming with the demo practice, and a sender that records what would have gone out. */
export async function demo({ setup = true, now = NOW } = {}) {
  const clock = { t: now };
  const sent = [];
  const send = { email: async (server, m) => { sent.push({ channel: 'email', to: m.to, subject: m.subject, text: m.text }); }, text: async (cfg, m) => { sent.push({ channel: 'text', to: m.to, text: m.body }); } };
  const h = await Homecoming.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', send, demo: true });
  let d = {};
  if (setup) d = await sim.demoSetup(h, clock);
  h.demo = false;
  h.settings.twilio = { sid: 'AC' + '0'.repeat(32), token: await h.seal('t'), from: '+12125550100' };
  h.settings.mail = { host: 'smtp.example', port: 587, user: 'u', pass: await h.seal('p'), from: 'Brightside Dental <hello@brightside.example>' };
  return { h, clock, sent, ...d };
}
export const at = (iso) => Date.parse(iso);
