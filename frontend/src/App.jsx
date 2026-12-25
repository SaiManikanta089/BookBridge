import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { SocketProvider } from './context/SocketContext.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { getHomePathForUser, isAdminRole } from './lib/routing.js';
import RegisterPage from './pages/RegisterPage.jsx';
import VerifyOtpPage from './pages/VerifyOtpPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import StudentIdSubmitPage from './pages/StudentIdSubmitPage.jsx';
import VerificationStatusPage from './pages/VerificationStatusPage.jsx';
import AdminLoginPage from './pages/AdminLoginPage.jsx';
import AdminDashboardPage from './pages/AdminDashboardPage.jsx';
import AdminVerificationDetailPage from './pages/AdminVerificationDetailPage.jsx';
import AddBookPage from './pages/AddBookPage.jsx';
import MyBooksPage from './pages/MyBooksPage.jsx';
import BrowseBooksPage from './pages/BrowseBooksPage.jsx';
import MessagesPage from './pages/MessagesPage.jsx';

function HomeRedirect() {
  const { user, authLoading } = useAuth();
  if (authLoading) return null;
  return <Navigate to={getHomePathForUser(user)} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <SocketProvider>
        <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomeRedirect />} />

          {/* Public Student Auth Routes */}
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-otp" element={<VerifyOtpPage />} />
          <Route path="/login" element={<LoginPage />} />

          {/* Student ID Verification Workflow Routes (require email-verified STUDENT) */}
          <Route
            path="/verification/submit"
            element={
              <ProtectedRoute allowedRoles={['STUDENT']}>
                <StudentIdSubmitPage mode="submit" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/verification/resubmit"
            element={
              <ProtectedRoute allowedRoles={['STUDENT']}>
                <StudentIdSubmitPage mode="resubmit" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/verification/pending"
            element={
              <ProtectedRoute allowedRoles={['STUDENT']}>
                <VerificationStatusPage view="pending" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/verification/rejected"
            element={
              <ProtectedRoute allowedRoles={['STUDENT']}>
                <VerificationStatusPage view="rejected" />
              </ProtectedRoute>
            }
          />

          {/* Main BookBridge Platform (requires APPROVED student or ADMIN) */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute requireApprovedStudent>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/books/add"
            element={
              <ProtectedRoute requireApprovedStudent>
                <AddBookPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/books/my-listings"
            element={
              <ProtectedRoute requireApprovedStudent>
                <MyBooksPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/books"
            element={
              <ProtectedRoute requireApprovedStudent>
                <BrowseBooksPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/books/:id/edit"
            element={
              <ProtectedRoute requireApprovedStudent>
                <AddBookPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/messages"
            element={
              <ProtectedRoute requireApprovedStudent>
                <MessagesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/messages/:conversationId"
            element={
              <ProtectedRoute requireApprovedStudent>
                <MessagesPage />
              </ProtectedRoute>
            }
          />

          {/* Admin Console Routes (strictly ADMIN role) */}
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']}>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/verifications/:id"
            element={
              <ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']}>
                <AdminVerificationDetailPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </BrowserRouter>
      </SocketProvider>
    </AuthProvider>
  );
}
