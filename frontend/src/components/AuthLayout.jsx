import { AlertCircle, CheckCircle2, ShieldCheck, GraduationCap, KeyRound, MailCheck } from 'lucide-react';
import BrandLogo from './BrandLogo.jsx';

const HIGHLIGHTS = [
  {
    icon: ShieldCheck,
    title: 'ANITS-Only Community',
    description: 'Verified strictly with official @anits.edu.in college email addresses.',
  },
  {
    icon: MailCheck,
    title: 'One-Time Code Verification',
    description: 'Every account activates via a cryptographically secure, expiring 6-digit OTP.',
  },
  {
    icon: KeyRound,
    title: 'Protected Sessions',
    description: 'bcrypt password hashing, hashed OTPs, rate limiting, and HttpOnly JWT cookies.',
  },
];

export default function AuthLayout({ children, heading, subheading, footer, stepIndicator }) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Brand Panel (Desktop) */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[42%] relative overflow-hidden bg-navy-900 text-white flex-col justify-between p-10 xl:p-14 shrink-0">
        <div className="absolute inset-0 auth-grid-bg opacity-60 pointer-events-none" aria-hidden="true" />
        <div
          className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-indigo-600/25 blur-3xl pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute -bottom-32 -left-24 w-96 h-96 rounded-full bg-blue-500/20 blur-3xl pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative z-10">
          <BrandLogo variant="light" size="lg" />
        </div>

        <div className="relative z-10 my-12 space-y-8">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/15 px-3.5 py-1.5 text-xs font-medium text-indigo-100 backdrop-blur-xs">
            <GraduationCap className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
            <span>Phase 1 &middot; Verified Student Access</span>
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-3xl xl:text-4xl font-bold tracking-tight leading-[1.15] text-white">
              Your campus network starts with a verified student identity.
            </h2>
            <p className="text-slate-300 text-base leading-relaxed max-w-md">
              Built exclusively for students of{' '}
              <span className="text-white font-medium">
                Anil Neerukonda Institute of Technology and Sciences (ANITS)
              </span>
              .
            </p>
          </div>

          <ul className="space-y-4 pt-2">
            {HIGHLIGHTS.map(({ icon: Icon, title, description }) => (
              <li key={title} className="flex items-start gap-3.5">
                <div className="h-9 w-9 rounded-lg bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center shrink-0 mt-0.5">
                  <Icon className="h-4 w-4 text-indigo-300" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">{title}</p>
                  <p className="text-sm text-slate-300/90 leading-snug mt-0.5">{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 pt-6 border-t border-white/10 flex items-center justify-between text-xs text-slate-400">
          <span>&copy; {new Date().getFullYear()} BookBridge</span>
          <span className="text-indigo-200/80 font-mono">@anits.edu.in only</span>
        </div>
      </aside>

      {/* Right Form Panel */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:px-8 lg:px-12 xl:px-16">
        <div className="w-full max-w-[460px] animate-fade-up">
          {/* Mobile Brand Header */}
          <div className="flex flex-col items-center text-center mb-7 lg:hidden">
            <BrandLogo variant="dark" size="md" />
            <p className="mt-2.5 text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <GraduationCap className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
              Exclusively for ANITS Students (@anits.edu.in)
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/[0.04] p-6 sm:p-8">
            {stepIndicator && <div className="mb-5">{stepIndicator}</div>}

            <header className="mb-6">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                {heading}
              </h1>
              {subheading && (
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                  {subheading}
                </p>
              )}
            </header>

            {children}
          </div>

          {footer && (
            <div className="mt-6 text-center text-sm text-slate-600">{footer}</div>
          )}
        </div>
      </main>
    </div>
  );
}

export function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium text-rose-600">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function FieldSuccess({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium text-emerald-700">
      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
