import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const running = new Map();
const pending = new Map();
const intentionalStops = new Set();
let shuttingDown = false;

function databaseAdminUrl() {
  const raw = process.env.CONTROL_DATABASE_ADMIN_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL;
  if (raw) {
    const url = new URL(raw);
    url.pathname = '/postgres';
    url.search = '';
    return url.toString();
  }
  const user = encodeURIComponent(process.env.POSTGRES_USER || 'titanbot');
  const password = encodeURIComponent(process.env.POSTGRES_PASSWORD || 'password');
  const host = process.env.POSTGRES_HOST || 'db';
  const port = process.env.POSTGRES_PORT || '5432';
  return `postgresql://${user}:${password}@${host}:${port}/postgres`;
}

function botDatabaseUrl(database) {
  const url = new URL(databaseAdminUrl());
  url.pathname = `/${database}`;
  return url.toString();
}

async function ensureDatabase(database) {
  const client = new Client({ connectionString: databaseAdminUrl(), connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    if (!exists.rowCount) {
      await client.query(`CREATE DATABASE "${database}"`);
    }
  } catch (error) {
    if (error.code === '42501') {
      throw new Error('مستخدم PostgreSQL لا يملك صلاحية إنشاء قاعدة بيانات مستقلة. يلزم تفعيل صلاحية CREATEDB لمستخدم اللوحة.');
    }
    throw new Error(`تعذر تجهيز قاعدة بيانات مستقلة للبوت: ${error.message}`);
  } finally {
    await client.end().catch(() => {});
  }
}

export function createRuntimeManager({ readBots, writeBots, decryptSecret, existingClientId }) {
  async function updateBot(id, patch) {
    const bots = await readBots();
    const bot = bots.find(item => item.id === id);
    if (!bot) throw new Error('البوت غير موجود.');
    Object.assign(bot, patch);
    await writeBots(bots);
    return bot;
  }

  function getStatus(id) {
    const item = running.get(id);
    return item?.status || null;
  }

  async function start(id) {
    if (pending.has(id)) return pending.get(id);
    const operation = (async () => {
      if (running.has(id) && running.get(id).child.exitCode === null) {
        return { status: running.get(id).status || 'starting' };
      }
      const bots = await readBots();
      const bot = bots.find(item => item.id === id);
      if (!bot) throw new Error('البوت غير موجود.');
      if (bot.status !== 'verified' || !bot.token) throw new Error('لا يمكن تشغيل بوت قبل التحقق من هويته.');
      if (existingClientId && bot.clientId === existingClientId) {
        throw new Error('بوت SAYTARA يعمل بالفعل في الخدمة الأساسية، ولا يمكن تشغيل نسخة ثانية منه من هنا.');
      }

      const database = `bot_${bot.id}`;
      await ensureDatabase(database);
      const token = decryptSecret(bot.token);
      const logDir = path.join(process.env.CONTROL_DATA_DIR || '/data', 'logs');
      await mkdir(logDir, { recursive: true });
      const log = createWriteStream(path.join(logDir, `${bot.id}.log`), { flags: 'a', mode: 0o600 });
      const port = 32000 + (parseInt(bot.id.slice(0, 6), 16) % 20000);
      const child = spawn(process.execPath, ['src/app.js'], {
        cwd: projectRoot,
        env: {
          ...process.env,
          DISCORD_TOKEN: token,
          TOKEN: token,
          CLIENT_ID: bot.clientId,
          GUILD_ID: '',
          DATABASE_URL: botDatabaseUrl(database),
          POSTGRES_URL: botDatabaseUrl(database),
          POSTGRES_HOST: new URL(databaseAdminUrl()).hostname,
          POSTGRES_PORT: new URL(databaseAdminUrl()).port || '5432',
          POSTGRES_DB: database,
          POSTGRES_SSL: 'false',
          AUTO_MIGRATE: 'true',
          PORT: String(port),
          WEB_HOST: '127.0.0.1',
          BOT_INSTANCE_ID: bot.id,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const entry = { child, status: 'starting', log };
      running.set(id, entry);
      child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
      child.once('error', async error => {
        entry.status = 'error';
        console.error(`[control-panel] Could not start bot ${bot.name}:`, error.message);
        await updateBot(id, { runtimeStatus: 'error', runtimeError: error.message }).catch(() => {});
        log.end();
      });
      child.once('exit', async (code, signal) => {
        running.delete(id);
        const wasIntentionalStop = intentionalStops.has(id);
        intentionalStops.delete(id);
        entry.status = code === 0 ? 'stopped' : 'error';
        log.end();
        await updateBot(id, {
          runtimeStatus: shuttingDown || wasIntentionalStop || code === 0 ? 'stopped' : 'error',
          runtimeDesiredState: shuttingDown ? 'running' : (wasIntentionalStop || code === 0 ? 'stopped' : 'running'),
          runtimeExitCode: code,
          runtimeSignal: signal || null,
        }).catch(() => {});
      });
      await updateBot(id, { runtimeDesiredState: 'running', runtimeStatus: 'starting', runtimeDbName: database, runtimeError: null });
      setTimeout(() => {
        if (running.get(id) === entry && child.exitCode === null) {
          entry.status = 'running';
          updateBot(id, { runtimeStatus: 'running' }).catch(() => {});
        }
      }, 7000).unref();
      return { status: 'starting' };
    })().finally(() => pending.delete(id));
    pending.set(id, operation);
    return operation;
  }

  async function stop(id) {
    const entry = running.get(id);
    if (!entry || entry.child.exitCode !== null) {
      await updateBot(id, { runtimeDesiredState: 'stopped', runtimeStatus: 'stopped' });
      return { status: 'stopped' };
    }
    await updateBot(id, { runtimeDesiredState: 'stopped', runtimeStatus: 'stopping' });
    entry.status = 'stopping';
    const child = entry.child;
    intentionalStops.add(id);
    child.kill('SIGTERM');
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 8000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    return { status: 'stopped' };
  }

  async function restore() {
    const bots = await readBots();
    for (const bot of bots) {
      if (bot.runtimeDesiredState === 'running' && bot.clientId !== existingClientId) {
        start(bot.id).catch(error => {
          console.error(`[control-panel] Restore failed for ${bot.name}:`, error.message);
          updateBot(bot.id, { runtimeStatus: 'error', runtimeError: error.message }).catch(() => {});
        });
      }
    }
  }

  async function shutdown() {
    shuttingDown = true;
    const entries = [...running.entries()];
    await Promise.all(entries.map(async ([id, entry]) => {
      if (entry.child.exitCode !== null) return;
      entry.child.kill('SIGTERM');
      await new Promise(resolve => {
        const timer = setTimeout(() => { if (entry.child.exitCode === null) entry.child.kill('SIGKILL'); resolve(); }, 8000);
        entry.child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }));
  }

  return { start, stop, restore, shutdown, getStatus };
}
