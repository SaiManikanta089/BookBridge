import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, Mail } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { PasswordField, TextField } from '../components/FormField.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { getHomePathForUser } from '../lib/routing.js';
import {
  isAllowedCollegeEmail,
  isValidEmailFormat,
  normalizeEmail,
} from '../lib/emailParser.js';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { config, setUser } = useAuth();
  const allowedDomain = config.allowedDomain || 'anits.edu.in';

  const justVerified = searchParams.get('verified') === '1' || Boolean(location.state?.verified);
  const prefillEmail = location.state?.email || '';

  const [email, setEmail] = useState(prefillEmail);
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState({});
  const [serverError, setServerError] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function getEmailError() {
    if (!touched.email) return '';
    const clean = normalizeEmail(email);
    if (!clean) return 'College email address is required.';
    if (!isValidEmailFormat(clean)) return 'Enter a valid email address.';
    if (!isAllowedCollegeEmail(clean, allowedDomain)) {
      return `Only official @${allowedDomain} college email addresses are allowed.`;
    }
    return '';
  }

  function getPasswordError() {
    if (!touched.password) return '';
    if (!password) return 'Password is required.';
    return '';
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setServerError('');
    setUnverifiedEmail('');
    setTouched({ email: true, password: true });

    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !isValidEmailFormat(cleanEmail) || !isAllowedCollegeEmail(cleanEmail, allowedDomain)) {
      document.getElementById('login-email')?.focus();
      return;
    }
    if (!password) {
      document.getElementById('login-password')?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const data = await api.login(cleanEmail, password);
      setUser(data.user);
      const nextPath = getHomePathForUser(data.user);
      navigate(nextPath, { replace: true });
    } catch (err) {
      if (err.code === 'EMAIL_NOT_VERIFIED') {
        setUnverifiedEmail(err.data?.email || cleanEmail);
      }
      setServerError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      heading="Welcome back"
      subheading={`Sign in with your verified @${allowedDomain} student account.`}
      footer={
        <div className="space-y-2">
          <p>
            New to BookBridge?{' '}
            <Link to="/register" className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline underline-offset-2">
              Register with your ANITS email
            </Link>
          </p>
          <p className="text-xs text-slate-500">
            Verification administrator?{' '}
            <Link to="/admin/login" className="font-medium text-orange-600 hover:text-orange-700 hover:underline underline-offset-2">
              Admin sign in
            </Link>
          </p>
        </div>
      }
    >
      {justVerified && !serverError && (
        <Alert variant="success" title="Email verified successfully" className="mb-5">
          Your ANITS student account is now active. Sign in below to access your dashboard.
        </Alert>
      )}

      {serverError && (
        <Alert variant="error" className="mb-5">
          <p>{serverError}</p>
          {unverifiedEmail && (
            <button
              type="button"
              onClick={() => navigate('/verify-otp', { state: { email: unverifiedEmail } })}
              className="mt-2 inline-flex font-semibold text-rose-800 underline underline-offset-2 hover:text-rose-950 cursor-pointer"
            >
              Verify {unverifiedEmail} now &rarr;
            </button>
          )}
        </Alert>
      )}

      <form onSubmit={handleSubmit} method="POST" noValidate className="space-y-4">
        <TextField
          id="login-email"
          name="email"
          type="email"
          label="ANITS college email"
          required
          autoComplete="username"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          enterKeyHint="next"
          placeholder={`name.25.csm@${allowedDomain}`}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setServerError('');
          }}
          onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
          error={getEmailError()}
          leftIcon={Mail}
        />

        <PasswordField
          id="login-password"
          name="password"
          label="Password"
          autoComplete="current-password"
          enterKeyHint="done"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setServerError('');
          }}
          onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
          error={getPasswordError()}
        />

        <button
          type="submit"
          disabled={submitting}
          className="mt-2 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-70 disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Signing in…</span>
            </>
          ) : (
            <span>Sign in to BookBridge</span>
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
