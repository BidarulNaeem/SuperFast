import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { AppLang, AppNotification } from '../types';
import { useAuth } from '../context/AuthContext';
import { StickyAlertPopup } from './StickyAlertPopup';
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
  const [stickyAlerts, setStickyAlerts] = useState<AppNotification[]>([]);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedForUidRef = useRef<string | null>(null);
  const onItemsChangeRef = useRef(onItemsChange);
  const onClickNotificationRef = useRef(onClickNotification);
  onItemsChangeRef.current = onItemsChange;
  onClickNotificationRef.current = onClickNotification;

  useEffect(() => {
    installAudioUnlockListeners();
    void registerNotificationServiceWorker();
  }, []);

  // Repeat alert chime gently every 5 seconds while an unacknowledged popup is open
  useEffect(() => {
    if (stickyAlerts.length === 0) return;
    const top = stickyAlerts[0];
    const shouldRepeat =
      top.type === 'order_request' ||
      top.type === 'rider_accepted' ||
      top.type === 'chat';
    if (!shouldRepeat) return;
    const timer = window.setInterval(() => {
      playNotificationSound(top.type, true);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [stickyAlerts]);

  // Listen to Service Worker notification clicks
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
      setStickyAlerts([]);
      onItemsChangeRef.current([]);
      return;
    }

    const uid = user.uid;
    if (initializedForUidRef.current !== uid) {
      seenIdsRef.current.clear();
      initializedForUidRef.current = null;
      setStickyAlerts([]);
    }

    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', uid),
      limit(20)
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

        // Subsequent updates: queue sticky click-to-dismiss popups + play sound
        const freshUnread: AppNotification[] = [];
        for (const n of list) {
          if (!seenIdsRef.current.has(n.notificationId)) {
            seenIdsRef.current.add(n.notificationId);
            if (!n.isRead) freshUnread.push(n);
          }
        }

        if (freshUnread.length === 0) return;

        // Play the highest-priority sound immediately
        const priority: AppNotification['type'] = freshUnread.some((n) => n.type === 'order_request')
          ? 'order_request'
          : freshUnread.some((n) => n.type === 'chat')
            ? 'chat'
            : freshUnread.some((n) => n.type === 'rider_accepted')
              ? 'rider_accepted'
              : freshUnread[0].type;
        playNotificationSound(priority, true);

        // Keep sticky popup open until user explicitly clicks it
        setStickyAlerts((prev) => {
          const existingIds = new Set(prev.map((p) => p.notificationId));
          const toAdd = freshUnread.filter((n) => !existingIds.has(n.notificationId));
          return [...toAdd, ...prev];
        });

        // Also dispatch phone shade / system notification when browser grants permission
        for (const n of freshUnread.slice(0, 3)) {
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

  const handleAcknowledge = useCallback((notif: AppNotification, openTarget: boolean) => {
    setStickyAlerts((prev) => prev.filter((item) => item.notificationId !== notif.notificationId));
    if (openTarget && notif.orderId) {
      onClickNotificationRef.current(notif.orderId, notif.type);
    }
  }, []);

  const handleDismissAll = useCallback(() => {
    setStickyAlerts([]);
  }, []);

  return (
    <StickyAlertPopup
      alerts={stickyAlerts}
      onAcknowledge={handleAcknowledge}
      onDismissAll={handleDismissAll}
    />
  );
};
