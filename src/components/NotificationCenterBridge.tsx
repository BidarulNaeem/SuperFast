import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { BellRing, X } from 'lucide-react';
import { AppLang, AppNotification } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import {
  dismissNotificationPrompt,
  getSystemNotificationPermission,
  installAudioUnlockListeners,
  isNotificationPromptDismissed,
  playNotificationSound,
  registerNotificationServiceWorker,
  requestSystemNotificationPermission,
  showSystemNotification,
  supportsSystemNotifications,
} from '../lib/notifications';

interface NotificationCenterBridgeProps {
  lang: AppLang;
  onItemsChange: (items: AppNotification[]) => void;
  onClickNotification: (orderId: string, type: AppNotification['type']) => void;
}

export const NotificationCenterBridge: React.FC<NotificationCenterBridgeProps> = ({
  lang,
  onItemsChange,
  onClickNotification,
}) => {
  const { user, authReady, db } = useAuth();
  const { notify } = useToast();
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getSystemNotificationPermission()
  );
  const [dismissed, setDismissed] = useState<boolean>(() => isNotificationPromptDismissed());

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

  const handleEnable = async () => {
    const nextPerm = await requestSystemNotificationPermission();
    setPerm(nextPerm);
    if (nextPerm === 'granted') {
      playNotificationSound('test', true);
      void showSystemNotification({
        title: lang === 'bn' ? 'SuperFast নোটিফিকেশন চালু!' : 'SuperFast Alerts Enabled!',
        body:
          lang === 'bn'
            ? 'নতুন অর্ডার, আপডেট ও চ্যাট মেসেজ এখন শব্দসহ ফোনের হেডারে আসবে।'
            : 'New orders, updates, and chats will now appear in your notification bar with sound.',
        tag: 'sf-enabled',
        notifType: 'test',
      });
      notify(
        lang === 'bn'
          ? 'শব্দ ও ফোনের হেডার নোটিফিকেশন চালু হয়েছে!'
          : 'Sound and system notifications enabled!',
        'success'
      );
    } else if (nextPerm === 'denied') {
      notify(
        lang === 'bn'
          ? 'ব্রাউজারের সেটিংস থেকে Notification Allow করে দিন।'
          : 'Please allow notifications in your browser settings.',
        'error'
      );
    }
  };

  if (!user || !supportsSystemNotifications() || perm !== 'default' || dismissed) {
    return null;
  }

  return (
    <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2">
      <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-emerald-950 font-medium">
          <BellRing className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>
            {lang === 'bn'
              ? 'নতুন অর্ডার, আপডেট ও চ্যাট মেসেজ শব্দসহ ফোনের হেডারে পেতে নোটিফিকেশন চালু করুন।'
              : 'Enable notifications to receive orders, updates, and chats with sound in your notification bar.'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleEnable()}
            className="px-3 py-1 bg-emerald-700 text-white font-semibold rounded-md hover:bg-emerald-800 cursor-pointer"
          >
            {lang === 'bn' ? 'চালু করুন' : 'Enable'}
          </button>
          <button
            type="button"
            onClick={() => {
              dismissNotificationPrompt();
              setDismissed(true);
            }}
            aria-label="Dismiss"
            className="p-1 text-emerald-800/70 hover:text-emerald-950 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
