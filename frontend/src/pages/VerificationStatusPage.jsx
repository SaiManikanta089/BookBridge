import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldX,
  Upload,
} from 'lucide-react';
import AuthLayout from '../components/AuthLayout.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';
import { formatBytes, formatDateTime, getHomePathForUser } from '../lib/routing.js';

export default function VerificationStatusPage({ view = 'pending' }) {
  const isRejectedView = view === 'rejected';
  const navigate = useNavigate();
  const { user, refreshUser, logout } = useAuth();
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showDoc, setShowDoc] = useState(false);
  const [error, setError] = useState('');

  async function loadStatus(isManual = false) {
    if (isManual) setRefreshing(true);
    setError('');
    try {
      const data = await api.getVerificationStatus();
      const v = data.verification;
      setVerification(v);

      if (!v.submitted) {
        navigate('/verification/submit', { replace: true });
        return;
      }

      if (v.verificationStatus === 'APPROVED') {
        await refreshUser();
        navigate('/dashboard', { replace: true });
        return;
      }

      if (v.verificationStatus === 'RESUBMISSION_REQUIRED') {
        await refreshUser();
        navigate('/verification/resubmit', { replace: true });
        return;
      }

      if (!isRejectedView && v.verificationStatus === 'REJECTED') {
        await refreshUser();
        navigate('/verification/rejected', { replace: true });
        return;
      }

      if (isRejectedView && v.verificationStatus === 'UNDER_REVIEW') {
        await refreshUser();
        navigate('/verification/pending', { replace: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadStatus(false);
  }, []);

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" aria-label="Loading verification status" />
      </div>
    );
  }

  const isPdf = verification?.documentMimeType === 'application/pdf';
  const docUrl = getPrivateDocumentUrl('/api/student-verification/document?kind=primary');

  return (
    <AuthLayout
      heading={
        isRejectedView
          ? 'Verification could not be approved'
          : 'Your student ID is under review'
      }
      subheading={
        isRejectedView
          ? 'An administrator reviewed your submission and was unable to verify it.'
          : 'Step 4 of 4: An authorized administrator will manually verify your details against your uploaded ANITS ID card.'
      }
      stepIndicator={
        <div className="flex items-center gap-1.5 text-[11px] font-semibold">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
          <span className="h-px flex-1 bg-emerald-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
          <span className="h-px flex-1 bg-emerald-200" aria-hidden="true" />
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">✓</span>
          <span className="h-px flex-1 bg-orange-200" aria-hidden="true" />
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-white ${
              isRejectedView ? 'bg-rose-600' : 'bg-orange-500'
            }`}
          >
            4
          </span>
          <span className={isRejectedView ? 'text-rose-700' : 'text-orange-700'}>
            {isRejectedView ? 'Rejected' : 'Review'}
          </span>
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
      {error && (
        <Alert variant="error" className="mb-5">
          {error}
        </Alert>
      )}

      {isRejectedView ? (
        <div className="space-y-5">
          <div className="rounded-2xl bg-rose-50 border border-rose-200 p-5 flex items-start gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <ShieldX className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-rose-900">Application Rejected</p>
              <p className="text-sm text-rose-800 mt-1 leading-relaxed">
                {verification?.rejectionReason ||
                  'Your submitted details could not be matched with your ANITS student ID card.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-700 space-y-1.5">
            <p className="font-semibold text-slate-900">What to do next</p>
            <ul className="list-disc pl-5 space-y-1 text-[13px] text-slate-600">
              <li>Verify that your full name, department, admission year, and student ID match your official ANITS card.</li>
              <li>Contact the BookBridge ANITS verification administrator if you believe this decision was made in error or need your submission reopened for resubmission.</li>
            </ul>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-2xl bg-orange-50/70 border border-orange-200 p-5 flex items-start gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center shrink-0">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-orange-950">
                Your student ID is currently being reviewed.
              </p>
              <p className="text-[13px] text-orange-900/90 mt-1 leading-relaxed">
                Full access to BookBridge unlocks automatically once an authorized administrator approves your ANITS student ID card.
              </p>
            </div>
          </div>
        </div>
      )}

      {verification && (
        <div className="mt-5 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 text-sm">
          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <span className="text-slate-500">Student ID</span>
            <span className="font-mono font-semibold text-slate-900">{verification.studentIdNumber}</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <span className="text-slate-500">Submitted Document</span>
            <span className="text-slate-800 font-medium truncate max-w-[200px]">
              {verification.documentOriginalName}
            </span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <span className="text-slate-500">Size</span>
            <span className="text-slate-700">{formatBytes(verification.documentSizeBytes)}</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-2">
            <span className="text-slate-500">Submitted At</span>
            <span className="text-slate-700">{formatDateTime(verification.submittedAt)}</span>
          </div>
        </div>
      )}

      <div className="mt-4">
        <button
          type="button"
          onClick={() => setShowDoc((prev) => !prev)}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          {showDoc ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          <span>{showDoc ? 'Hide my uploaded ID' : 'Preview my uploaded ID (private)'}</span>
        </button>

        {showDoc && (
          <div className="mt-3 rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
            {isPdf ? (
              <iframe
                src={docUrl}
                title="Submitted Student ID PDF"
                className="w-full h-80 bg-white"
              />
            ) : (
              <img
                src={docUrl}
                alt="Your submitted ANITS student ID card"
                className="w-full max-h-80 object-contain bg-white"
              />
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => loadStatus(true)}
        disabled={refreshing}
        className="mt-5 w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-70 transition-colors cursor-pointer"
      >
        <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{refreshing ? 'Checking status…' : 'Check verification status'}</span>
      </button>

      {verification?.verificationStatus === 'RESUBMISSION_REQUIRED' && (
        <button
          type="button"
          onClick={() => navigate('/verification/resubmit')}
          className="mt-3 w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 transition-colors cursor-pointer"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span>Upload replacement document</span>
        </button>
      )}
    </AuthLayout>
  );
}
