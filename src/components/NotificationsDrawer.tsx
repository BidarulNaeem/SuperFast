import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Bell, Check, X } from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { AppNotification } from '../types';
import { useAuth } from '../context/AuthContext';

interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelectOrderNotification?: (orderId: string, type: AppNotification['type']) => void;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  onClose,
  onSelectOrderNotification,
}) => {
  const { user, authReady, db } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);

  useEffect(() => {
    if (!authReady || !user || !open) return;
    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', user.uid),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AppNotification);
        list.sort((a, b) => b.notificationId.localeCompare(a.notificationId));
        setItems(list);
      },
      (err) => {
        console.warn('Notifications listener warning:', err.message);
      }
    );
    return unsub;
  }, [authReady, user, open]);

  const markRead = async (n: AppNotification) => {
    try {
      await updateDoc(doc(db, 'notifications', n.notificationId), { isRead: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.notificationId}`);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[75] bg-slate-900/30 flex justify-end">
      <div className="bg-white w-full max-w-sm h-full border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-700" />
            Notifications
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {!user ? (
            <p className="p-6 text-sm text-slate-500 text-center">Sign in to view your notifications.</p>
          ) : items.length === 0 ? (
            <p className="p-6 text-sm text-slate-500 text-center">No notifications right now.</p>
          ) : (
            items.map((n) => (
              <div
                key={n.notificationId}
                className={`p-4 flex items-start justify-between gap-3 ${n.isRead ? 'bg-white' : 'bg-emerald-50/40'}`}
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
                  <p className="text-sm font-medium text-slate-900">{n.title}</p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{n.body}</p>
                  {n.orderId && <p className="text-[11px] font-mono text-emerald-700 mt-1">{n.orderId}</p>}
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
