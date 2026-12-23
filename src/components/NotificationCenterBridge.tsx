import React, { useEffect, useRef } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { AppLang, AppNotification } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import {
  installAudioUnlockListeners,
  playNotificationSound,
  registerNotificationServiceWorker,
  showSystemNotification,
} from '../lib/notifications';

interface NotificationCenterBridgeProps {
  lang: AppLang;
  onItemsChange: (items: AppNotification[]) => void;
  onClickNotification: (orderId: string, type: AppNotification['type']) => void;
}

export const NotificationCenterBridge: React.FC<NotificationCenterBridgeProps> = ({
  onItemsChange,
  onClickNotification,
}) => {
  const { user, authReady, db } = useAuth();
  const { notify } = useToast();

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedForUidRef = useRef<string | null>(null);
  const onItemsChangeRef = useRef(onItemsChange);
  const onClickNotificationRef = useRef(onClickNotification);
  const notifyRef = useRef(notify);
  onItemsChangeRef.current = onItemsChange;
  onClickNotificationRef.current = onClickNotification;
  notifyRef.current = notify;

  useEffect(() => {
    installAudioUnlockListeners();
    void registerNotificationServiceWorker();
  }, []);

  // Listen to Service Worker notification clicks (when user taps notification in phone header/shade)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data && data.type === 'NOTIFICATION_CLICK' && data.orderId) {
        onClickNotificationRef.current(
          String(data.orderId),
          (data.notifType || 'order_update') as AppNotification['type']
        );
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, []);

  // Always-on Firestore listener for the signed-in user in the active portal
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      seenIdsRef.current.clear();
      initializedForUidRef.current = null;
      onItemsChangeRef.current([]);
      return;
    }

    const uid = user.uid;
    if (initializedForUidRef.current !== uid) {
      seenIdsRef.current.clear();
      initializedForUidRef.current = null;
    }

    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', uid),
      limit(40)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AppNotification);
        list.sort((a, b) => b.notificationId.localeCompare(a.notificationId));
        onItemsChangeRef.current(list);

        // First snapshot: seed seen IDs so old notifications do NOT ring on page load
        if (initializedForUidRef.current !== uid) {
          for (const n of list) seenIdsRef.current.add(n.notificationId);
          initializedForUidRef.current = uid;
          return;
        }

        // Subsequent updates: alert for any newly created unread notification
        const freshUnread: AppNotification[] = [];
        for (const n of list) {
          if (!seenIdsRef.current.has(n.notificationId)) {
            seenIdsRef.current.add(n.notificationId);
            if (!n.isRead) freshUnread.push(n);
          }
        }

        if (freshUnread.length === 0) return;

        // Play the highest-priority sound once if multiple arrived together
        const priority: AppNotification['type'] = freshUnread.some((n) => n.type === 'order_request')
          ? 'order_request'
          : freshUnread.some((n) => n.type === 'chat')
            ? 'chat'
            : freshUnread[0].type;
        playNotificationSound(priority);

        // Dispatch phone header / system shade notifications + in-app toast
        for (const n of freshUnread.slice(0, 3)) {
          notifyRef.current(`${n.title} — ${n.body}`, 'info');
          void showSystemNotification({
            title: n.title,
            body: n.body,
            tag: n.notificationId,
            orderId: n.orderId,
            notifType: n.type,
          });
        }
      },
      (err) => {
        console.warn('Notifications listener warning:', err.message);
      }
    );

    return unsub;
  }, [authReady, user, db]);

  return null;
};
