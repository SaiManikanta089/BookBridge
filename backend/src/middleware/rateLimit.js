import rateLimit from 'express-rate-limit';

function createLimiter({ windowMs, max, message, skip }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    message: {
      error: message,
      code: 'RATE_LIMITED',
    },
  });
}

export function createAuthRateLimiters({ enabled = true } = {}) {
  const skip = enabled ? () => false : () => true;

  return {
    registerLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 15,
      message: 'Too many registration attempts. Please try again in 15 minutes.',
      skip,
    }),
    otpGenerateLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 10,
      message: 'Too many verification code requests. Please wait before trying again.',
      skip,
    }),
    otpVerifyLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 20,
      message: 'Too many verification attempts. Please wait 15 minutes and try again.',
      skip,
    }),
    loginLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 20,
      message: 'Too many sign-in attempts. Please try again in 15 minutes.',
      skip,
    }),
    uploadLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 15,
      message: 'Too many verification document uploads. Please try again in 15 minutes.',
      skip,
    }),
    adminLimiter: createLimiter({
      windowMs: 15 * 60 * 1000,
      max: 180,
      message: 'Too many admin requests. Please slow down and try again shortly.',
      skip,
    }),
    messageLimiter: createLimiter({
      windowMs: 60 * 1000,
      max: 30,
      message: 'Too many messages sent. Please wait a moment before sending more.',
      skip,
    }),
  };
}
