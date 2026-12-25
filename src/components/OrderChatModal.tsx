import React, { useEffect, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Check, CheckCheck, Lock, MessageSquare, Send, X } from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { playNotificationSound } from '../lib/notifications';
import { ChatMessage, Order } from '../types';
import { useAuth } from '../context/AuthContext';

interface OrderChatModalProps {
  order: Order;
  senderRole: 'customer' | 'rider' | 'admin';
  onClose: () => void;
  readOnlyMonitor?: boolean;
}

const ACTIVE_CHAT_STATUSES = ['Accepted', 'Shopping / Preparing', 'Picked Up', 'On The Way'];

export const OrderChatModal: React.FC<OrderChatModalProps> = ({
  order,
  senderRole,
  onClose,
  readOnlyMonitor = false,
}) => {
  const { user, profile, db } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const msgSeededRef = useRef(false);

  const chatIsOpen = !readOnlyMonitor && ACTIVE_CHAT_STATUSES.includes(order.status);

  useEffect(() => {
    if (!user) return;
    seenMsgIdsRef.current.clear();
    msgSeededRef.current = false;
    const msgPath = `conversations/${order.orderId}/messages`;
    const q = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(150));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ChatMessage);
        setMessages(list);

        if (!msgSeededRef.current) {
          for (const msg of list) seenMsgIdsRef.current.add(msg.messageId);
          msgSeededRef.current = true;
        } else if (!readOnlyMonitor) {
          let hasIncoming = false;
          for (const msg of list) {
            if (!seenMsgIdsRef.current.has(msg.messageId)) {
              seenMsgIdsRef.current.add(msg.messageId);
              if (msg.senderId !== user.uid) hasIncoming = true;
            }
          }
          if (hasIncoming) {
            playNotificationSound('chat', true);
          }
        }

        // Mark unread messages from the other party as read
        if (!readOnlyMonitor) {
          for (const msg of list) {
            if (msg.senderId !== user.uid && !(msg.readBy || []).includes(user.uid)) {
              void updateDoc(doc(db, msgPath, msg.messageId), {
                readBy: arrayUnion(user.uid),
              }).catch(() => {});
            }
          }
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, msgPath);
      }
    );
    return unsubscribe;
  }, [order.orderId, user, readOnlyMonitor, db]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !chatIsOpen || !text.trim() || sending) return;
    setSending(true);
    setError('');
    const messageId = `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const msgPath = `conversations/${order.orderId}/messages`;
    const cleanText = text.trim().slice(0, 1000);
    const senderLabel = (profile?.displayName || user.displayName || (senderRole === 'rider' ? 'রাইডার' : 'ক্রেতা')).slice(0, 60);
    try {
      await setDoc(doc(db, msgPath, messageId), {
        messageId,
        orderId: order.orderId,
        senderId: user.uid,
        senderRole,
        senderName: senderLabel,
        text: cleanText,
        readBy: [user.uid],
        createdAt: serverTimestamp(),
      });
      setText('');

      // Dispatch real-time chat notification to the other participant (triggers sound + phone header notification)
      const recipientId =
        senderRole === 'customer'
          ? order.riderId || ''
          : senderRole === 'rider'
            ? order.customerId || ''
            : '';
      if (recipientId && recipientId !== user.uid) {
        const notifId = `NTF-${Date.now()}-CHAT-${Math.floor(Math.random() * 1000)}`;
        const title = (
          senderRole === 'rider'
            ? `রাইডারের মেসেজ: ${senderLabel} (${order.orderId})`
            : `ক্রেতার মেসেজ: ${senderLabel} (${order.orderId})`
        ).slice(0, 140);
        const body = cleanText.slice(0, 240);
        try {
          await setDoc(doc(db, 'notifications', notifId), {
            notificationId: notifId,
            recipientId,
            title,
            body,
            type: 'chat',
            orderId: order.orderId,
            isRead: false,
            createdAt: serverTimestamp(),
          });
        } catch (notifErr) {
          console.warn('Chat notification dispatch warning:', notifErr);
        }
      }
    } catch {
      setError('Chat is closed or you are no longer assigned to this order.');
    } finally {
      setSending(false);
    }
  };

  const formatTimestamp = (ts: unknown): string => {
    if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return 'Sending...';
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md flex flex-col max-h-[84vh] overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2 truncate">
              <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0" />
              {readOnlyMonitor ? 'Admin Chat Monitor' : 'Order Chat'}
            </h3>
            <p className="text-xs text-slate-500 font-mono truncate">
              {order.orderId} · {order.status} · {order.shopName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50 min-h-[280px]">
          {messages.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-10">
              {chatIsOpen
                ? 'No messages yet. Coordinate pickup or delivery details here.'
                : 'No messages were exchanged for this order.'}
            </p>
          ) : (
            messages.map((m) => {
              const mine = !readOnlyMonitor && m.senderId === user?.uid;
              const readByOther = (m.readBy || []).some((uid) => uid !== m.senderId);
              return (
                <div key={m.messageId} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <span className="text-[11px] text-slate-500 mb-0.5 px-1">
                    {m.senderName} · {m.senderRole}
                  </span>
                  <div
                    className={`max-w-[82%] px-3.5 py-2 rounded-lg text-sm ${
                      mine
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white border border-slate-200 text-slate-900'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    <div
                      className={`mt-1 flex items-center gap-1 text-[10px] ${
                        mine ? 'justify-end text-emerald-100' : 'justify-end text-slate-400'
                      }`}
                    >
                      <span>{formatTimestamp(m.createdAt)}</span>
                      {mine && (readByOther ? <CheckCheck className="w-3 h-3" /> : <Check className="w-3 h-3" />)}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {error && <p className="px-4 py-2 text-xs text-red-700 bg-red-50 border-t border-red-100">{error}</p>}

        {chatIsOpen ? (
          <form onSubmit={handleSend} className="p-3 border-t border-slate-200 bg-white flex gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              placeholder="Write a message..."
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="px-4 py-2 bg-emerald-700 text-white text-sm font-medium rounded-lg hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        ) : (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-100 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            {readOnlyMonitor
              ? 'Read-only dispute resolution archive.'
              : `Chat closed (${order.status}). History preserved.`}
          </div>
        )}
      </div>
    </div>
  );
};
