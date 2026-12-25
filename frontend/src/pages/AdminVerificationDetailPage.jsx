import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileWarning,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import BrandLogo from '../components/BrandLogo.jsx';
import Alert from '../components/Alert.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';
import { formatBytes, formatDateTime, STATUS_META } from '../lib/routing.js';

export default function AdminVerificationDetailPage() {
  const { id } = useParams();
  const [detail, setDetail] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [docKind, setDocKind] = useState('primary');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [docBlobUrl, setDocBlobUrl] = useState('');
  const [docBlobMime, setDocBlobMime] = useState('');
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState('');
  const [docReloadTick, setDocReloadTick] = useState(0);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getAdminVerificationDetail(id);
      setDetail(data.verification);
      setAuditLogs(data.auditLogs || []);
      setNotes(data.verification?.adminNotes || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  async function performAction(actionType) {
    setError('');
    setSuccess('');

    if ((actionType === 'reject' || actionType === 'resubmit') && reason.trim().length < 5) {
      setError(
        actionType === 'reject'
          ? 'Please enter a rejection reason (at least 5 characters).'
          : 'Please enter a resubmission reason (at least 5 characters).'
      );
      return;
    }

    setActing(actionType);
    try {
      if (actionType === 'approve') {
        await api.approveVerification(id, notes.trim() || undefined);
        setSuccess('Student application approved and audit-logged.');
      } else if (actionType === 'reject') {
        await api.rejectVerification(id, reason.trim(), notes.trim() || undefined);
        setSuccess('Student application rejected and audit-logged.');
      } else {
        await api.requestResubmission(id, reason.trim(), notes.trim() || undefined);
        setSuccess('Resubmission requested and audit-logged.');
      }
      setReason('');
      await loadDetail();
    } catch (err) {
      setError(err.message);
    } finally {
      setActing('');
    }
  }

  const badge = detail
    ? STATUS_META[detail.verificationStatus] || STATUS_META.UNDER_REVIEW
    : null;

  const isSupporting = docKind === 'supporting' && detail?.hasSupportingDocument;
  const activeMime = isSupporting
    ? detail?.supportingDocumentMimeType
    : detail?.documentMimeType;
  const activeName = isSupporting
    ? detail?.supportingDocumentOriginalName
    : detail?.documentOriginalName;
  const activeDocUrl = getPrivateDocumentUrl(
    `/api/admin/verifications/${encodeURIComponent(id)}/document?kind=${isSupporting ? 'supporting' : 'primary'}`
  );

  const hasDetail = Boolean(detail);

  // Fetch private document with credentials into a same-origin blob URL so PDFs
  // and images always render inside the Admin Dashboard across origins and strict
  // browser framing/cookie policies (while showing real loading/error states).
  useEffect(() => {
    if (!hasDetail) return undefined;
    const controller = new AbortController();
    let createdUrl = '';

    setDocLoading(true);
    setDocError('');
    setDocBlobUrl('');
    setDocBlobMime('');

    fetch(activeDocUrl, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const contentType = res.headers.get('content-type') || '';
          let msg = `Unable to load document (HTTP ${res.status}).`;
          if (contentType.includes('application/json')) {
            const payload = await res.json().catch(() => null);
            if (payload?.error) msg = payload.error;
          }
          throw new Error(msg);
        }
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        setDocBlobUrl(createdUrl);
        setDocBlobMime(blob.type || activeMime || '');
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setDocError(err.message || 'Unable to load verification document.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDocLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [hasDetail, activeDocUrl, activeMime, docReloadTick]);

  const effectiveMime = docBlobMime || activeMime;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-20 bg-navy-900 text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo variant="light" size="sm" />
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-orange-500/20 border border-orange-400/40 px-2.5 py-0.5 text-[11px] font-semibold text-orange-200">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              Manual Review
            </span>
          </div>

          <Link
            to="/admin"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Dashboard
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {loading ? (
          <div className="py-20 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
            Loading verification details…
          </div>
        ) : !detail ? (
          <Alert variant="error">{error || 'Verification application not found.'}</Alert>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  {detail.fullName}
                </h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  {detail.email} &middot; Submitted {formatDateTime(detail.submittedAt)}
                </p>
              </div>
              {badge && (
                <span className={`inline-flex self-start sm:self-center rounded-full border px-3.5 py-1 text-xs font-bold ${badge.classes}`}>
                  {badge.label}
                </span>
              )}
            </div>

            {error && <Alert variant="error">{error}</Alert>}
            {success && <Alert variant="success">{success}</Alert>}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Submitted Details + Decision Controls */}
              <div className="lg:col-span-5 space-y-6">
                <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Submitted Student Details
                  </h2>
                  <p className="text-xs text-slate-500">
                    Manually verify every field below against the uploaded ANITS student ID card.
                  </p>
                  <dl className="divide-y divide-slate-100 text-sm">
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">Full Name</dt>
                      <dd className="font-semibold text-slate-900 text-right">{detail.fullName}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">College Email</dt>
                      <dd className="font-medium text-slate-900 text-right break-all">{detail.email}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">Department</dt>
                      <dd className="font-semibold text-slate-900">{detail.department}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">Admission Year</dt>
                      <dd className="font-semibold text-slate-900 tabular-nums">{detail.admissionYear}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">Student ID Number</dt>
                      <dd className="font-mono font-bold text-indigo-700">{detail.studentIdNumber}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3">
                      <dt className="text-slate-500">Email Verified</dt>
                      <dd className="font-semibold text-emerald-700">
                        {detail.emailVerified ? 'Yes (OTP Verified)' : 'No'}
                      </dd>
                    </div>
                  </dl>

                  {detail.rejectionReason && (
                    <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                      <strong className="block mb-0.5">Last Rejection / Resubmission Reason:</strong>
                      {detail.rejectionReason}
                    </div>
                  )}
                </section>

                {/* Admin Decision Panel */}
                <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Review Decision
                  </h2>

                  <div>
                    <label htmlFor="admin-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                      Internal verification notes (admin-only)
                    </label>
                    <textarea
                      id="admin-notes"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional internal notes recorded in the audit log…"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="decision-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                      Reason (required for Reject or Request Resubmission)
                    </label>
                    <textarea
                      id="decision-reason"
                      rows={2}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. Name or ID number is blurry; please upload a well-lit front photo…"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(acting)}
                      onClick={() => performAction('approve')}
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      {acting === 'approve' ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      Approve Student Account
                    </button>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={Boolean(acting)}
                        onClick={() => performAction('resubmit')}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {acting === 'resubmit' ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <FileWarning className="h-4 w-4" aria-hidden="true" />
                        )}
                        Request Resubmission
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(acting)}
                        onClick={() => performAction('reject')}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {acting === 'reject' ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                        )}
                        Reject Application
                      </button>
                    </div>
                  </div>
                </section>
              </div>

              {/* Right: Private Document Preview + Audit History */}
              <div className="lg:col-span-7 space-y-6">
                <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-900">
                        Private ID Document Preview
                      </h2>
                      <p className="text-xs text-slate-500">
                        {activeName} ({formatBytes(detail.documentSizeBytes)}) &middot; Served via authenticated private stream
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {docBlobUrl && (
                        <a
                          href={docBlobUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          Open
                        </a>
                      )}
                      {detail.hasSupportingDocument && (
                        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => setDocKind('primary')}
                            className={`px-3 py-1 rounded-md cursor-pointer ${
                              docKind === 'primary'
                                ? 'bg-white text-slate-900 shadow-2xs'
                                : 'text-slate-600'
                            }`}
                          >
                            ID Card
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocKind('supporting')}
                            className={`px-3 py-1 rounded-md cursor-pointer ${
                              docKind === 'supporting'
                                ? 'bg-white text-slate-900 shadow-2xs'
                                : 'text-slate-600'
                            }`}
                          >
                            Supporting
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-100 overflow-hidden min-h-[360px] flex items-center justify-center">
                    {docLoading ? (
                      <div className="flex items-center gap-2 text-sm text-slate-600 py-16">
                        <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
                        Loading private document…
                      </div>
                    ) : docError ? (
                      <div className="p-6 text-center space-y-3">
                        <p className="text-sm font-medium text-rose-700">{docError}</p>
                        <button
                          type="button"
                          onClick={() => setDocReloadTick((n) => n + 1)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Retry preview
                        </button>
                      </div>
                    ) : docBlobUrl && effectiveMime === 'application/pdf' ? (
                      <iframe
                        src={docBlobUrl}
                        title="Student Verification PDF"
                        className="w-full h-[520px] bg-white"
                      />
                    ) : docBlobUrl ? (
                      <img
                        src={docBlobUrl}
                        alt={`Submitted ID document for ${detail.fullName}`}
                        className="w-full max-h-[520px] object-contain bg-white"
                      />
                    ) : null}
                  </div>
                </section>

                {/* Application Audit Trail */}
                <section className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
                  <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                    <History className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    Application Audit Trail
                  </h2>
                  {auditLogs.length === 0 ? (
                    <p className="text-sm text-slate-500">No audit entries yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {auditLogs.map((log) => (
                        <li key={log.id} className="py-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold bg-slate-100 text-slate-800 px-2 py-0.5 rounded">
                              {log.action}
                            </span>
                            <span className="text-xs text-slate-500">
                              {formatDateTime(log.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            By <strong>{log.adminName}</strong> &middot; {log.previousStatus || 'NONE'} &rarr; <strong>{log.newStatus}</strong>
                          </p>
                          {log.reason && <p className="text-xs text-slate-700 mt-1">{log.reason}</p>}
                          {log.internalNotes && (
                            <p className="text-xs text-slate-500 mt-0.5">Internal note: {log.internalNotes}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
