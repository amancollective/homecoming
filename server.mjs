// Runs Homecoming.
//   /app/                        the dashboard: today, patients, openings, messages, the monthly report
//   /api/v1/visits               where your practice software (or Zapier) can send finished visits
//   /twilio/sms                  where Twilio sends texts patients reply with
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   HOMECOMING_PASSWORD          the dashboard password (needed when not on your own computer)
//   HOMECOMING_SECRET            encrypts your Twilio token, mail password and Google key, and signs sign-ins
//   HOMECOMING_PUBLIC_URL        the https address of this server, for Twilio
//   HOMECOMING_DATA_DIR          where everything is kept (default ./data)
//   HOMECOMING_TRUST_PROXY       set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Homecoming, dashboard } from './src/core.js';
import * as send from './src/send.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender } = {}) {
  const dir = dataDir ?? env.HOMECOMING_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.HOMECOMING_PASSWORD || '';
  const trustProxy = env.HOMECOMING_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.HOMECOMING_PUBLIC_URL || '').replace(/\/$/, '');
  const hc = await Homecoming.create({ store, secret: secret.toString('base64'), now, publicUrl, fetch: f, send: sender ?? { email: send.email, text: (cfg, m) => send.text(cfg, m, f) }, log: (level, text) => { if (level !== 'ok') log(text); } });
  const sample = store.data.settings.twilio.token ?? store.data.settings.mail.pass ?? store.data.settings.google.key;
  if (sample) { try { await hc.open(sample); } catch { throw new Error('Homecoming can\'t read its saved keys with this HOMECOMING_SECRET. Use the secret they were saved with, or enter your Twilio token, mail password and Google key again.'); } }
  const apiLimit = limiter({ max: 600, windowMs: 60 * 60e3, now });
  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  const xmlOut = (res, body) => { res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
  async function twilioForm(req, res, url) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return null; }
    const p = await readForm(req);
    const token = await hc.open(hc.settings.twilio.token).catch(() => '');
    if (!publicUrl || !send.validTwilio(token, `${publicUrl}${url.pathname}${url.search}`, p, req.headers['x-twilio-signature'])) {
      log('Turned away a request that wasn\'t signed by your Twilio account. Check HOMECOMING_PUBLIC_URL matches the address in Twilio, and your auth token under Settings.');
      res.writeHead(403); res.end(); return null;
    }
    return p;
  }
  /** Finished visits from your practice software or an automation tool, with your API key. */
  async function apiVisits(req, res) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!apiLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many requests. Wait a while.' });
    if (!key || key.length !== hc.settings.apiKey.length || !sameText(key, hc.settings.apiKey)) return json(res, 401, { error: 'Send your Homecoming API key as "Authorization: Bearer <key>". It\'s under Settings.' });
    const b = await readJson(req, 200000);
    const list = Array.isArray(b.visits) ? b.visits : [b];
    const out = [];
    for (const v of list.slice(0, 500)) {
      try { const x = hc.addVisit({ name: v.name, mobile: v.mobile, at: v.at ? Date.parse(v.at) : undefined, date: v.date, time: v.time, provider: v.provider, recallDue: v.recallDue, texts: v.texts }, { source: 'API' }); out.push({ ok: true, id: x.id }); } catch (e) { if (!(e instanceof InputError)) throw e; out.push({ ok: false, error: e.message }); }
    }
    return json(res, 200, { results: out });
  }
  async function sms(req, res, url) {
    const p = await twilioForm(req, res, url);
    if (!p) return;
    await hc.incomingText(p.From, p.Body);
    return xmlOut(res, '<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-homecoming'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set HOMECOMING_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-homecoming'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req);
    const r = await dashboard(hc, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname === '/api/v1/visits') return await apiVisits(req, res);
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (url.pathname === '/twilio/sms') return await sms(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, hc, password });
  const timer = setInterval(() => hc.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => clearInterval(timer));
    return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Homecoming is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No HOMECOMING_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.HOMECOMING_PUBLIC_URL) console.log('  No HOMECOMING_PUBLIC_URL set, so links in messages won\'t work.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
