import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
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
  const recentOrderAlertKeysRef = useRef<Map<string, number>>(new Map());
  const initializedForUidRef = useRef<string | null>(null);
  const onItemsChangeRef = useRef(onItemsChange);
  const onClickNotificationRef = useRef(onClickNotification);
  onItemsChangeRef.current = onItemsChange;
  onClickNotificationRef.current = onClickNotification;

  const enqueueStickyAlerts = useCallback((incoming: AppNotification[]) => {
    if (incoming.length === 0) return;
    const now = Date.now();
    const fresh: AppNotification[] = [];
    for (const n of incoming) {
      // Deduplicate matching order_request / chat alerts triggered by both live order listener and notification doc
      const dedupeKey =
        n.type === 'order_request' && n.orderId ? `order_request:${n.orderId}` : '';
      if (dedupeKey) {
        const lastAt = recentOrderAlertKeysRef.current.get(dedupeKey) || 0;
        if (now - lastAt < 20_000) continue;
        recentOrderAlertKeysRef.current.set(dedupeKey, now);
      }
      fresh.push(n);
    }
    if (fresh.length === 0) return;

    const priority: AppNotification['type'] = fresh.some((n) => n.type === 'order_request')
      ? 'order_request'
      : fresh.some((n) => n.type === 'chat')
        ? 'chat'
        : fresh.some((n) => n.type === 'rider_accepted')
          ? 'rider_accepted'
          : fresh[0].type;
    playNotificationSound(priority, true);

    setStickyAlerts((prev) => {
      const existingIds = new Set(prev.map((p) => p.notificationId));
      const existingOrderReq = new Set(
        prev
          .filter((p) => p.type === 'order_request' && p.orderId)
          .map((p) => `order_request:${p.orderId}`)
      );
      const toAdd = fresh.filter((n) => {
        if (existingIds.has(n.notificationId)) return false;
        if (n.type === 'order_request' && n.orderId && existingOrderReq.has(`order_request:${n.orderId}`)) {
          return false;
        }
        return true;
      });
      return toAdd.length > 0 ? [...toAdd, ...prev] : prev;
    });

    for (const n of fresh.slice(0, 3)) {
      void showSystemNotification({
        title: n.title,
        body: n.body,
        tag: n.notificationId,
        orderId: n.orderId,
        notifType: n.type,
      });
    }
  }, []);

  useEffect(() => {
    installAudioUnlockListeners();
    void registerNotificationServiceWorker();
  }, []);

  // Accept direct real-time alerts dispatched by RiderPortal (availableOrders) or chat fallback
  useEffect(() => {
    const handleLocalAlert = (ev: Event) => {
      const custom = ev as CustomEvent<AppNotification>;
      if (custom.detail && custom.detail.notificationId) {
        enqueueStickyAlerts([custom.detail]);
      }
    };
    window.addEventListener('superfast:sticky-alert', handleLocalAlert);
    return () => window.removeEventListener('superfast:sticky-alert', handleLocalAlert);
  }, [enqueueStickyAlerts]);

  // Repeat alert chime gently every 4.5 seconds while an unacknowledged popup is open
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
    }, 4500);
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
      limit(50)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AppNotification);
        list.sort((a, b) => b.notificationId.localeCompare(a.notificationId));
        onItemsChangeRef.current(list);

        // Silently prune old read notifications beyond the newest 15 so limit(50) NEVER hides fresh orders/chats
        if (list.length > 20) {
          const oldRead = list.slice(15).filter((n) => n.isRead);
          for (const stale of oldRead.slice(0, 10)) {
            void deleteDoc(doc(db, 'notifications', stale.notificationId)).catch(() => {});
          }
        }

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
        enqueueStickyAlerts(freshUnread);
      },
      (err) => {
        console.warn('Notifications listener warning:', err.message);
      }
    );

    return unsub;
  }, [authReady, user, db, enqueueStickyAlerts]);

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
