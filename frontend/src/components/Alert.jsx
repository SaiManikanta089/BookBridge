import { AlertCircle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';

const STYLES = {
  error: {
    container: 'bg-rose-50 border-rose-200 text-rose-800',
    icon: AlertCircle,
    iconColor: 'text-rose-600',
    role: 'alert',
  },
  success: {
    container: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    icon: CheckCircle2,
    iconColor: 'text-emerald-600',
    role: 'status',
  },
  warning: {
    container: 'bg-amber-50 border-amber-200 text-amber-900',
    icon: ShieldAlert,
    iconColor: 'text-amber-600',
    role: 'status',
  },
  info: {
    container: 'bg-indigo-50 border-indigo-200 text-indigo-900',
    icon: Info,
    iconColor: 'text-indigo-600',
    role: 'status',
  },
};

export default function Alert({ variant = 'info', title, children, className = '' }) {
  const style = STYLES[variant] || STYLES.info;
  const Icon = style.icon;

  return (
    <div
      role={style.role}
      aria-live={style.role === 'alert' ? 'assertive' : 'polite'}
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm leading-relaxed ${style.container} ${className}`}
    >
      <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${style.iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold mb-0.5">{title}</p>}
        <div className="text-[13.5px]">{children}</div>
      </div>
    </div>
  );
}
