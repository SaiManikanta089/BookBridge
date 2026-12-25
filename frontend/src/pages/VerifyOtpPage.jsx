import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Clock, Loader2, MailCheck, RefreshCw } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { isAllowedCollegeEmail, normalizeEmail } from '../lib/emailParser.js';

const PENDING_VERIFICATION_KEY = 'bookbridge_pending_verification';
const OTP_LENGTH = 6;

function readStoredPending() {
  try {
    const raw = sessionStorage.getItem(PENDING_VERIFICATION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function VerifyOtpPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { config } = useAuth();
  const inputRef = useRef(null);

  const initialState = location.state?.email ? location.state : readStoredPending();

  const [email, setEmail] = useState(initialState?.email || '');
  const [otp, setOtp] = useState('');
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [shake, setShake] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);

  const [expiryRemaining, setExpiryRemaining] = useState(() => {
    if (!initialState?.expiresAt) return (config.otpExpiryMinutes || 5) * 60;
    return Math.max(0, Math.ceil((new Date(initialState.expiresAt).getTime() - Date.now()) / 1000));
  });

  const [resendCooldown, setResendCooldown] = useState(() => {
    if (!initialState?.issuedAt) return 0;
    const elapsed = Math.floor((Date.now() - initialState.issuedAt) / 1000);
    const total = initialState.resendCooldownSeconds || config.otpResendCooldownSeconds || 60;
    return Math.max(0, total - elapsed);
  });

  // Countdown tick for expiry and resend cooldown
  useEffect(() => {
    if (expiryRemaining <= 0 && resendCooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setExpiryRemaining((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [expiryRemaining > 0, resendCooldown > 0]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function triggerShake() {
    setShake(false);
    requestAnimationFrame(() => setShake(true));
  }

  function handleOtpChange(e) {
    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH);
    setOtp(digitsOnly);
    setError('');
  }

  function handleChangeEmail() {
    sessionStorage.removeItem(PENDING_VERIFICATION_KEY);
    navigate('/register', { replace: true });
  }

  async function handleVerify(e) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');

    const cleanEmail = normalizeEmail(email);
    if (!isAllowedCollegeEmail(cleanEmail, config.allowedDomain)) {
      setError(`Enter your official @${config.allowedDomain} email address.`);
      return;
    }

    if (otp.length !== OTP_LENGTH) {
      setError('Please enter all 6 digits of your verification code.');
      triggerShake();
      inputRef.current?.focus();
      return;
    }

    setVerifying(true);
    try {
      await api.verifyOtp(cleanEmail, otp);
      sessionStorage.removeItem(PENDING_VERIFICATION_KEY);
      setSuccessMessage('Email verified! Redirecting you to sign in…');
      setTimeout(() => {
        navigate('/login?verified=1', {
          state: { email: cleanEmail, verified: true },
          replace: true,
        });
      }, 900);
    } catch (err) {
      setError(err.message);
      triggerShake();
      if (err.code === 'OTP_MAX_ATTEMPTS' || err.code === 'OTP_EXPIRED') {
        setExpiryRemaining(0);
      }
      inputRef.current?.focus();
    } finally {
      setVerifying(false);
    }
  }

  async function handleResend() {
    if (resendCooldown > 0 || resending) return;
    setError('');
    setSuccessMessage('');

    const cleanEmail = normalizeEmail(email);
    if (!isAllowedCollegeEmail(cleanEmail, config.allowedDomain)) {
      setError(`Enter a valid @${config.allowedDomain} email address first.`);
      return;
    }

    setResending(true);
    try {
      const data = await api.resendOtp(cleanEmail);
      const nextCooldown =
        data.resendCooldownSeconds || config.otpResendCooldownSeconds || 60;
      const nextExpiresAt =
        data.expiresAt ||
        new Date(Date.now() + (config.otpExpiryMinutes || 5) * 60_000).toISOString();

      setOtp('');
      setResendCooldown(nextCooldown);
      setExpiryRemaining(
        Math.max(0, Math.ceil((new Date(nextExpiresAt).getTime() - Date.now()) / 1000))
      );
      setSuccessMessage('A fresh 6-digit verification code has been requested. Check your inbox.');

      sessionStorage.setItem(
        PENDING_VERIFICATION_KEY,
        JSON.stringify({
          email: cleanEmail,
          expiresAt: nextExpiresAt,
          resendCooldownSeconds: nextCooldown,
          issuedAt: Date.now(),
        })
      );

      inputRef.current?.focus();
    } catch (err) {
      if (err.code === 'RESEND_COOLDOWN' && err.data?.retryAfterSeconds) {
        setResendCooldown(err.data.retryAfterSeconds);
      }
      setError(err.message);
    } finally {
      setResending(false);
    }
  }

  const activeBoxIndex = Math.min(otp.length, OTP_LENGTH - 1);

  return (
    <AuthLayout
      heading="Verify your ANITS email"
      subheading={
        email
          ? `Enter the 6-digit verification code sent to ${email}.`
          : `Enter your @${config.allowedDomain} email and the 6-digit verification code sent to your inbox.`
      }
      stepIndicator={
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700" aria-label="Step 2 of 2: Email OTP Verification">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 text-[11px]">
            ✓
          </span>
          <span className="text-emerald-700 font-medium">Account Details</span>
          <span className="h-px flex-1 bg-indigo-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white text-[11px]">
            2
          </span>
          <span>Verify OTP</span>
        </div>
      }
      footer={
        <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline underline-offset-2">
          Back to sign in
        </Link>
      }
    >
      {error && (
        <Alert variant="error" className="mb-5">
          {error}
        </Alert>
      )}

      {successMessage && (
        <Alert variant="success" className="mb-5">
          {successMessage}
        </Alert>
      )}

      <form onSubmit={handleVerify} method="POST" noValidate className="space-y-5">
        {!initialState?.email ? (
          <div>
            <label htmlFor="verify-email" className="block text-sm font-medium text-slate-800 mb-1">
              College email address
            </label>
            <input
              id="verify-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              spellCheck={false}
              placeholder={`name.25.csm@${config.allowedDomain}`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
            />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <MailCheck className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
              <span className="text-sm font-medium text-slate-800 truncate">{email}</span>
            </div>
            <button
              type="button"
              onClick={handleChangeEmail}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              Change
            </button>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="otp-code" className="block text-sm font-medium text-slate-800">
              6-digit verification code
            </label>
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums ${
                expiryRemaining > 0 ? 'text-slate-500' : 'text-rose-600'
              }`}
              aria-live="off"
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {expiryRemaining > 0 ? `Expires in ${formatClock(expiryRemaining)}` : 'Code expired'}
            </span>
          </div>

          <p id="otp-hint" className="text-xs text-slate-500 mb-3">
            Type or paste the 6-digit code from your email. Leading zeros are preserved.
          </p>

          {/* Six individual visual OTP boxes backed by a single accessible numeric input
              so native autocomplete="one-time-code", copy/paste, backspace & screen readers work seamlessly. */}
          <div
            className={`relative grid grid-cols-6 gap-2 sm:gap-2.5 ${shake ? 'animate-shake' : ''}`}
            onClick={() => inputRef.current?.focus()}
            onAnimationEnd={() => setShake(false)}
          >
            <input
              ref={inputRef}
              id="otp-code"
              name="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={OTP_LENGTH}
              required
              aria-describedby="otp-hint"
              aria-invalid={error ? 'true' : 'false'}
              value={otp}
              onChange={handleOtpChange}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              className="absolute inset-0 z-10 h-full w-full opacity-0 cursor-text"
            />
            {Array.from({ length: OTP_LENGTH }).map((_, index) => {
              const digit = otp[index] || '';
              const isActive = focused && index === activeBoxIndex;
              const isFilled = Boolean(digit);

              return (
                <div
                  key={index}
                  aria-hidden="true"
                  className={`h-14 sm:h-16 rounded-xl border-2 flex items-center justify-center font-mono text-2xl font-bold transition-all select-none
                    ${error
                      ? 'border-rose-400 bg-rose-50/50 text-rose-700'
                      : isActive
                        ? 'border-indigo-600 bg-indigo-50/40 text-slate-900 ring-4 ring-indigo-600/15'
                        : isFilled
                          ? 'border-indigo-300 bg-white text-slate-900'
                          : 'border-slate-200 bg-slate-50/60 text-slate-400'
                    }`}
                >
                  {digit ? (
                    <span>{digit}</span>
                  ) : isActive ? (
                    <span className="h-6 w-0.5 bg-indigo-600 rounded-full animate-caret" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={verifying || otp.length !== OTP_LENGTH}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {verifying ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Verifying code…</span>
            </>
          ) : (
            <span>Verify email address</span>
          )}
        </button>

        <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-sm">
          <span className="text-slate-500">Didn&rsquo;t receive the code?</span>
          <button
            type="button"
            onClick={handleResend}
            disabled={resendCooldown > 0 || resending}
            className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:text-indigo-800 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${resending ? 'animate-spin' : ''}`} aria-hidden="true" />
            {resending
              ? 'Sending…'
              : resendCooldown > 0
                ? `Resend OTP in ${resendCooldown}s`
                : 'Resend OTP'}
          </button>
        </div>
      </form>
    </AuthLayout>
  );
}
