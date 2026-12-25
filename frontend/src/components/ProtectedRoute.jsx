import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { getHomePathForUser } from '../lib/routing.js';
import BrandLogo from './BrandLogo.jsx';

export default function ProtectedRoute({
  children,
  allowedRoles,
  requireApprovedStudent = false,
}) {
  const { user, authLoading } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4 px-4">
        <BrandLogo variant="dark" size="md" />
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
          <span>Verifying your session…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    const isAdminOnly =
      allowedRoles?.length > 0 &&
      allowedRoles.every((r) => r === 'ADMIN' || r === 'SUPER_ADMIN');
    const loginPath = isAdminOnly ? '/admin/login' : '/login';
    return <Navigate to={loginPath} state={{ from: location.pathname }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={getHomePathForUser(user)} replace />;
  }

  if (
    requireApprovedStudent &&
    user.role === 'STUDENT' &&
    user.verificationStatus !== 'APPROVED'
  ) {
    return <Navigate to={getHomePathForUser(user)} replace />;
  }

  return children;
}
