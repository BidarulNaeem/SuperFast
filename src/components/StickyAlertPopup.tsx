import React from 'react';
import { BellRing, CheckCircle2, MessageSquare, ShoppingBag, X } from 'lucide-react';
import { AppNotification } from '../types';

interface StickyAlertPopupProps {
  alerts: AppNotification[];
  onAcknowledge: (notif: AppNotification, openTarget: boolean) => void;
  onDismissAll: () => void;
}

export const StickyAlertPopup: React.FC<StickyAlertPopupProps> = ({
  alerts,
  onAcknowledge,
  onDismissAll,
}) => {
  if (alerts.length === 0) return null;

  const current = alerts[0];
  const isOrderRequest = current.type === 'order_request';
  const isChat = current.type === 'chat';
  const isAccepted = current.type === 'rider_accepted';

  const tone = isOrderRequest
    ? {
        headerBg: 'bg-red-600',
        ring: 'border-red-500',
        iconBg: 'bg-red-100 text-red-700',
        btnBg: 'bg-red-600 hover:bg-red-700',
        badge: 'নতুন অর্ডার এসেছে!',
      }
    : isChat
      ? {
          headerBg: 'bg-blue-700',
          ring: 'border-blue-500',
          iconBg: 'bg-blue-100 text-blue-700',
          btnBg: 'bg-blue-700 hover:bg-blue-800',
          badge: 'নতুন মেসেজ এসেছে!',
        }
      : isAccepted
        ? {
            headerBg: 'bg-emerald-700',
            ring: 'border-emerald-500',
            iconBg: 'bg-emerald-100 text-emerald-700',
            btnBg: 'bg-emerald-700 hover:bg-emerald-800',
            badge: 'অর্ডার গ্রহণ হয়েছে!',
          }
        : {
            headerBg: 'bg-slate-900',
            ring: 'border-slate-500',
            iconBg: 'bg-slate-100 text-slate-800',
            btnBg: 'bg-emerald-700 hover:bg-emerald-800',
            badge: 'গুরুত্বপূর্ণ আপডেট',
          };

  const IconComp = isOrderRequest
    ? ShoppingBag
    : isChat
      ? MessageSquare
      : isAccepted
        ? CheckCircle2
        : BellRing;

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/65 flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
    >
      <div
        className={`w-full max-w-md bg-white rounded-2xl border-2 ${tone.ring} shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150`}
      >
        <div className={`${tone.headerBg} text-white px-5 py-3.5 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 font-bold text-sm">
            <BellRing className="w-5 h-5 animate-bounce shrink-0" />
            <span>{tone.badge}</span>
            {alerts.length > 1 && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-white/25 text-xs font-mono">
                +{alerts.length - 1}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onAcknowledge(current, false)}
            aria-label="বন্ধ করুন"
            className="p-1 rounded-lg hover:bg-white/20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className={`w-12 h-12 rounded-xl ${tone.iconBg} flex items-center justify-center shrink-0`}>
              <IconComp className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-base font-bold text-slate-900 leading-snug">{current.title}</h3>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{current.body}</p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            এই নোটিফিকেশনটি ক্লিক না করা পর্যন্ত স্ক্রিন থেকে সরবে না।
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onAcknowledge(current, true)}
              className={`flex-1 min-w-[140px] py-2.5 px-4 text-sm font-bold text-white rounded-xl ${tone.btnBg} cursor-pointer shadow-sm`}
            >
              দেখুন ও বন্ধ করুন
            </button>
            <button
              type="button"
              onClick={() => onAcknowledge(current, false)}
              className="py-2.5 px-4 text-sm font-semibold border border-slate-300 text-slate-800 rounded-xl hover:bg-slate-50 cursor-pointer"
            >
              ঠিক আছে
            </button>
          </div>

          {alerts.length > 1 && (
            <button
              type="button"
              onClick={onDismissAll}
              className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer pt-1"
            >
              সবগুলো ({alerts.length}টি) বন্ধ করুন
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
