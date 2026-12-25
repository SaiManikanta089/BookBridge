import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  BookOpen,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flag,
  IndianRupee,
  Loader2,
  MapPin,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import StudentHeader from '../components/StudentHeader.jsx';
import Alert from '../components/Alert.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { api, getPrivateDocumentUrl } from '../lib/api.js';
import { formatDateTime } from '../lib/routing.js';

const STATUS_BADGE = {
  REQUESTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  ACCEPTED: 'bg-blue-50 text-blue-700 border-blue-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  PAYMENT_PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  PAYMENT_COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  READY_FOR_PICKUP: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  BORROWED: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  RETURN_REQUESTED: 'bg-orange-50 text-orange-800 border-orange-200',
  RETURNED: 'bg-teal-50 text-teal-700 border-teal-200',
  COMPLETED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
};

const CONDITIONS = ['New', 'Like New', 'Good', 'Fair', 'Acceptable'];

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export default function MessagesPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { socket, connected, onlineUsers, setOnlineUsers, refreshBadges } = useSocket();

  const [conversations, setConversations] = useState([]);
  const [search, setSearch] = useState('');
  const [loadingList, setLoadingList] = useState(true);

  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);

  const [panelOpen, setPanelOpen] = useState(false);
  const [coordForm, setCoordForm] = useState({
    pickupLocation: '',
    pickupDatetime: '',
    expectedReturnDate: '',
    handoverCondition: '',
  });
  const [paymentRef, setPaymentRef] = useState('');
  const [returnCondition, setReturnCondition] = useState('Good');
  const [workflowBusy, setWorkflowBusy] = useState('');

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportDetails, setReportDetails] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const endRef = useRef(null);
  const typingTimerRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      const data = await api.getConversations(search.trim());
      setConversations(data.conversations || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingList(false);
    }
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(loadConversations, 180);
    return () => clearTimeout(timer);
  }, [loadConversations]);

  const loadThread = useCallback(async (id) => {
    if (!id) {
      setActiveConv(null);
      setMessages([]);
      return;
    }
    setLoadingThread(true);
    setError('');
    setNotice('');
    try {
      const [convRes, msgRes] = await Promise.all([
        api.getConversation(id),
        api.getMessages(id),
      ]);
      const c = convRes.conversation;
      setActiveConv(c);
      setMessages(msgRes.messages || []);
      setCoordForm({
        pickupLocation: c.request.pickupLocation || '',
        pickupDatetime: c.request.pickupDatetime
          ? new Date(c.request.pickupDatetime).toISOString().slice(0, 16)
          : '',
        expectedReturnDate: c.request.expectedReturnDate
          ? String(c.request.expectedReturnDate).slice(0, 10)
          : '',
        handoverCondition: c.request.handoverCondition || c.book.condition || 'Good',
      });
      await api.markConversationRead(id).catch(() => {});
      refreshBadges();
      loadConversations();
    } catch (err) {
      setError(err.message);
      setActiveConv(null);
    } finally {
      setLoadingThread(false);
    }
  }, [refreshBadges, loadConversations]);

  useEffect(() => {
    loadThread(conversationId);
  }, [conversationId, loadThread]);

  // Auto-scroll on new messages
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, otherTyping]);

  // Fetch initial online presence for conversation counterparts
  useEffect(() => {
    if (!socket || !connected || conversations.length === 0) return;
    const ids = [...new Set(conversations.map((c) => c.otherUser?.id).filter(Boolean))];
    if (ids.length === 0) return;
    socket.emit('get_online_status', ids, (statusMap) => {
      if (statusMap && typeof statusMap === 'object') {
        setOnlineUsers((prev) => ({ ...prev, ...statusMap }));
      }
    });
  }, [socket, connected, conversations, setOnlineUsers]);

  // Socket.IO room lifecycle & live updates (snake_case events)
  useEffect(() => {
    if (!socket || !conversationId) return undefined;

    socket.emit('join_conversation', conversationId, () => {});

    const onReceiveMessage = (msg) => {
      if (msg.conversationId !== conversationId) {
        loadConversations();
        return;
      }
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (msg.senderId && msg.senderId !== user?.id) {
        socket.emit('message_read', conversationId, () => {});
        refreshBadges();
      }
      loadConversations();
    };

    const onMessageRead = ({ conversationId: cid, messageIds }) => {
      if (cid !== conversationId) return;
      const readSet = new Set(messageIds || []);
      setMessages((prev) =>
        prev.map((m) =>
          readSet.has(m.id) ? { ...m, deliveryStatus: 'READ' } : m
        )
      );
    };

    const onTyping = ({ conversationId: cid, userId }) => {
      if (cid !== conversationId || userId === user?.id) return;
      setOtherTyping(true);
    };

    const onStopTyping = ({ conversationId: cid, userId }) => {
      if (cid !== conversationId || userId === user?.id) return;
      setOtherTyping(false);
    };

    const onRequestUpdated = (reqData) => {
      if (reqData.conversationId !== conversationId) return;
      loadThread(conversationId);
      loadConversations();
    };

    const onConvUpdated = () => loadConversations();

    socket.on('receive_message', onReceiveMessage);
    socket.on('message_read', onMessageRead);
    socket.on('typing', onTyping);
    socket.on('stop_typing', onStopTyping);
    socket.on('request:updated', onRequestUpdated);
    socket.on('conversation:updated', onConvUpdated);

    return () => {
      socket.emit('leave_conversation', conversationId);
      socket.off('receive_message', onReceiveMessage);
      socket.off('message_read', onMessageRead);
      socket.off('typing', onTyping);
      socket.off('stop_typing', onStopTyping);
      socket.off('request:updated', onRequestUpdated);
      socket.off('conversation:updated', onConvUpdated);
      setOtherTyping(false);
    };
  }, [socket, conversationId, user?.id, loadConversations, loadThread, refreshBadges]);

  function handleDraftChange(value) {
    setDraft(value.slice(0, 2000));
    if (socket && conversationId) {
      socket.emit('typing', conversationId);
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        socket.emit('stop_typing', conversationId);
      }, 1500);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    const content = draft.trim();
    if (!content || !conversationId || sending) return;

    setSending(true);
    setError('');
    try {
      if (socket && connected) {
        await new Promise((resolve, reject) => {
          socket.emit('send_message', { conversationId, content }, (ack) => {
            if (!ack?.ok) return reject(new Error(ack?.error || 'Message could not be sent.'));
            setMessages((prev) =>
              prev.some((m) => m.id === ack.message.id) ? prev : [...prev, ack.message]
            );
            resolve();
          });
        });
        socket.emit('stop_typing', conversationId);
      } else {
        const res = await api.sendMessageRest(conversationId, content);
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
      }
      setDraft('');
      loadConversations();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function runWorkflow(key, fn, okText) {
    setWorkflowBusy(key);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(okText);
      await loadThread(conversationId);
      refreshBadges();
    } catch (err) {
      setError(err.message);
    } finally {
      setWorkflowBusy('');
    }
  }

  async function handleReportSubmit(e) {
    e.preventDefault();
    if (!reportReason.trim()) return;
    await runWorkflow(
      'report',
      () => api.reportUser(conversationId, reportReason.trim(), reportDetails.trim() || undefined),
      'Report submitted for administrator review.'
    );
    setReportOpen(false);
    setReportReason('');
    setReportDetails('');
  }

  const req = activeConv?.request;
  const bw = activeConv?.borrowing;
  const isOwner = activeConv?.myRole === 'OWNER';
  const isBorrower = activeConv?.myRole === 'BORROWER';
  const isPaidRental = req?.sharingType === 'RENT' && Number(req?.agreedPrice) > 0;
  const isBlocked = Boolean(activeConv?.blockState?.anyBlocked);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <StudentHeader />

      <main className="flex-1 max-w-7xl w-full mx-auto px-0 sm:px-6 lg:px-8 sm:py-6 flex flex-col">
        <div className="flex-1 bg-white sm:rounded-2xl sm:border border-slate-200/90 sm:shadow-xl sm:shadow-slate-900/[0.03] overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[calc(100vh-8rem)] max-h-[calc(100vh-6rem)]">
          {/* Left Pane: Conversation List */}
          <aside
            className={`md:col-span-4 lg:col-span-4 border-r border-slate-200 flex flex-col min-h-0 ${
              conversationId ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="p-4 border-b border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <h1 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                  Messages
                  <span
                    className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`}
                    title={connected ? 'Real-time connected' : 'Connecting…'}
                  />
                </h1>
                <Link
                  to="/books"
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Browse books
                </Link>
              </div>

              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search book or student…"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 focus:bg-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {loadingList ? (
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
                  Loading conversations…
                </div>
              ) : conversations.length === 0 ? (
                <div className="py-16 px-6 text-center">
                  <MessageSquare className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm font-semibold text-slate-700">No conversations yet</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Request a book from Browse to start chatting with verified ANITS students.
                  </p>
                </div>
              ) : (
                conversations.map((c) => {
                  const selected = c.id === conversationId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => navigate(`/messages/${c.id}`)}
                      className={`w-full text-left p-3.5 flex items-start gap-3 transition-colors cursor-pointer ${
                        selected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="h-12 w-10 rounded-lg bg-navy-900 text-indigo-200 overflow-hidden flex items-center justify-center shrink-0">
                        {c.bookCoverUrl ? (
                          <img
                            src={getPrivateDocumentUrl(c.bookCoverUrl)}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <BookOpen className="h-4 w-4" aria-hidden="true" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                onlineUsers[c.otherUser.id] ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                              title={onlineUsers[c.otherUser.id] ? 'Online' : 'Offline'}
                            />
                            <span className="truncate">{c.otherUser.fullName}</span>
                          </p>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatShortTime(c.lastMessageAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 mt-0.5">
                          <p className="text-[11px] font-medium text-indigo-700 truncate">
                            {c.bookTitle} &middot; {c.bookSharingType}
                          </p>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border shrink-0 ${
                              STATUS_BADGE[c.requestStatus] || STATUS_BADGE.REQUESTED
                            }`}
                          >
                            {c.requestStatus.replaceAll('_', ' ')}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <p className="text-xs text-slate-500 truncate">
                            {c.lastMessage?.content || 'No messages yet'}
                          </p>
                          {c.unreadCount > 0 && (
                            <span className="inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-orange-500 px-1 text-[10px] font-bold text-white shrink-0">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Pane: Active Conversation */}
          <section
            className={`md:col-span-8 lg:col-span-8 flex flex-col min-h-0 ${
              !conversationId ? 'hidden md:flex' : 'flex'
            }`}
          >
            {!conversationId ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 text-slate-500">
                <MessageSquare className="h-12 w-12 text-slate-200 mb-3" aria-hidden="true" />
                <p className="font-display text-base font-bold text-slate-700">Select a conversation</p>
                <p className="text-sm text-slate-500 mt-1 max-w-sm">
                  Coordinate campus pickup, rental details, handover confirmations, and returns safely inside BookBridge.
                </p>
              </div>
            ) : loadingThread ? (
              <div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
                Loading chat history…
              </div>
            ) : !activeConv ? (
              <div className="flex-1 p-6">
                <Alert variant="error">{error || 'Conversation unavailable.'}</Alert>
              </div>
            ) : (
              <>
                {/* Conversation Header */}
                <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate('/messages')}
                      className="md:hidden h-9 w-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 shrink-0"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>

                    <div className="h-10 w-8 rounded-md bg-navy-900 text-indigo-200 overflow-hidden flex items-center justify-center shrink-0">
                      {activeConv.book.coverUrl ? (
                        <img
                          src={getPrivateDocumentUrl(activeConv.book.coverUrl)}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <BookOpen className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-display text-sm font-bold text-slate-900 truncate">
                          {activeConv.otherUser.fullName}
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            onlineUsers[activeConv.otherUser.id]
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              onlineUsers[activeConv.otherUser.id] ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                          {onlineUsers[activeConv.otherUser.id] ? 'Online' : 'Offline'}
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          {activeConv.otherUser.roleLabel} &middot; {activeConv.otherUser.department}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">
                        {activeConv.book.title} &middot;{' '}
                        {req.sharingType === 'FREE'
                          ? 'Free (₹0)'
                          : `Rent ₹${Number(req.agreedPrice).toFixed(2)} / ${req.agreedDurationDays}d`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`hidden sm:inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        STATUS_BADGE[req.status] || STATUS_BADGE.REQUESTED
                      }`}
                    >
                      {req.status.replaceAll('_', ' ')}
                    </span>

                    <button
                      type="button"
                      onClick={() => setPanelOpen((p) => !p)}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                    >
                      Exchange
                      {panelOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      title="Report student"
                      className="h-8 w-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={workflowBusy === 'block'}
                      onClick={() =>
                        activeConv.blockState.blockedByMe
                          ? runWorkflow('block', () => api.unblockUser(conversationId), 'Student unblocked.')
                          : runWorkflow('block', () => api.blockUser(conversationId), 'Student blocked.')
                      }
                      title={activeConv.blockState.blockedByMe ? 'Unblock student' : 'Block student'}
                      className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                        activeConv.blockState.blockedByMe
                          ? 'border-rose-300 bg-rose-50 text-rose-700'
                          : 'border-slate-200 text-slate-500 hover:text-rose-600 hover:bg-rose-50'
                      }`}
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Collapsible Borrowing Workflow & Coordination Panel */}
                {panelOpen && (
                  <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-4 space-y-4 max-h-80 overflow-y-auto">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={`inline-flex rounded-full border px-2.5 py-0.5 font-bold ${STATUS_BADGE[req.status]}`}>
                        Status: {req.status.replaceAll('_', ' ')}
                      </span>
                      <div className="flex flex-wrap gap-3 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {req.pickupLocation}
                        </span>
                        {req.pickupDatetime && (
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                            {formatDateTime(req.pickupDatetime)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Workflow Action Buttons */}
                    <div className="flex flex-wrap gap-2">
                      {req.status === 'REQUESTED' && isOwner && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(workflowBusy)}
                            onClick={() => runWorkflow('accept', () => api.acceptRequest(req.id), 'Request accepted.')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Accept Request
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(workflowBusy)}
                            onClick={() => runWorkflow('reject', () => api.rejectRequest(req.id), 'Request declined.')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        </>
                      )}

                      {['REQUESTED', 'ACCEPTED', 'PAYMENT_PENDING', 'READY_FOR_PICKUP'].includes(req.status) && (
                        <button
                          type="button"
                          disabled={Boolean(workflowBusy)}
                          onClick={() => runWorkflow('cancel', () => api.cancelRequest(req.id), 'Request cancelled.')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Cancel Request
                        </button>
                      )}

                      {/* Paid Rental Payment Verification (owner only) */}
                      {req.status === 'PAYMENT_PENDING' && isPaidRental && (
                        isOwner ? (
                          <div className="w-full flex flex-col sm:flex-row gap-2 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                            <input
                              type="text"
                              value={paymentRef}
                              onChange={(e) => setPaymentRef(e.target.value)}
                              placeholder="Enter payment ref / receipt confirmation…"
                              className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-indigo-500"
                            />
                            <button
                              type="button"
                              disabled={Boolean(workflowBusy) || paymentRef.trim().length < 3}
                              onClick={() =>
                                runWorkflow(
                                  'pay',
                                  () => api.verifyPayment(req.id, paymentRef.trim()),
                                  'Payment verified — ready for pickup!'
                                ).then(() => setPaymentRef(''))
                              }
                              className="inline-flex items-center justify-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                            >
                              <IndianRupee className="h-3.5 w-3.5" /> Verify Payment
                            </button>
                          </div>
                        ) : (
                          <div className="w-full rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                            Waiting for the book owner to verify payment of <strong>₹{Number(req.agreedPrice).toFixed(2)}</strong> before pickup handover.
                          </div>
                        )
                      )}

                      {/* Dual Handover Confirmation */}
                      {['READY_FOR_PICKUP', 'PAYMENT_COMPLETED', 'ACCEPTED'].includes(req.status) && (
                        <div className="w-full flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 p-2.5 text-xs">
                          <div className="flex items-center gap-3">
                            <span className={bw?.ownerHandoverConfirmed ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              Owner: {bw?.ownerHandoverConfirmed ? 'Confirmed ✓' : 'Pending'}
                            </span>
                            <span className={bw?.borrowerHandoverConfirmed ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              Borrower: {bw?.borrowerHandoverConfirmed ? 'Confirmed ✓' : 'Pending'}
                            </span>
                          </div>
                          {((isOwner && !bw?.ownerHandoverConfirmed) || (isBorrower && !bw?.borrowerHandoverConfirmed)) && (
                            <button
                              type="button"
                              disabled={Boolean(workflowBusy)}
                              onClick={() => runWorkflow('handover', () => api.confirmConversationHandover(conversationId), 'Handover confirmation recorded.')}
                              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                            >
                              Confirm Book Handover
                            </button>
                          )}
                        </div>
                      )}

                      {/* Request Return */}
                      {req.status === 'BORROWED' && isBorrower && (
                        <button
                          type="button"
                          disabled={Boolean(workflowBusy)}
                          onClick={() => runWorkflow('reqReturn', () => api.requestConversationReturn(conversationId), 'Return requested.')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Request Return
                        </button>
                      )}

                      {/* Dual Return Confirmation */}
                      {['BORROWED', 'RETURN_REQUESTED', 'RETURNED'].includes(req.status) && (
                        <div className="w-full flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 p-2.5 text-xs">
                          <div className="flex items-center gap-3">
                            <span className={bw?.borrowerReturnConfirmed ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              Borrower Return: {bw?.borrowerReturnConfirmed ? 'Confirmed ✓' : 'Pending'}
                            </span>
                            <span className={bw?.ownerReturnConfirmed ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                              Owner Return: {bw?.ownerReturnConfirmed ? 'Confirmed ✓' : 'Pending'}
                            </span>
                          </div>
                          {((isOwner && !bw?.ownerReturnConfirmed) || (isBorrower && !bw?.borrowerReturnConfirmed)) && (
                            <div className="flex items-center gap-2">
                              <select
                                value={returnCondition}
                                onChange={(e) => setReturnCondition(e.target.value)}
                                className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
                              >
                                {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                              </select>
                              <button
                                type="button"
                                disabled={Boolean(workflowBusy)}
                                onClick={() => runWorkflow('confirmReturn', () => api.confirmConversationReturn(conversationId, returnCondition), 'Return confirmation recorded.')}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                              >
                                Confirm Return
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Coordination Fields */}
                    {!['REJECTED', 'CANCELLED', 'COMPLETED'].includes(req.status) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2 border-t border-slate-200">
                        <input
                          type="text"
                          value={coordForm.pickupLocation}
                          onChange={(e) => setCoordForm((p) => ({ ...p, pickupLocation: e.target.value }))}
                          placeholder="Campus pickup location"
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="datetime-local"
                          value={coordForm.pickupDatetime}
                          onChange={(e) => setCoordForm((p) => ({ ...p, pickupDatetime: e.target.value }))}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="date"
                          value={coordForm.expectedReturnDate}
                          onChange={(e) => setCoordForm((p) => ({ ...p, expectedReturnDate: e.target.value }))}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex gap-1.5">
                          <select
                            value={coordForm.handoverCondition}
                            onChange={(e) => setCoordForm((p) => ({ ...p, handoverCondition: e.target.value }))}
                            className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          >
                            {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                          <button
                            type="button"
                            disabled={Boolean(workflowBusy)}
                            onClick={() =>
                              runWorkflow(
                                'coord',
                                () =>
                                  api.updateCoordination(req.id, {
                                    pickupLocation: coordForm.pickupLocation || undefined,
                                    pickupDatetime: coordForm.pickupDatetime
                                      ? new Date(coordForm.pickupDatetime).toISOString()
                                      : undefined,
                                    expectedReturnDate: coordForm.expectedReturnDate || undefined,
                                    handoverCondition: coordForm.handoverCondition || undefined,
                                  }),
                                'Exchange details updated.'
                              )
                            }
                            className="rounded-lg bg-navy-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <div className="px-4 pt-3">
                    <Alert variant="error">{error}</Alert>
                  </div>
                )}
                {notice && (
                  <div className="px-4 pt-3">
                    <Alert variant="success">{notice}</Alert>
                  </div>
                )}

                {/* Messages List */}
                <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50/50">
                  {messages.map((msg) => {
                    if (msg.messageType === 'SYSTEM') {
                      return (
                        <div key={msg.id} className="flex justify-center my-2">
                          <div className="max-w-lg rounded-full bg-slate-200/80 px-4 py-1.5 text-center text-[11px] font-medium text-slate-700 leading-snug">
                            {msg.content}
                          </div>
                        </div>
                      );
                    }

                    const isMine = msg.senderId === user?.id;
                    return (
                      <div key={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[78%] sm:max-w-[68%] rounded-2xl px-4 py-2.5 shadow-2xs ${
                            isMine
                              ? 'bg-indigo-600 text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-slate-900 rounded-bl-sm'
                          }`}
                        >
                          <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                            {msg.content}
                          </p>
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                              isMine ? 'text-indigo-200' : 'text-slate-400'
                            }`}
                          >
                            <span>{formatShortTime(msg.createdAt)}</span>
                            {isMine && (
                              msg.deliveryStatus === 'READ' ? (
                                <CheckCheck className="h-3.5 w-3.5 text-cyan-200" aria-label="Read" />
                              ) : (
                                <Check className="h-3.5 w-3.5" aria-label="Delivered" />
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {otherTyping && (
                    <p className="text-xs italic text-slate-400 pl-2">
                      {activeConv.otherUser.fullName} is typing…
                    </p>
                  )}
                  <div ref={endRef} />
                </div>

                {/* Composer */}
                <div className="p-3 border-t border-slate-200 bg-white">
                  {isBlocked ? (
                    <div className="flex items-center justify-center gap-2 rounded-xl bg-rose-50 border border-rose-200 py-2.5 px-4 text-xs font-medium text-rose-700">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      {activeConv.blockState.blockedByMe
                        ? 'You blocked this student. Unblock to continue messaging.'
                        : 'Messaging is currently unavailable for this conversation.'}
                    </div>
                  ) : (
                    <form onSubmit={handleSend} className="flex items-end gap-2">
                      <div className="flex-1 relative">
                        <textarea
                          rows={1}
                          value={draft}
                          onChange={(e) => handleDraftChange(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              handleSend(e);
                            }
                          }}
                          placeholder="Message about availability, pickup spot, or timing…"
                          className="w-full max-h-28 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:bg-white focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none"
                        />
                        {draft.length > 1700 && (
                          <span className="absolute right-2.5 bottom-1 text-[10px] text-slate-400">
                            {draft.length}/2000
                          </span>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={!draft.trim() || sending}
                        aria-label="Send message"
                        className="h-11 w-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                      >
                        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      </button>
                    </form>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </main>

      {/* Report Modal */}
      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">Report Student</h2>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="h-8 w-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Reports are confidential and reviewed by BookBridge ANITS administrators.
            </p>
            <form onSubmit={handleReportSubmit} className="space-y-3">
              <div>
                <label htmlFor="report-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason
                </label>
                <select
                  id="report-reason"
                  required
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select a reason</option>
                  <option value="Spam or harassment">Spam or harassment</option>
                  <option value="Misleading book listing">Misleading book listing</option>
                  <option value="No-show or payment dispute">No-show or payment dispute</option>
                  <option value="Inappropriate behavior">Inappropriate behavior</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="report-details" className="block text-xs font-semibold text-slate-700 mb-1">
                  Details (optional)
                </label>
                <textarea
                  id="report-details"
                  rows={3}
                  maxLength={1000}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Share context to help administrators investigate…"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!reportReason || workflowBusy === 'report'}
                  className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  Submit Report
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
