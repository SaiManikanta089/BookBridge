export function isAdminRole(role) {
  return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export function getHomePathForUser(user) {
  if (!user) return '/login';
  if (isAdminRole(user.role)) return '/admin';

  switch (user.verificationStatus) {
    case 'APPROVED':
      return '/dashboard';
    case 'UNDER_REVIEW':
      return '/verification/pending';
    case 'REJECTED':
      return '/verification/rejected';
    case 'RESUBMISSION_REQUIRED':
      return '/verification/resubmit';
    case 'NOT_SUBMITTED':
    default:
      return '/verification/submit';
  }
}

export function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const STATUS_META = {
  NOT_SUBMITTED: {
    label: 'ID Not Submitted',
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  UNDER_REVIEW: {
    label: 'Under Review',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  APPROVED: {
    label: 'Approved',
    classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  REJECTED: {
    label: 'Rejected',
    classes: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  RESUBMISSION_REQUIRED: {
    label: 'Resubmission Required',
    classes: 'bg-orange-50 text-orange-800 border-orange-200',
  },
};
