import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { env } from '../config/env.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '../..');

function isSupabaseUrl(connectionString) {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname.endsWith('.supabase.com') ||
      parsed.hostname.endsWith('.supabase.co')
    );
  } catch {
    return false;
  }
}

function hasSslModeRequire(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const mode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    return mode === 'require' || mode === 'verify-ca' || mode === 'verify-full';
  } catch {
    return false;
  }
}

export function buildSslConfig(config = env) {
  if (!config.databaseUrl) return false;

  const isSupabase = isSupabaseUrl(config.databaseUrl);
  const requireSsl =
    config.dbSsl ||
    isSupabase ||
    (!config.dbSslSetExplicitly && hasSslModeRequire(config.databaseUrl));

  if (!requireSsl) {
    return false;
  }

  // Prefer strict certificate verification when a CA file (e.g. Supabase prod-ca-2021.crt) is provided.
  // Resolve relative paths against backend root so it works regardless of terminal cwd.
  if (config.dbSslCaPath) {
    const resolvedCa = path.isAbsolute(config.dbSslCaPath)
      ? config.dbSslCaPath
      : path.resolve(BACKEND_ROOT, config.dbSslCaPath);
    if (!fs.existsSync(resolvedCa)) {
      throw new Error(
        `DB_SSL_CA_PATH file not found at ${resolvedCa}. Place the Supabase CA certificate there or update DB_SSL_CA_PATH in backend/.env.`
      );
    }
    const ca = fs.readFileSync(resolvedCa, 'utf8');
    if (!ca.trim()) {
      throw new Error(`DB_SSL_CA_PATH file at ${resolvedCa} is empty.`);
    }
    return {
      rejectUnauthorized: true,
      ca,
    };
  }

  return {
    rejectUnauthorized: true,
  };
}

export function createPool() {
  if (!env.databaseUrl) {
    return null;
  }

  return new Pool({
    connectionString: env.databaseUrl,
    ssl: buildSslConfig(env),
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
}

const pool = createPool();

export function getPool() {
  if (!pool) {
    const error = new Error(
      'Database is not configured. Set DATABASE_URL in backend/.env.'
    );
    error.code = 'DB_NOT_CONFIGURED';
    error.statusCode = 503;
    throw error;
  }
  return pool;
}

export async function testDatabaseConnection(db = getPool()) {
  const result = await db.query('SELECT NOW() AS now');
  return result.rows[0]?.now;
}

export async function withTransaction(fn, db = getPool()) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export default pool;
