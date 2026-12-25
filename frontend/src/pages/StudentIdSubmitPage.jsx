import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IdCard, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import DocumentUploadDropzone from '../components/DocumentUploadDropzone.jsx';
import { TextField } from '../components/FormField.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { getHomePathForUser } from '../lib/routing.js';

export default function StudentIdSubmitPage({ mode = 'submit' }) {
  const isResubmit = mode === 'resubmit';
  const navigate = useNavigate();
  const { user, config, refreshUser, logout } = useAuth();

  const [loadingStatus, setLoadingStatus] = useState(isResubmit);
  const [previousReason, setPreviousReason] = useState('');
  const [studentIdNumber, setStudentIdNumber] = useState('');
  const [idDocument, setIdDocument] = useState(null);
  const [supportingDocument, setSupportingDocument] = useState(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const maxUploadBytes = config.maxUploadBytes || 5 * 1024 * 1024;
  const retentionDays = config.retentionDays || 365;

  useEffect(() => {
    let active = true;

    async function checkCurrentStatus() {
      try {
        const res = await api.getVerificationStatus();
        if (!active) return;
        const v = res.verification;

        if (!isResubmit && v.submitted) {
          await refreshUser();
          if (v.verificationStatus === 'APPROVED') navigate('/dashboard', { replace: true });
          else if (v.verificationStatus === 'UNDER_REVIEW') navigate('/verification/pending', { replace: true });
          else if (v.verificationStatus === 'REJECTED') navigate('/verification/rejected', { replace: true });
          else if (v.verificationStatus === 'RESUBMISSION_REQUIRED') navigate('/verification/resubmit', { replace: true });
          return;
        }

        if (isResubmit) {
          if (!v.submitted) {
            navigate('/verification/submit', { replace: true });
            return;
          }
          if (v.verificationStatus !== 'RESUBMISSION_REQUIRED') {
            await refreshUser();
            navigate(getHomePathForUser({ ...user, verificationStatus: v.verificationStatus }), { replace: true });
            return;
          }
          setStudentIdNumber(v.studentIdNumber || '');
          setPreviousReason(v.rejectionReason || '');
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoadingStatus(false);
      }
    }

    checkCurrentStatus();
    return () => {
      active = false;
    };
  }, [isResubmit, navigate, refreshUser, user]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setFieldErrors({});

    const nextFieldErrors = {};
    if (!studentIdNumber.trim() || studentIdNumber.trim().length < 3) {
      nextFieldErrors.studentIdNumber = 'Enter your valid ANITS student ID number.';
    }
    if (!idDocument) {
      nextFieldErrors.idDocument = 'Please upload the front side of your ANITS student ID card.';
    }
    if (!consentAccepted) {
      nextFieldErrors.consentAccepted =
        'Please confirm consent for private storage and manual verification.';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError('Please complete all required fields before submitting.');
      return;
    }

    const formData = new FormData();
    formData.append('studentIdNumber', studentIdNumber.trim());
    formData.append('idDocument', idDocument);
    if (supportingDocument) {
      formData.append('supportingDocument', supportingDocument);
    }
    formData.append('consentAccepted', 'true');

    setSubmitting(true);
    try {
      if (isResubmit) {
        await api.resubmitVerification(formData);
      } else {
        await api.submitVerification(formData);
      }
      await refreshUser();
      navigate('/verification/pending', { replace: true });
    } catch (err) {
      if (err.fieldErrors) setFieldErrors(err.fieldErrors);
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  if (loadingStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" aria-label="Loading verification form" />
      </div>
    );
  }

  return (
    <AuthLayout
      heading={isResubmit ? 'Upload replacement student ID' : 'Verify your ANITS student ID'}
      subheading={
        isResubmit
          ? 'An administrator requested a new document. Upload a clear replacement to continue review.'
          : 'Step 3 of 4: Upload your official college ID card for manual review by a BookBridge administrator.'
      }
      stepIndicator={
        <div className="flex items-center gap-1.5 text-[11px] font-semibold" aria-label="Step 3 of 4: Student ID Verification">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
          <span className="text-emerald-700 hidden sm:inline">Register</span>
          <span className="h-px flex-1 bg-emerald-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
          <span className="text-emerald-700 hidden sm:inline">Email OTP</span>
          <span className="h-px flex-1 bg-indigo-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white">3</span>
          <span className="text-indigo-700">ID Card</span>
          <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-400">4</span>
          <span className="text-slate-400 hidden sm:inline">Review</span>
        </div>
      }
      footer={
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out ({user?.email})
        </button>
      }
    >
      {isResubmit && previousReason && (
        <Alert variant="warning" title="Admin requested a new document" className="mb-5">
          {previousReason}
        </Alert>
      )}

      {error && (
        <Alert variant="error" className="mb-5">
          {error}
        </Alert>
      )}

      <div className="mb-5 rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-600 space-y-1">
        <p>
          <span className="font-semibold text-slate-800">Reviewing as:</span> {user?.fullName} ({user?.department}, {user?.admissionYear})
        </p>
        <p>
          <span className="font-semibold text-slate-800">Email:</span> {user?.email}
        </p>
      </div>

      <form onSubmit={handleSubmit} method="POST" noValidate className="space-y-5">
        <TextField
          id="studentIdNumber"
          name="studentIdNumber"
          label="Student ID / Roll number"
          required
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="Enter your official ANITS ID number"
          hint="Make sure this matches the exact ID number printed on your card."
          value={studentIdNumber}
          onChange={(e) => {
            setStudentIdNumber(e.target.value);
            setFieldErrors((prev) => ({ ...prev, studentIdNumber: undefined }));
          }}
          error={fieldErrors.studentIdNumber}
          leftIcon={IdCard}
        />

        <DocumentUploadDropzone
          id="idDocument"
          label="Front side of ANITS student ID card"
          hint="Ensure your name, photo, department, and ID number are clearly legible."
          required
          file={idDocument}
          onSelectFile={(file) => {
            setIdDocument(file);
            setFieldErrors((prev) => ({ ...prev, idDocument: undefined }));
          }}
          error={fieldErrors.idDocument}
          maxBytes={maxUploadBytes}
        />

        <DocumentUploadDropzone
          id="supportingDocument"
          label="Additional supporting document"
          hint="Only upload if requested by an administrator (e.g. fee receipt or admission slip)."
          required={false}
          file={supportingDocument}
          onSelectFile={setSupportingDocument}
          maxBytes={maxUploadBytes}
        />

        <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-3.5 space-y-2.5">
          <div className="flex items-start gap-2 text-xs text-indigo-900 leading-relaxed">
            <ShieldCheck className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Private Storage &amp; Retention:</strong> Documents are stored privately (never publicly accessible) and viewed only by you and authorized BookBridge administrators for manual verification. Unapproved/stale records are retained up to {retentionDays} days per policy.
            </span>
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              id="consentAccepted"
              checked={consentAccepted}
              onChange={(e) => {
                setConsentAccepted(e.target.checked);
                setFieldErrors((prev) => ({ ...prev, consentAccepted: undefined }));
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs font-medium text-slate-800 leading-snug">
              I confirm this ID belongs to me and consent to private storage and manual verification by an authorized BookBridge administrator.
            </span>
          </label>
          {fieldErrors.consentAccepted && (
            <p className="text-xs font-medium text-rose-600">{fieldErrors.consentAccepted}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-70 disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Uploading securely for review…</span>
            </>
          ) : (
            <span>{isResubmit ? 'Submit replacement document' : 'Submit ID for admin review'}</span>
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
