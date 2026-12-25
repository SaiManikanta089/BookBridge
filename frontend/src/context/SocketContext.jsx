import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext.jsx';
import { api } from '../lib/api.js';

const SOCKET_ORIGIN = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '') || undefined;
const SocketContext = createContext(null);

export function SocketProvider({ children }) {
  const { user } = useAuth();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notifications, setNotifications] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState({});

  const isEligible = Boolean(
    user && (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN' || user.verificationStatus === 'APPROVED')
  );

  const refreshBadges = useCallback(async () => {
    if (!isEligible) {
      setUnreadMessages(0);
      setUnreadNotifications(0);
      setNotifications([]);
      return;
    }
    try {
      const [convRes, notifRes] = await Promise.allSettled([
        api.getConversations(),
        api.getNotifications(),
      ]);
      if (convRes.status === 'fulfilled') {
        setUnreadMessages(Number(convRes.value.totalUnread || 0));
      }
      if (notifRes.status === 'fulfilled') {
        setUnreadNotifications(Number(notifRes.value.unreadCount || 0));
        setNotifications(notifRes.value.notifications || []);
      }
    } catch {
      // ignore transient errors
    }
  }, [isEligible]);

  useEffect(() => {
    if (!isEligible) {
      setSocket(null);
      setConnected(false);
      setUnreadMessages(0);
      setUnreadNotifications(0);
      setNotifications([]);
      return undefined;
    }

    refreshBadges();

    const instance = io(SOCKET_ORIGIN, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnectionAttempts: 8,
    });

    instance.on('connect', () => setConnected(true));
    instance.on('disconnect', () => setConnected(false));

    instance.on('notification:new', (notif) => {
      setNotifications((prev) => [notif, ...prev.filter((n) => n.id !== notif.id)].slice(0, 60));
      setUnreadNotifications((prev) => prev + 1);
    });

    instance.on('conversation:updated', () => {
      refreshBadges();
    });

    instance.on('presence:update', ({ userId, online }) => {
      if (!userId) return;
      setOnlineUsers((prev) => ({ ...prev, [userId]: Boolean(online) }));
    });

    setSocket(instance);

    return () => {
      instance.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [isEligible, refreshBadges]);

  const markAllRead = useCallback(async () => {
    await api.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadNotifications(0);
  }, []);

  const markNotificationRead = useCallback(async (id) => {
    await api.markNotificationRead(id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    setUnreadNotifications((prev) => Math.max(0, prev - 1));
  }, []);

  return (
    <SocketContext.Provider
      value={{
        socket,
        connected,
        unreadMessages,
        unreadNotifications,
        notifications,
        onlineUsers,
        setOnlineUsers,
        refreshBadges,
        markAllRead,
        markNotificationRead,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  return (
    useContext(SocketContext) || {
      socket: null,
      connected: false,
      unreadMessages: 0,
      unreadNotifications: 0,
      notifications: [],
      onlineUsers: {},
      setOnlineUsers: () => {},
      refreshBadges: async () => {},
      markAllRead: async () => {},
      markNotificationRead: async () => {},
    }
  );
}
