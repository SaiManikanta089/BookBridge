import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2,
  Check,
  GraduationCap,
  Loader2,
  Mail,
  Sparkles,
  User,
} from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { PasswordField, TextField } from '../components/FormField.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import {
  evaluatePasswordRules,
  isAllowedCollegeEmail,
  isValidEmailFormat,
  normalizeEmail,
  parseAnitsEmailMetadata,
} from '../lib/emailParser.js';

const PENDING_VERIFICATION_KEY = 'bookbridge_pending_verification';

export default function RegisterPage() {
  const navigate = useNavigate();
  const { config } = useAuth();
  const allowedDomain = config.allowedDomain || 'anits.edu.in';
  const configuredDepts = config.departmentCodes || [];
  const maxYear = new Date().getFullYear() + 1;

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    department: '',
    admissionYear: '',
    password: '',
    confirmPassword: '',
  });
  const [detected, setDetected] = useState({ department: false, admissionYear: false });
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const passwordRules = useMemo(() => evaluatePasswordRules(form.password), [form.password]);
  const allPasswordRulesMet = passwordRules.every((r) => r.met);

  function validateField(name, value, nextForm = form) {
    switch (name) {
      case 'fullName':
        if (!value.trim()) return 'Full name is required.';
        if (value.trim().length < 2) return 'Enter at least 2 characters.';
        return '';
      case 'email': {
        const clean = normalizeEmail(value);
        if (!clean) return 'College email address is required.';
        if (!isValidEmailFormat(clean)) return 'Enter a valid email address.';
        if (!isAllowedCollegeEmail(clean, allowedDomain)) {
          return `Only official @${allowedDomain} email addresses are allowed.`;
        }
        return '';
      }
      case 'department': {
        const clean = value.trim().toUpperCase();
        if (!clean) return 'Department code is required.';
        if (clean.length < 2) return 'Enter a valid department code.';
        if (configuredDepts.length > 0 && !configuredDepts.includes(clean)) {
          return `Select a configured department code: ${configuredDepts.join(', ')}.`;
        }
        return '';
      }
      case 'admissionYear': {
        if (!String(value).trim()) return 'Admission year is required.';
        const yr = Number(value);
        if (!Number.isInteger(yr) || yr < 2000 || yr > maxYear) {
          return `Enter a valid 4-digit year between 2000 and ${maxYear}.`;
        }
        return '';
      }
      case 'password':
        if (!value) return 'Password is required.';
        if (!evaluatePasswordRules(value).every((r) => r.met)) {
          return 'Password does not meet all requirements listed above.';
        }
        return '';
      case 'confirmPassword':
        if (!value) return 'Please confirm your password.';
        if (value !== nextForm.password) return 'Passwords do not match.';
        return '';
      default:
        return '';
    }
  }

  function getFieldError(name) {
    if (serverErrors[name]) return serverErrors[name];
    if (!touched[name]) return '';
    return validateField(name, form[name]);
  }

  function handleChange(e) {
    const { name, value } = e.target;
    setFormError('');
    setServerErrors((prev) => ({ ...prev, [name]: undefined }));

    if (name === 'email') {
      const meta = parseAnitsEmailMetadata(value, allowedDomain);
      setForm((prev) => {
        const next = { ...prev, email: value };
        const nextDetected = { ...detected };

        if (meta.detected) {
          // Auto-fill when empty or previously auto-detected so user edits are respected
          if (!prev.department || detected.department) {
            next.department = meta.department;
            nextDetected.department = true;
          }
          if (!prev.admissionYear || detected.admissionYear) {
            next.admissionYear = String(meta.admissionYear);
            nextDetected.admissionYear = true;
          }
          setDetected(nextDetected);
        } else if (detected.department || detected.admissionYear) {
          setDetected({ department: false, admissionYear: false });
        }

        return next;
      });
      return;
    }

    if (name === 'department') {
      setDetected((prev) => ({ ...prev, department: false }));
      setForm((prev) => ({ ...prev, department: value.toUpperCase() }));
      return;
    }

    if (name === 'admissionYear') {
      setDetected((prev) => ({ ...prev, admissionYear: false }));
      setForm((prev) => ({ ...prev, admissionYear: value }));
      return;
    }

    setForm((prev) => ({ ...prev, [name]: value }));
  }

  function handleBlur(e) {
    const { name } = e.target;
    setTouched((prev) => ({ ...prev, [name]: true }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    setServerErrors({});

    const fields = ['fullName', 'email', 'department', 'admissionYear', 'password', 'confirmPassword'];
    const allTouched = {};
    let firstInvalidId = null;
    for (const key of fields) {
      allTouched[key] = true;
      const err = validateField(key, form[key]);
      if (err && !firstInvalidId) {
        firstInvalidId = key;
      }
    }
    setTouched(allTouched);

    if (firstInvalidId) {
      document.getElementById(firstInvalidId)?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        fullName: form.fullName.trim(),
        email: normalizeEmail(form.email),
        department: form.department.trim().toUpperCase(),
        admissionYear: Number(form.admissionYear),
        password: form.password,
        confirmPassword: form.confirmPassword,
      };

      const data = await api.register(payload);

      const pendingState = {
        email: data.email || payload.email,
        expiresAt: data.expiresAt || new Date(Date.now() + (config.otpExpiryMinutes || 5) * 60_000).toISOString(),
        resendCooldownSeconds: data.resendCooldownSeconds || config.otpResendCooldownSeconds || 60,
        issuedAt: Date.now(),
      };
      sessionStorage.setItem(PENDING_VERIFICATION_KEY, JSON.stringify(pendingState));

      navigate('/verify-otp', { state: pendingState, replace: true });
    } catch (err) {
      if (err.fieldErrors) {
        setServerErrors(err.fieldErrors);
        const firstKey = Object.keys(err.fieldErrors)[0];
        if (firstKey) document.getElementById(firstKey)?.focus();
      }
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      heading="Create your student account"
      subheading={`Register exclusively with your official @${allowedDomain} college email address.`}
      stepIndicator={
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700" aria-label="Step 1 of 2: Account details">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white text-[11px]">
            1
          </span>
          <span>Account Details</span>
          <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-400 text-[11px]">
            2
          </span>
          <span className="text-slate-400 font-medium">Verify OTP</span>
        </div>
      }
      footer={
        <>
          Already have a verified account?{' '}
          <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      {config.smtpConfigured === false && (
        <Alert variant="warning" title="Email delivery not configured" className="mb-5">
          SMTP credentials are not yet set in <code>backend/.env</code>. Registration requires a configured SMTP server to send your 6-digit verification code.
        </Alert>
      )}

      {formError && (
        <Alert variant="error" className="mb-5">
          {formError}
        </Alert>
      )}

      <form onSubmit={handleSubmit} method="POST" noValidate className="space-y-4">
        <TextField
          id="fullName"
          name="fullName"
          label="Full name"
          required
          autoComplete="name"
          enterKeyHint="next"
          placeholder="e.g. Korada Sai Manikanta"
          value={form.fullName}
          onChange={handleChange}
          onBlur={handleBlur}
          error={getFieldError('fullName')}
          leftIcon={User}
        />

        <TextField
          id="email"
          name="email"
          type="email"
          label="College email address"
          required
          autoComplete="username"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          enterKeyHint="next"
          hint={`Must end with @${allowedDomain} (personal Gmail/Yahoo/Outlook emails are rejected).`}
          placeholder={`name.25.csm@${allowedDomain}`}
          value={form.email}
          onChange={handleChange}
          onBlur={handleBlur}
          error={getFieldError('email')}
          leftIcon={Mail}
        />

        {(detected.department || detected.admissionYear) && (
          <div className="flex items-start gap-2.5 rounded-xl bg-indigo-50/80 border border-indigo-100 px-3.5 py-2.5 text-xs text-indigo-900">
            <Sparkles className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Detected from your email: <strong>{form.department}</strong> &middot;{' '}
              <strong>{form.admissionYear}</strong>. Please confirm or edit these fields below.
            </span>
          </div>
        )}

        <TextField
          id="collegeName"
          name="collegeName"
          label="College name"
          value={config.collegeName}
          readOnly
          leftIcon={Building2}
          rightBadge={
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              <GraduationCap className="h-3 w-3" aria-hidden="true" />
              Verified Domain
            </span>
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {configuredDepts.length > 0 ? (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="department" className="block text-sm font-medium text-slate-800">
                  Department<span className="text-rose-500 ml-0.5" aria-hidden="true">*</span>
                </label>
                {detected.department && (
                  <span className="text-[11px] font-medium text-indigo-600">Detected</span>
                )}
              </div>
              <select
                id="department"
                name="department"
                value={form.department}
                onChange={handleChange}
                onBlur={handleBlur}
                required
                aria-invalid={getFieldError('department') ? 'true' : 'false'}
                className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 transition-colors shadow-2xs
                  ${getFieldError('department')
                    ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
                    : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
                  }`}
              >
                <option value="">Select department</option>
                {configuredDepts.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              {getFieldError('department') && (
                <p className="mt-1.5 text-[13px] font-medium text-rose-600">
                  {getFieldError('department')}
                </p>
              )}
            </div>
          ) : (
            <TextField
              id="department"
              name="department"
              label="Department code"
              required
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="e.g. CSM"
              maxLength={100}
              value={form.department}
              onChange={handleChange}
              onBlur={handleBlur}
              error={getFieldError('department')}
              rightBadge={
                detected.department && (
                  <span className="text-[11px] font-medium text-indigo-600">Auto-filled</span>
                )
              }
            />
          )}

          <TextField
            id="admissionYear"
            name="admissionYear"
            type="text"
            inputMode="numeric"
            label="Admission year"
            required
            enterKeyHint="next"
            placeholder="e.g. 2025"
            maxLength={4}
            value={form.admissionYear}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
              handleChange({ target: { name: 'admissionYear', value: digits } });
            }}
            onBlur={handleBlur}
            error={getFieldError('admissionYear')}
            rightBadge={
              detected.admissionYear && (
                <span className="text-[11px] font-medium text-indigo-600">Auto-filled</span>
              )
            }
          />
        </div>

        <PasswordField
          id="password"
          name="password"
          label="Password"
          autoComplete="new-password"
          enterKeyHint="next"
          placeholder="Create a strong password"
          value={form.password}
          onChange={handleChange}
          onBlur={handleBlur}
          error={getFieldError('password')}
          childrenAboveInput={
            <ul
              id="password-rules"
              className={`mb-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-xs ${
                allPasswordRulesMet ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              {passwordRules.map((rule) => (
                <li key={rule.id} className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-full shrink-0 ${
                      rule.met
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-100 text-slate-400'
                    }`}
                    aria-hidden="true"
                  >
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                  <span className={rule.met ? 'text-emerald-700 font-medium' : ''}>
                    {rule.label}
                  </span>
                </li>
              ))}
            </ul>
          }
        />

        <PasswordField
          id="confirmPassword"
          name="confirmPassword"
          label="Confirm password"
          autoComplete="new-password"
          enterKeyHint="done"
          placeholder="Re-enter your password"
          value={form.confirmPassword}
          onChange={handleChange}
          onBlur={handleBlur}
          error={getFieldError('confirmPassword')}
        />

        <button
          type="submit"
          disabled={submitting}
          className="mt-2 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-70 disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Creating account & sending OTP…</span>
            </>
          ) : (
            <span>Create account & send verification code</span>
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
