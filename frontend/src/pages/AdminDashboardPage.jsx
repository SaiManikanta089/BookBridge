import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  History,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import BrandLogo from '../components/BrandLogo.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { formatDateTime, STATUS_META } from '../lib/routing.js';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'UNDER_REVIEW', label: 'Under Review' },
  { value: 'RESUBMISSION_REQUIRED', label: 'Resubmission Required' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
];

export default function AdminDashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState('verifications');
  const [stats, setStats] = useState({
    totalStudents: 0,
    emailVerifiedStudents: 0,
    pendingVerifications: 0,
    approvedStudents: 0,
    rejectedApplications: 0,
    resubmissionRequired: 0,
  });
  const [verifications, setVerifications] = useState([]);
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(false);
  const [error, setError] = useState('');

  const loadVerifications = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const data = await api.getAdminVerifications({
        status: statusFilter,
        search: search.trim(),
        limit: 50,
      });
      setStats(data.stats);
      setVerifications(data.verifications || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    setError('');
    try {
      const data = await api.getAuditLogs({ limit: 50 });
      setLogs(data.logs || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadVerifications();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadVerifications]);

  useEffect(() => {
    if (tab === 'logs') loadLogs();
  }, [tab, loadLogs]);

  async function handleLogout() {
    await logout();
    navigate('/admin/login', { replace: true });
  }

  const statCards = [
    { label: 'Total Students', value: stats.totalStudents, icon: Users, accent: 'text-indigo-600 bg-indigo-50' },
    { label: 'Email Verified', value: stats.emailVerifiedStudents, icon: MailCheck, accent: 'text-blue-600 bg-blue-50' },
    { label: 'Pending IDs', value: stats.pendingVerifications, icon: Clock, accent: 'text-orange-600 bg-orange-50' },
    { label: 'Approved', value: stats.approvedStudents, icon: CheckCircle2, accent: 'text-emerald-600 bg-emerald-50' },
    { label: 'Rejected', value: stats.rejectedApplications, icon: XCircle, accent: 'text-rose-600 bg-rose-50' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-20 bg-navy-900 text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo variant="light" size="sm" />
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-orange-500/20 border border-orange-400/40 px-2.5 py-0.5 text-[11px] font-semibold text-orange-200">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              Admin Console
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden md:inline text-xs text-slate-300">{user?.email}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Student Verification Dashboard
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Manually compare submitted ANITS student details against uploaded ID cards before approving access.
            </p>
          </div>

          <button
            type="button"
            onClick={() => (tab === 'logs' ? loadLogs() : loadVerifications())}
            className="inline-flex self-start sm:self-auto items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        </div>

        {error && <Alert variant="error">{error}</Alert>}

        {/* Overview KPIs */}
        <section aria-label="Verification metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          {statCards.map(({ label, value, icon: Icon, accent }) => (
            <div key={label} className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <div className={`h-8 w-8 rounded-lg flex items-center justify-center mb-2.5 ${accent}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-500">{label}</p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                {value}
              </p>
            </div>
          ))}
        </section>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setTab('verifications')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              tab === 'verifications'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            Verification Requests
            {stats.pendingVerifications > 0 && (
              <span className="rounded-full bg-orange-100 text-orange-800 px-2 py-0.5 text-[11px] font-bold">
                {stats.pendingVerifications}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              tab === 'logs'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="h-4 w-4" aria-hidden="true" />
            Audit Logs
          </button>
        </div>

        {tab === 'verifications' ? (
          <section className="space-y-4">
            {/* Search & Filters */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-4 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by student name, email, or student ID…"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by verification status"
                className="min-h-[44px] sm:w-56 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Table */}
            <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-2xs">
              {loading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
                  Loading verification requests…
                </div>
              ) : verifications.length === 0 ? (
                <div className="py-16 text-center px-4">
                  <p className="font-semibold text-slate-800">No verification requests found</p>
                  <p className="text-sm text-slate-500 mt-1">
                    {search || statusFilter
                      ? 'Try clearing your search or changing the status filter.'
                      : 'Submitted ANITS student ID applications will appear here.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <th className="py-3.5 px-4">Student</th>
                        <th className="py-3.5 px-4">Student ID</th>
                        <th className="py-3.5 px-4">Dept / Year</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4">Submitted</th>
                        <th className="py-3.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {verifications.map((item) => {
                        const badge = STATUS_META[item.verificationStatus] || STATUS_META.UNDER_REVIEW;
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3.5 px-4">
                              <p className="font-semibold text-slate-900">{item.fullName}</p>
                              <p className="text-xs text-slate-500">{item.email}</p>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-800">
                              {item.studentIdNumber}
                            </td>
                            <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                              {item.department} &middot; {item.admissionYear}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${badge.classes}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                              {formatDateTime(item.submittedAt)}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <Link
                                to={`/admin/verifications/${item.id}`}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition-colors whitespace-nowrap"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                Review
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        ) : (
          <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-2xs">
            {logsLoading ? (
              <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
                Loading audit logs…
              </div>
            ) : logs.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                No audit log entries recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="py-3.5 px-4">Timestamp</th>
                      <th className="py-3.5 px-4">Action</th>
                      <th className="py-3.5 px-4">Student</th>
                      <th className="py-3.5 px-4">Transition</th>
                      <th className="py-3.5 px-4">Actor</th>
                      <th className="py-3.5 px-4">Reason / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-xs font-semibold text-slate-900">{log.studentName}</p>
                          <p className="text-[11px] font-mono text-slate-500">{log.studentIdNumber}</p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {log.previousStatus || '—'} &rarr; <strong>{log.newStatus}</strong>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {log.adminName}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                          {log.reason && <p>{log.reason}</p>}
                          {log.internalNotes && (
                            <p className="text-slate-400 mt-0.5">Note: {log.internalNotes}</p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
