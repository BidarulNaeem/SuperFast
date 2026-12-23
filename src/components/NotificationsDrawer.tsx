import React, { useState } from 'react';
import { doc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  MessageSquare,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getSystemNotificationPermission,
  isSoundEnabled,
  playNotificationSound,
  requestSystemNotificationPermission,
  setSoundEnabled,
  showSystemNotification,
  supportsSystemNotifications,
} from '../lib/notifications';
import { AppLang, AppNotification } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';

interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  lang: AppLang;
  items: AppNotification[];
  onSelectOrderNotification?: (orderId: string, type: AppNotification['type']) => void;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  onClose,
  lang,
  items,
  onSelectOrderNotification,
}) => {
  const { user, db } = useAuth();
  const { notify } = useToast();
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getSystemNotificationPermission()
  );
  const [markingAll, setMarkingAll] = useState(false);

  const unreadItems = items.filter((n) => !n.isRead);

  const markRead = async (n: AppNotification) => {
    try {
      await updateDoc(doc(db, 'notifications', n.notificationId), { isRead: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.notificationId}`);
    }
  };

  const markAllRead = async () => {
    if (!user || unreadItems.length === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const batch = writeBatch(db);
      for (const n of unreadItems.slice(0, 40)) {
        batch.update(doc(db, 'notifications', n.notificationId), { isRead: true });
      }
      await batch.commit();
    } catch (err) {
      console.warn('Mark all read warning:', err);
    } finally {
      setMarkingAll(false);
    }
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
    if (next) playNotificationSound('test', true);
  };

  const handleEnableSystemNotifications = async () => {
    const nextPerm = await requestSystemNotificationPermission();
    setPerm(nextPerm);
    if (nextPerm === 'granted') {
      playNotificationSound('test', true);
      void showSystemNotification({
        title: lang === 'bn' ? 'SuperFast নোটিফিকেশন চালু!' : 'SuperFast Alerts Enabled!',
        body:
          lang === 'bn'
            ? 'এখন অর্ডার, আপডেট ও মেসেজ ফোনের হেডারে দেখাবে।'
            : 'Orders, updates, and messages will now show in your device notification bar.',
        tag: `sf-test-${Date.now()}`,
        notifType: 'test',
      });
      notify(
        lang === 'bn'
          ? 'ফোনের হেডার নোটিফিকেশন ও শব্দ চালু হয়েছে!'
          : 'System notifications and sound enabled!',
        'success'
      );
    } else if (nextPerm === 'denied') {
      notify(
        lang === 'bn'
          ? 'ব্রাউজারের সেটিংস থেকে Notification Allow করুন।'
          : 'Allow notifications in your browser settings.',
        'error'
      );
    }
  };

  const handleTestNotification = async () => {
    playNotificationSound('order_request', true);
    const shown = await showSystemNotification({
      title: lang === 'bn' ? 'টেস্ট নোটিফিকেশন (SuperFast)' : 'Test Notification (SuperFast)',
      body:
        lang === 'bn'
          ? 'শব্দ ও ফোনের হেডার নোটিফিকেশন সঠিকভাবে কাজ করছে!'
          : 'Sound and system notifications are working properly!',
      tag: `sf-test-${Date.now()}`,
      notifType: 'test',
    });
    notify(
      shown
        ? lang === 'bn'
          ? 'টেস্ট শব্দ বাজানো হয়েছে এবং হেডারে নোটিফিকেশন পাঠানো হয়েছে!'
          : 'Test chime played and system notification sent!'
        : lang === 'bn'
          ? 'টেস্ট শব্দ বাজানো হয়েছে। হেডারে দেখতে "নোটিফিকেশন চালু করুন" চাপুন।'
          : 'Test chime played. Tap "Enable Alerts" to show in notification bar.',
      'info'
    );
  };

  const formatTime = (ts: unknown): string => {
    if (
      ts &&
      typeof ts === 'object' &&
      'toDate' in ts &&
      typeof (ts as { toDate: () => Date }).toDate === 'function'
    ) {
      return (ts as { toDate: () => Date }).toDate().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return '';
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[75] bg-slate-900/35 flex justify-end"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-sm h-full border-l border-slate-200 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-700" />
            <h3 className="text-base font-semibold text-slate-900">
              {lang === 'bn' ? 'নোটিফিকেশন' : 'Notifications'}
            </h3>
            {unreadItems.length > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] font-bold bg-red-600 text-white rounded-full leading-none">
                {unreadItems.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sound & phone header notification controls */}
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSound}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                soundOn
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white border-slate-300 text-slate-600'
              }`}
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {soundOn
                ? lang === 'bn'
                  ? 'শব্দ চালু'
                  : 'Sound On'
                : lang === 'bn'
                  ? 'শব্দ বন্ধ'
                  : 'Sound Off'}
            </button>
            <button
              type="button"
              onClick={() => void handleTestNotification()}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              {lang === 'bn' ? 'টেস্ট' : 'Test'}
            </button>
          </div>

          {supportsSystemNotifications() && perm !== 'granted' && (
            <button
              type="button"
              onClick={() => void handleEnableSystemNotifications()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              {perm === 'denied'
                ? lang === 'bn'
                  ? 'ব্রাউজার সেটিংস থেকে অনুমতি দিন'
                  : 'Blocked — Enable in Browser Settings'
                : lang === 'bn'
                  ? 'ফোনের হেডারে নোটিফিকেশন চালু করুন'
                  : 'Enable Phone Header Alerts'}
            </button>
          )}

          {unreadItems.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={markingAll}
                onClick={() => void markAllRead()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {lang === 'bn' ? 'সব পড়া হয়েছে' : 'Mark all read'}
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {!user ? (
            <p className="p-6 text-sm text-slate-500 text-center">
              {lang === 'bn'
                ? 'নোটিফিকেশন দেখতে সাইন ইন করুন।'
                : 'Sign in to view your notifications.'}
            </p>
          ) : items.length === 0 ? (
            <p className="p-6 text-sm text-slate-500 text-center">
              {lang === 'bn' ? 'এখন কোনো নোটিফিকেশন নেই।' : 'No notifications right now.'}
            </p>
          ) : (
            items.map((n) => (
              <div
                key={n.notificationId}
                className={`p-4 flex items-start justify-between gap-3 ${
                  n.isRead ? 'bg-white' : 'bg-emerald-50/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!n.isRead) void markRead(n);
                    if (n.orderId && onSelectOrderNotification) {
                      onSelectOrderNotification(n.orderId, n.type);
                      onClose();
                    }
                  }}
                  className="min-w-0 text-left flex-1 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    {n.type === 'chat' && (
                      <MessageSquare className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                    )}
                    <p className="text-sm font-medium text-slate-900 truncate">{n.title}</p>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{n.body}</p>
                  <div className="flex items-center gap-2 mt-1 text-[11px]">
                    {n.orderId && <span className="font-mono text-emerald-700">{n.orderId}</span>}
                    {formatTime(n.createdAt) && (
                      <span className="text-slate-400">{formatTime(n.createdAt)}</span>
                    )}
                  </div>
                </button>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => void markRead(n)}
                    aria-label="Mark as read"
                    className="p-1 text-emerald-700 hover:bg-emerald-100 rounded cursor-pointer shrink-0"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
