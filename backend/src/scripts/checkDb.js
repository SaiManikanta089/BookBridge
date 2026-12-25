import { env } from '../config/env.js';
import { buildSslConfig, getPool, testDatabaseConnection } from '../db/pool.js';

const REQUIRED_TABLES = [
  'users',
  'otp_verifications',
  'student_verifications',
  'verification_audit_logs',
  'books',
  'borrowing_requests',
  'borrowings',
  'conversations',
  'messages',
  'message_read_status',
  'notifications',
  'reports',
  'blocked_users',
];

async function main() {
  if (!env.databaseUrl) {
    console.error('ERROR: DATABASE_URL is not set in backend/.env.');
    process.exit(1);
  }

  let parsedHost = 'unknown';
  let parsedPort = 'unknown';
  try {
    const u = new URL(env.databaseUrl);
    parsedHost = u.hostname;
    parsedPort = u.port || '5432';
  } catch {
    console.error('ERROR: DATABASE_URL is not a valid PostgreSQL URL.');
    process.exit(1);
  }

  const sslCfg = buildSslConfig(env);
  console.log(`Target PostgreSQL: ${parsedHost}:${parsedPort} (SSL: ${sslCfg ? 'enabled' : 'disabled'})`);

  const db = getPool();
  try {
    const serverTime = await testDatabaseConnection(db);
    console.log('Connection: OK (server time:', serverTime.toISOString(), ')');

    const migrationsRes = await db
      .query('SELECT filename, applied_at FROM schema_migrations ORDER BY filename ASC')
      .catch(() => ({ rows: [] }));
    console.log(
      'Applied migrations:',
      migrationsRes.rows.length > 0
        ? migrationsRes.rows.map((r) => r.filename).join(', ')
        : '(none)'
    );

    const tablesRes = await db.query(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = 'public'`
    );
    const existing = new Set(tablesRes.rows.map((r) => r.table_name));

    const missing = REQUIRED_TABLES.filter((t) => !existing.has(t));
    console.log('Present required tables:', REQUIRED_TABLES.filter((t) => existing.has(t)).join(', '));
    if (missing.length > 0) {
      console.log('Missing tables:', missing.join(', '));
      process.exitCode = 1;
    } else {
      console.log('All required tables exist.');
    }
  } catch (err) {
    console.error('Database check failed:', err.code || err.name, '-', err.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main();
