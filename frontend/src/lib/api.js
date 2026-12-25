const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR', fieldErrors = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.data = data;
  }
}

async function request(path, { method = 'GET', body, isFormData = false, signal } = {}) {
  const url = `${API_BASE}${path}`;
  const headers = {};
  const init = {
    method,
    credentials: 'include',
    headers,
    signal,
  };

  if (body !== undefined) {
    if (isFormData) {
      init.body = body;
    } else {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(
      'Unable to reach the BookBridge server. Please check that the backend is running and try again.',
      { status: 0, code: 'NETWORK_ERROR' }
    );
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    throw new ApiError(
      data?.error || data?.message || `Request failed with status ${response.status}.`,
      {
        status: response.status,
        code: data?.code || 'REQUEST_FAILED',
        fieldErrors: data?.fieldErrors || null,
        data,
      }
    );
  }

  return data;
}

export function getPrivateDocumentUrl(path) {
  return `${API_BASE}${path}`;
}

export const api = {
  getConfig: () => request('/api/auth/config'),
  getHealth: () => request('/api/health'),
  getMe: () => request('/api/auth/me'),
  register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }),
  sendOtp: (email) => request('/api/auth/send-otp', { method: 'POST', body: { email } }),
  resendOtp: (email) => request('/api/auth/resend-otp', { method: 'POST', body: { email } }),
  verifyOtp: (email, otp) => request('/api/auth/verify-otp', { method: 'POST', body: { email, otp } }),
  login: (email, password) => request('/api/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),

  // Student ID verification
  getVerificationStatus: () => request('/api/student-verification/status'),
  submitVerification: (formData) =>
    request('/api/student-verification/submit', {
      method: 'POST',
      body: formData,
      isFormData: true,
    }),
  resubmitVerification: (formData) =>
    request('/api/student-verification/resubmit', {
      method: 'POST',
      body: formData,
      isFormData: true,
    }),

  // Fully verified platform gate
  getPlatformOverview: () => request('/api/platform/overview'),

  // Books (approved students only)
  getBookMeta: () => request('/api/books/meta'),
  getMyBooks: () => request('/api/books/mine'),
  getBooks: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.genre) qs.set('genre', params.genre);
    if (params.sharingType) qs.set('sharingType', params.sharingType);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/books${suffix}`);
  },
  getBook: (id) => request(`/api/books/${encodeURIComponent(id)}`),
  createBook: (formData) =>
    request('/api/books', {
      method: 'POST',
      body: formData,
      isFormData: true,
    }),
  updateBook: (id, formData) =>
    request(`/api/books/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: formData,
      isFormData: true,
    }),
  deleteBook: (id) =>
    request(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Borrowing / Rental Requests & Exchange Workflow
  createBorrowingRequest: (payload) =>
    request('/api/borrowing-requests', { method: 'POST', body: payload }),
  getBorrowingRequests: (role = 'all') =>
    request(`/api/borrowing-requests?role=${encodeURIComponent(role)}`),
  getBorrowingRequest: (id) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}`),
  updateCoordination: (id, payload) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/coordination`, {
      method: 'PATCH',
      body: payload,
    }),
  acceptRequest: (id) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/accept`, { method: 'POST' }),
  rejectRequest: (id, reason) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: { reason },
    }),
  cancelRequest: (id) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  verifyPayment: (id, paymentReference) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/verify-payment`, {
      method: 'POST',
      body: { paymentReference },
    }),
  confirmHandover: (id) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/confirm-handover`, {
      method: 'POST',
    }),
  requestReturn: (id) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/request-return`, {
      method: 'POST',
    }),
  confirmReturn: (id, returnCondition) =>
    request(`/api/borrowing-requests/${encodeURIComponent(id)}/confirm-return`, {
      method: 'POST',
      body: returnCondition ? { returnCondition } : {},
    }),

  // Conversations & Messages
  getConversations: (search = '') =>
    request(`/api/conversations${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getConversation: (id) =>
    request(`/api/conversations/${encodeURIComponent(id)}`),
  getMessages: (id, limit = 150) =>
    request(`/api/conversations/${encodeURIComponent(id)}/messages?limit=${limit}`),
  sendMessageRest: (id, content) =>
    request(`/api/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: { content },
    }),
  markConversationRead: (id) =>
    request(`/api/conversations/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  confirmConversationHandover: (id) =>
    request(`/api/conversations/${encodeURIComponent(id)}/confirm-handover`, { method: 'POST' }),
  requestConversationReturn: (id) =>
    request(`/api/conversations/${encodeURIComponent(id)}/request-return`, { method: 'POST' }),
  confirmConversationReturn: (id, returnCondition) =>
    request(`/api/conversations/${encodeURIComponent(id)}/confirm-return`, {
      method: 'POST',
      body: returnCondition ? { returnCondition } : {},
    }),
  reportUser: (conversationId, reason, details) =>
    request(`/api/conversations/${encodeURIComponent(conversationId)}/report`, {
      method: 'POST',
      body: { reason, details },
    }),
  blockUser: (conversationId) =>
    request(`/api/conversations/${encodeURIComponent(conversationId)}/block`, { method: 'POST' }),
  unblockUser: (conversationId) =>
    request(`/api/conversations/${encodeURIComponent(conversationId)}/block`, { method: 'DELETE' }),

  // Notifications
  getNotifications: () => request('/api/notifications'),
  markNotificationRead: (id) =>
    request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    request('/api/notifications/read-all', { method: 'POST' }),

  // Admin RBAC endpoints
  getAdminVerifications: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/admin/verifications${suffix}`);
  },
  getAdminVerificationDetail: (id) => request(`/api/admin/verifications/${encodeURIComponent(id)}`),
  approveVerification: (id, notes) =>
    request(`/api/admin/verifications/${encodeURIComponent(id)}/approve`, {
      method: 'PUT',
      body: { notes },
    }),
  rejectVerification: (id, reason, notes) =>
    request(`/api/admin/verifications/${encodeURIComponent(id)}/reject`, {
      method: 'PUT',
      body: { reason, notes },
    }),
  requestResubmission: (id, reason, notes) =>
    request(`/api/admin/verifications/${encodeURIComponent(id)}/request-resubmission`, {
      method: 'PUT',
      body: { reason, notes },
    }),
  getAuditLogs: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.action) qs.set('action', params.action);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/admin/verification-audit-logs${suffix}`);
  },
};
