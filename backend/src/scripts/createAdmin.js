import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { hashPassword } from '../utils/crypto.js';
import { isValidEmailFormat, normalizeEmail } from '../utils/emailParser.js';

const PASSWORD_POLICY_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,72}$/;

async function promptCredentials() {
  const rl = readline.createInterface({ input, output });
  try {
    const fullName =
      process.env.ADMIN_FULL_NAME?.trim() ||
      (await rl.question('Admin full name: ')).trim();
    const email = normalizeEmail(
      process.env.ADMIN_EMAIL || (await rl.question('Admin email: '))
    );
    const password =
      process.env.ADMIN_PASSWORD ||
      (await rl.question('Admin password (min 8 chars, upper/lower/num/special): '));
    return { fullName, email, password };
  } finally {
    rl.close();
  }
}

async function main() {
  if (!env.databaseUrl) {
    console.error(
      'ERROR: DATABASE_URL is not set. Configure backend/.env before creating an administrator.'
    );
    process.exit(1);
  }

  const requestedRole = process.argv.includes('--super-admin')
    ? 'SUPER_ADMIN'
    : (process.env.ADMIN_ROLE || 'ADMIN').trim().toUpperCase();

  if (!['ADMIN', 'SUPER_ADMIN'].includes(requestedRole)) {
    console.error('ERROR: Role must be ADMIN or SUPER_ADMIN.');
    process.exit(1);
  }

  const { fullName, email, password } = await promptCredentials();

  if (!fullName || fullName.length < 2) {
    console.error('ERROR: Admin full name must be at least 2 characters.');
    process.exit(1);
  }

  if (!isValidEmailFormat(email)) {
    console.error('ERROR: Please provide a valid admin email address.');
    process.exit(1);
  }

  if (!PASSWORD_POLICY_REGEX.test(password)) {
    console.error(
      'ERROR: Password must be 8–72 characters with uppercase, lowercase, number, and special character.'
    );
    process.exit(1);
  }

  const db = getPool();
  try {
    const existing = await db.query(
      'SELECT id, role FROM users WHERE email = $1',
      [email]
    );

    if (existing.rowCount > 0) {
      console.error(
        `ERROR: An account with email ${email} already exists (role: ${existing.rows[0].role}).`
      );
      process.exitCode = 1;
      return;
    }

    const passwordHash = await hashPassword(password);
    const result = await db.query(
      `INSERT INTO users (
         full_name, email, password_hash, role, college_name,
         department, admission_year, email_verified, account_status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, 'ACTIVE')
       RETURNING id, full_name, email, role, created_at`,
      [fullName, email, passwordHash, requestedRole, env.collegeName, requestedRole, new Date().getFullYear()]
    );

    const admin = result.rows[0];
    console.log('Administrator account created successfully:');
    console.log(`  ID:    ${admin.id}`);
    console.log(`  Name:  ${admin.full_name}`);
    console.log(`  Email: ${admin.email}`);
    console.log(`  Role:  ${admin.role}`);
    console.log('Sign in at /admin/login using the credentials you supplied.');
    console.log('Remember to remove ADMIN_PASSWORD from any shell/env files if set.');
  } catch (err) {
    console.error('Failed to create administrator:', err.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main();
