import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, Mail, ShieldCheck } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { PasswordField, TextField } from '../components/FormField.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { isAdminRole } from '../lib/routing.js';
import { isValidEmailFormat, normalizeEmail } from '../lib/emailParser.js';

export default function AdminLoginPage() {
  const navigate = useNavigate();
  const { setUser, logout } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      setError('Enter a valid administrator email address.');
      return;
    }
    if (!password) {
      setError('Password is required.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await api.login(cleanEmail, password);
      if (!isAdminRole(data.user?.role)) {
        await logout();
        setError(
          'Access denied. This sign-in page is restricted to authorized BookBridge administrators.'
        );
        return;
      }

      setUser(data.user);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      heading="Administrator Sign In"
      subheading="Authorized BookBridge reviewers only. All verification decisions and document previews are audit-logged."
      stepIndicator={
        <div className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 border border-orange-200 px-3 py-1 text-xs font-semibold text-orange-800">
          <ShieldCheck className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
          <span>Admin Review Console</span>
        </div>
      }
      footer={
        <Link
          to="/login"
          className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline underline-offset-2"
        >
          &larr; Back to student sign in
        </Link>
      }
    >
      {error && (
        <Alert variant="error" className="mb-5">
          {error}
        </Alert>
      )}

      <form onSubmit={handleSubmit} method="POST" noValidate className="space-y-4">
        <TextField
          id="admin-email"
          name="email"
          type="email"
          label="Administrator email"
          required
          autoComplete="username"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          placeholder="admin@anits.edu.in"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setError('');
          }}
          leftIcon={Mail}
        />

        <PasswordField
          id="admin-password"
          name="password"
          label="Password"
          autoComplete="current-password"
          placeholder="Enter administrator password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError('');
          }}
        />

        <button
          type="submit"
          disabled={submitting}
          className="mt-2 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-navy-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-navy-800 active:bg-slate-950 disabled:opacity-70 transition-all cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Signing in…</span>
            </>
          ) : (
            <span>Sign in to Admin Console</span>
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
