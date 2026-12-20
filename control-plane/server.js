import 'dotenv/config';
import express from 'express';
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRuntimeManager } from './runtime.js';
import { fileURLToPath } from 'node:url';

const app = express();
const PORT = Number(process.env.CONTROL_PORT || 3010);
const HOST = process.env.CONTROL_HOST || '127.0.0.1';
const ADMIN_PASSWORD = process.env.CONTROL_PANEL_PASSWORD || '';
const KEY_HEX = process.env.CONTROL_PANEL_ENCRYPTION_KEY || '';
const DATA_DIR = process.env.CONTROL_DATA_DIR || '/data';
const DATA_FILE = path.join(DATA_DIR, 'bots.json');
const sessions = new Map();
const loginAttempts = new Map();

if (ADMIN_PASSWORD.length < 12) throw new Error('CONTROL_PANEL_PASSWORD must be at least 12 characters.');
if (!/^[a-f0-9]{64}$/i.test(KEY_HEX)) throw new Error('CONTROL_PANEL_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes).');
const encryptionKey = Buffer.from(KEY_HEX, 'hex');

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

async function readBots() {
  try {
    const parsed = JSON.parse(await readFile(DATA_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
async function writeBots(bots) {
  await mkdir(DATA_DIR, { recursive: true });
  const temp = DATA_FILE + '.tmp';
  await writeFile(temp, JSON.stringify(bots, null, 2), { mode: 0o600 });
  const { rename } = await import('node:fs/promises');
  await rename(temp, DATA_FILE);
}
function decryptSecret(secret) {
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(secret.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(secret.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
async function inspectDiscordBot(token) {
  let response;
  try {
    response = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bot ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw Object.assign(new Error('تعذر الاتصال بـ Discord. تأكد من الإنترنت وحاول مرة أخرى.'), { status: 502 });
  }
  if (response.status === 401 || response.status === 403) {
    throw Object.assign(new Error('Discord رفض التوكن. راجعه من Developer Portal ثم جرّب مجددًا.'), { status: 400 });
  }
  if (!response.ok) {
    throw Object.assign(new Error(`Discord API ردّ بحالة ${response.status}. حاول لاحقًا.`), { status: 502 });
  }
  const user = await response.json();
  if (!user.bot || !/^\d{17,20}$/.test(user.id || '')) {
    throw Object.assign(new Error('التوكن لا يعود إلى حساب بوت صالح.'), { status: 400 });
  }
  return {
    discordId: user.id,
    username: user.global_name || user.username,
    avatarUrl: user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
      : null,
  };
}
function encryptSecret(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ciphertext.toString('base64') };
}
const runtime = createRuntimeManager({ readBots, writeBots, decryptSecret, existingClientId: process.env.CLIENT_ID || '' });

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}
function sessionAuth(req, res, next) {
  const id = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('saytara_control_session='))?.split('=').slice(1).join('=');
  const session = id && sessions.get(id);
  if (!session || session.expiresAt < Date.now()) {
    if (id) sessions.delete(id);
    return res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً.' });
  }
  next();
}
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'saytara-control', timestamp: new Date().toISOString() }));
app.get('/api/session', (req, res) => {
  const id = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('saytara_control_session='))?.split('=').slice(1).join('=');
  const session = id && sessions.get(id);
  res.json({ authenticated: Boolean(session && session.expiresAt > Date.now()) });
});
app.post('/api/login', (req, res) => {
  const ip = req.ip || 'local';
  const attempts = (loginAttempts.get(ip) || []).filter(t => Date.now() - t < 10 * 60 * 1000);
  if (attempts.length >= 8) return res.status(429).json({ error: 'محاولات كثيرة. انتظر عشر دقائق.' });
  if (!safeEqual(req.body?.password || '', ADMIN_PASSWORD)) {
    attempts.push(Date.now());
    loginAttempts.set(ip, attempts);
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
  }
  loginAttempts.delete(ip);
  const id = randomBytes(32).toString('base64url');
  sessions.set(id, { expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
  res.setHeader('Set-Cookie', `saytara_control_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
  res.json({ authenticated: true });
});
app.post('/api/logout', sessionAuth, (req, res) => {
  const id = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('saytara_control_session='))?.split('=').slice(1).join('=');
  if (id) sessions.delete(id);
  res.setHeader('Set-Cookie', 'saytara_control_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/bots', sessionAuth, async (_req, res, next) => {
  try {
    const bots = await readBots();
    res.json(bots.map(({ id, name, clientId, createdAt, status, discordId, username, avatarUrl, verifiedAt, runtimeStatus, runtimeDesiredState, runtimeDbName, runtimeError }) => ({ id, name, clientId, createdAt, status: status || 'registered', discordId: discordId || null, username: username || null, avatarUrl: avatarUrl || null, verifiedAt: verifiedAt || null, runtimeStatus: runtime.getStatus(id) || runtimeStatus || 'stopped', runtimeDesiredState: runtimeDesiredState || 'stopped', runtimeDbName: runtimeDbName || null, runtimeError: runtimeError || null })));
  } catch (error) { next(error); }
});
app.post('/api/bots', sessionAuth, async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const clientId = String(req.body?.clientId || '').trim();
    const token = String(req.body?.token || '').trim();
    if (!name || name.length > 48) return res.status(400).json({ error: 'اكتب اسمًا من 1 إلى 48 حرفًا.' });
    if (!/^\d{17,20}$/.test(clientId)) return res.status(400).json({ error: 'Discord Application ID غير صالح.' });
    if (token.length < 30 || token.length > 256) return res.status(400).json({ error: 'Bot Token غير صالح أو غير مكتمل.' });
    const bots = await readBots();
    if (bots.some(bot => bot.clientId === clientId)) return res.status(409).json({ error: 'هذا التطبيق مسجل بالفعل.' });
    const identity = await inspectDiscordBot(token);
    if (identity.discordId !== clientId) return res.status(400).json({ error: 'Application ID لا يطابق البوت الموجود في هذا التوكن.' });
    const bot = { id: randomBytes(12).toString('hex'), name, clientId, token: encryptSecret(token), ...identity, verifiedAt: new Date().toISOString(), createdAt: new Date().toISOString(), status: 'verified' };
    bots.push(bot);
    await writeBots(bots);
    res.status(201).json({ id: bot.id, name: bot.name, clientId: bot.clientId, username: bot.username, avatarUrl: bot.avatarUrl, discordId: bot.discordId, createdAt: bot.createdAt, status: bot.status });
  } catch (error) { next(error); }
});
app.post('/api/bots/:id/start', sessionAuth, async (req, res, next) => {
  try { res.json(await runtime.start(req.params.id)); } catch (error) { next(Object.assign(error, { status: error.status || 400 })); }
});
app.post('/api/bots/:id/stop', sessionAuth, async (req, res, next) => {
  try { res.json(await runtime.stop(req.params.id)); } catch (error) { next(error); }
});
app.post('/api/bots/:id/restart', sessionAuth, async (req, res, next) => {
  try { await runtime.stop(req.params.id); res.json(await runtime.start(req.params.id)); } catch (error) { next(error); }
});
app.delete('/api/bots/:id', sessionAuth, async (req, res, next) => {
  try {
    if (runtime.getStatus(req.params.id) && runtime.getStatus(req.params.id) !== 'stopped') return res.status(409).json({ error: 'أوقف البوت قبل حذفه.' });
    const bots = await readBots();
    const nextBots = bots.filter(bot => bot.id !== req.params.id);
    if (nextBots.length === bots.length) return res.status(404).json({ error: 'البوت غير موجود.' });
    await writeBots(nextBots);
    res.json({ ok: true });
  } catch (error) { next(error); }
});
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((error, _req, res, _next) => {
  console.error('[control-panel]', error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  res.status(status).json({ error: status === 500 ? 'حدث خطأ داخلي. راجع سجل لوحة التحكم.' : error.message });
});
app.listen(PORT, HOST, () => console.log(`SAYTARA CONTROL listening at http://127.0.0.1:${PORT}`));

async function importExistingSaytaraBot() {
  const token = String(process.env.DISCORD_TOKEN || '').trim();
  const clientId = String(process.env.CLIENT_ID || '').trim();
  if (!token || !clientId) {
    console.log('[control-panel] Existing SAYTARA bot import skipped: DISCORD_TOKEN or CLIENT_ID is not configured.');
    return;
  }
  if (!/^\d{17,20}$/.test(clientId)) {
    console.error('[control-panel] Existing SAYTARA bot import skipped: CLIENT_ID is invalid.');
    return;
  }
  const identity = await inspectDiscordBot(token);
  if (identity.discordId !== clientId) {
    throw new Error('Configured DISCORD_TOKEN does not match CLIENT_ID.');
  }
  const bots = await readBots();
  const existing = bots.find(bot => bot.clientId === clientId);
  if (existing) {
    existing.name = existing.name || 'SAYTARA';
    existing.token = existing.token || encryptSecret(token);
    Object.assign(existing, identity, { status: 'verified', verifiedAt: existing.verifiedAt || new Date().toISOString() });
  } else {
    bots.push({
      id: randomBytes(12).toString('hex'),
      name: 'SAYTARA',
      clientId,
      token: encryptSecret(token),
      ...identity,
      verifiedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      status: 'verified',
    });
  }
  await writeBots(bots);
  console.log(`[control-panel] Existing bot ${identity.username} is available in My Bots.`);
}

importExistingSaytaraBot().catch(error => {
  console.error('[control-panel] Could not import existing SAYTARA bot:', error.message);
}).finally(() => runtime.restore());

process.once('SIGTERM', () => runtime.shutdown().finally(() => process.exit(0)));
process.once('SIGINT', () => runtime.shutdown().finally(() => process.exit(0)));
