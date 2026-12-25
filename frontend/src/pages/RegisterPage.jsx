import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Building2,
  Check,
  GraduationCap,
  Loader2,
  Lock,
  Mail,
  Pencil,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { PasswordField, TextField } from '../components/FormField.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import {
  STUDENT_NAME_ERROR,
  evaluatePasswordRules,
  isValidStudentName,
  normalizeStudentName,
  parseAnitsStudentEmail,
} from '../lib/emailParser.js';

const PENDING_VERIFICATION_KEY = 'bookbridge_pending_verification';

const EMPTY_DETECTED = {
  valid: false,
  studentName: '',
  department: '',
  departmentName: '',
  admissionYear: '',
};

export default function RegisterPage() {
  const navigate = useNavigate();
  const { config } = useAuth();
  const allowedDomain = config.allowedDomain || 'anits.edu.in';
  const configuredDepts = config.departmentCodes || [];

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    department: '',
    admissionYear: '',
    password: '',
    confirmPassword: '',
  });
  const [detected, setDetected] = useState(EMPTY_DETECTED);
  const [nameEditable, setNameEditable] = useState(false);
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const passwordRules = useMemo(() => evaluatePasswordRules(form.password), [form.password]);
  const allPasswordRulesMet = passwordRules.every((r) => r.met);

  function validateField(name, value, nextForm = form) {
    switch (name) {
      case 'email': {
        const parsed = parseAnitsStudentEmail(value, allowedDomain, configuredDepts);
        return parsed.valid ? '' : parsed.error;
      }
      case 'fullName': {
        if (!value && !detected.valid) {
          return 'Enter your official ANITS college email above to auto-fill your name.';
        }
        if (!isValidStudentName(value)) return STUDENT_NAME_ERROR;
        return '';
      }
      case 'department': {
        if (!value) {
          return 'Auto-filled from your ANITS college email.';
        }
        return '';
      }
      case 'admissionYear': {
        if (!String(value).trim()) {
          return 'Auto-filled from your ANITS college email.';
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
      const parsed = parseAnitsStudentEmail(value, allowedDomain, configuredDepts);
      setServerErrors((prev) => ({
        ...prev,
        email: undefined,
        fullName: undefined,
        department: undefined,
        admissionYear: undefined,
      }));

      if (parsed.valid) {
        setDetected({
          valid: true,
          studentName: parsed.studentName,
          department: parsed.department,
          departmentName: parsed.departmentName,
          admissionYear: String(parsed.admissionYear),
        });
        setNameEditable(false);
        setForm((prev) => ({
          ...prev,
          email: value,
          fullName: parsed.studentName,
          department: parsed.department,
          admissionYear: String(parsed.admissionYear),
        }));
      } else {
        setDetected(EMPTY_DETECTED);
        setNameEditable(false);
        setForm((prev) => ({
          ...prev,
          email: value,
          fullName: '',
          department: '',
          admissionYear: '',
        }));
      }
      return;
    }

    if (name === 'fullName') {
      if (!nameEditable) return;
      setForm((prev) => ({ ...prev, fullName: value }));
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

    const parsedEmail = parseAnitsStudentEmail(form.email, allowedDomain, configuredDepts);
    const fields = ['email', 'fullName', 'department', 'admissionYear', 'password', 'confirmPassword'];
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

    if (!parsedEmail.valid) {
      document.getElementById('email')?.focus();
      return;
    }

    if (firstInvalidId) {
      document.getElementById(firstInvalidId)?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        fullName: normalizeStudentName(form.fullName || parsedEmail.studentName),
        email: parsedEmail.email,
        department: parsedEmail.department,
        admissionYear: parsedEmail.admissionYear,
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

  const autoFilledBadge = (
    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
      Auto-filled
    </span>
  );

  return (
    <AuthLayout
      heading="Create your student account"
      subheading={`Enter your official @${allowedDomain} college email to automatically fill your student details.`}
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
          Email delivery credentials are not yet configured on the server. Registration requires an active email service to send your 6-digit verification code.
        </Alert>
      )}

      {formError && (
        <Alert variant="error" className="mb-5">
          {formError}
        </Alert>
      )}

      <form onSubmit={handleSubmit} method="POST" noValidate className="space-y-4">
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
          hint={`Format: name.yy.dept@${allowedDomain} (e.g. koradasaimanikanta.25.csm@${allowedDomain}). Personal emails are rejected.`}
          placeholder={`koradasaimanikanta.25.csm@${allowedDomain}`}
          value={form.email}
          onChange={handleChange}
          onBlur={handleBlur}
          error={getFieldError('email')}
          leftIcon={Mail}
        />

        {detected.valid && (
          <div className="rounded-xl bg-indigo-50/80 border border-indigo-100 px-3.5 py-3 text-xs text-indigo-950 space-y-1.5">
            <div className="flex items-start gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold text-indigo-900">
                  Details extracted from your ANITS email
                </p>
                <p className="text-indigo-800">
                  Name: <strong>{detected.studentName}</strong> &middot; Department:{' '}
                  <strong>{detected.department}</strong> &middot; Admission year:{' '}
                  <strong>{detected.admissionYear}</strong>
                </p>
              </div>
            </div>
            <p className="flex items-start gap-1.5 text-[11px] text-slate-600 pl-6">
              <ShieldCheck className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Extracted details are provisional only and locked to prevent accidental edits. Manual admin ID verification remains authoritative.
              </span>
            </p>
          </div>
        )}

        <TextField
          id="fullName"
          name="fullName"
          label="Student name"
          required
          autoComplete="name"
          enterKeyHint="next"
          placeholder={`Auto-filled from your @${allowedDomain} email`}
          value={form.fullName}
          onChange={handleChange}
          onBlur={handleBlur}
          readOnly={!nameEditable}
          error={getFieldError('fullName')}
          leftIcon={User}
          hint={
            detected.valid && !nameEditable
              ? 'Read-only to match your email. Click Edit only if you need spacing or capitalization to match your ID card.'
              : undefined
          }
          rightBadge={
            detected.valid ? (
              <div className="flex items-center gap-1.5">
                {!nameEditable && autoFilledBadge}
                <button
                  type="button"
                  onClick={() => setNameEditable((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer"
                >
                  <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
                  {nameEditable ? 'Lock' : 'Edit'}
                </button>
              </div>
            ) : (
              autoFilledBadge
            )
          }
        />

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
          <TextField
            id="department"
            name="department"
            label="Department"
            required
            readOnly
            placeholder="Auto-filled (e.g. CSM)"
            value={form.department}
            onChange={() => {}}
            onBlur={handleBlur}
            error={getFieldError('department')}
            hint={detected.departmentName || undefined}
            rightBadge={autoFilledBadge}
          />

          <TextField
            id="admissionYear"
            name="admissionYear"
            type="text"
            inputMode="numeric"
            label="Admission year"
            required
            readOnly
            placeholder="Auto-filled (e.g. 2025)"
            maxLength={4}
            value={form.admissionYear}
            onChange={() => {}}
            onBlur={handleBlur}
            error={getFieldError('admissionYear')}
            rightBadge={autoFilledBadge}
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
