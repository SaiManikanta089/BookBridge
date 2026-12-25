import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { env, requireSecret } from '../config/env.js';

const BCRYPT_ROUNDS = 12;

export function generateNumericOtp(length = 6) {
  const min = 10 ** (length - 1);
  const max = 10 ** length;
  return crypto.randomInt(min, max).toString();
}

export function hashOtp(otp, userId, otpSecret = env.otpSecret) {
  const secret = requireSecret('OTP_SECRET', otpSecret);
  return crypto
    .createHmac('sha256', secret)
    .update(`${userId}:${otp}`)
    .digest('hex');
}

export function verifyOtpHash(otp, userId, storedHash, otpSecret = env.otpSecret) {
  const candidate = hashOtp(otp, userId, otpSecret);
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(String(storedHash || ''), 'hex');
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

// Precomputed dummy bcrypt hash to equalize timing when a user email is not found.
// This avoids exposing whether an email exists via response-time side channels.
let dummyHashPromise;
export async function runDummyPasswordCheck(password) {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(
      crypto.randomBytes(24).toString('hex'),
      BCRYPT_ROUNDS
    );
  }
  const dummyHash = await dummyHashPromise;
  await bcrypt.compare(password || 'dummy', dummyHash);
}
