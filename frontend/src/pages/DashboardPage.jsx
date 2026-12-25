import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  BookOpen,
  Building2,
  CalendarDays,
  Layers,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  ShieldCheck,
  ArrowLeftRight,
} from 'lucide-react';
import BrandLogo from '../components/BrandLogo.jsx';
import StudentHeader from '../components/StudentHeader.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { getHomePathForUser } from '../lib/routing.js';

const UPCOMING_MODULES = [
  {
    icon: BookOpen,
    title: 'Campus Book Listings',
    description: 'Browse and list textbooks across semesters and departments inside ANITS.',
    phase: 'Coming in Phase 3',
  },
  {
    icon: ArrowLeftRight,
    title: 'Buy, Sell & Exchange',
    description: 'Connect directly with verified classmates for safe on-campus handovers.',
    phase: 'Coming in Phase 4',
  },
  {
    icon: MessageSquare,
    title: 'Student Messaging',
    description: 'Coordinate pickup spots and availability with verified @anits.edu.in peers.',
    phase: 'Coming in Phase 5',
  },
];

export default function DashboardPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [gateChecking, setGateChecking] = useState(true);
  const [gateError, setGateError] = useState('');

  // Enforce backend dual-verification gate on platform entry
  useEffect(() => {
    let active = true;
    async function verifyAccess() {
      try {
        await api.getPlatformOverview();
        if (active) setGateChecking(false);
      } catch (err) {
        if (!active) return;
        if (err.status === 403) {
          const refreshed = await refreshUser();
          navigate(getHomePathForUser(refreshed || user), { replace: true });
          return;
        }
        setGateError(err.message);
        setGateChecking(false);
      }
    }
    verifyAccess();
    return () => {
      active = false;
    };
  }, [navigate, refreshUser, user]);

  if (gateChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4 px-4">
        <BrandLogo variant="dark" size="md" />
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
          <span>Confirming ANITS dual-verification status…</span>
        </div>
      </div>
    );
  }

  const initials = (user?.fullName || 'S')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : '—';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <StudentHeader />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8 animate-fade-up">
        {gateError && <Alert variant="error">{gateError}</Alert>}

        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-navy-900 via-navy-800 to-indigo-950 text-white p-6 sm:p-8 shadow-xl shadow-slate-900/10">
          <div className="absolute inset-0 auth-grid-bg opacity-40 pointer-events-none" aria-hidden="true" />
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-2xl bg-indigo-500/25 border border-indigo-400/30 flex items-center justify-center font-display text-xl sm:text-2xl font-bold text-white shrink-0">
                {initials}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-orange-300">
                  Verified Student Dashboard
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
                  Welcome, {user?.fullName}
                </h1>
                <p className="text-sm text-slate-300 mt-1 flex items-center gap-1.5 break-all">
                  <Mail className="h-3.5 w-3.5 text-indigo-300 shrink-0" aria-hidden="true" />
                  <span>{user?.email}</span>
                </p>
              </div>
            </div>

            <div className="inline-flex self-start sm:self-center items-center gap-2 rounded-xl bg-white/10 border border-white/15 px-4 py-2.5 backdrop-blur-xs">
              <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-300 font-medium">
                  Verification Status
                </p>
                <p className="text-sm font-semibold text-white">Approved &amp; Active</p>
              </div>
            </div>
          </div>
        </section>

        <Alert variant="success" title="Account fully verified">
          Your ANITS student account has been verified successfully via both college email OTP and administrator ID review.
        </Alert>

        <section aria-labelledby="profile-heading">
          <div className="flex items-center justify-between mb-4">
            <h2 id="profile-heading" className="font-display text-lg font-bold text-slate-900">
              Verified Student Profile
            </h2>
            <span className="text-xs font-medium text-slate-500">Joined {memberSince}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
              <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                <Building2 className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">College</p>
              <p className="mt-1 text-sm font-semibold text-slate-900 leading-snug">
                {user?.collegeName}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
              <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                <Layers className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Department</p>
              <p className="mt-1 text-lg font-bold text-slate-900">{user?.department}</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
              <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Admission Year</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {user?.admissionYear}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
              <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
                <BadgeCheck className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Dual Verification</p>
              <p className="mt-1 text-lg font-bold text-emerald-700">Email + ID OK</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="roadmap-heading">
          <h2 id="roadmap-heading" className="font-display text-lg font-bold text-slate-900 mb-4">
            BookBridge Modules
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border-2 border-indigo-200 p-5 flex flex-col justify-between gap-4 shadow-2xs">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="h-9 w-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold">
                    Live Now
                  </span>
                </div>
                <h3 className="font-display text-base font-bold text-slate-900">Campus Book Listings</h3>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  Upload textbooks for free sharing or paid rental with verified ANITS students.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Link
                  to="/books/add"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Book
                </Link>
                <Link
                  to="/books/my-listings"
                  className="flex-1 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  My Listings
                </Link>
              </div>
            </div>

            {UPCOMING_MODULES.slice(1).map(({ icon: Icon, title, description }) => {
              const isMessaging = title === 'Student Messaging';
              const isExchange = title === 'Buy, Sell & Exchange';
              return (
                <div
                  key={title}
                  className="bg-white rounded-2xl border-2 border-indigo-200/80 p-5 flex flex-col justify-between gap-4 shadow-2xs"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold">
                        Live Now
                      </span>
                    </div>
                    <h3 className="font-display text-base font-bold text-slate-900">{title}</h3>
                    <p className="mt-1 text-sm text-slate-600 leading-relaxed">{description}</p>
                  </div>
                  <Link
                    to={isMessaging ? '/messages' : isExchange ? '/books' : '/dashboard'}
                    className="inline-flex items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition-colors"
                  >
                    {isMessaging ? 'Open Messages' : 'Browse Books'}
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
