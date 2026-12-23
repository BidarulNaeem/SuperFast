import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppLang } from '../types';
import {
  getSystemNotificationPermission,
  playNotificationSound,
  registerNotificationServiceWorker,
  requestSystemNotificationPermission,
  showSystemNotification,
  supportsSystemNotifications,
} from '../lib/notifications';
import { SuperFastLogo } from './Logo';

interface MandatoryNotificationGateProps {
  lang: AppLang;
}

export const MandatoryNotificationGate: React.FC<MandatoryNotificationGateProps> = ({ lang }) => {
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getSystemNotificationPermission()
  );
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');

  // Pre-register Service Worker early so granting permission takes effect instantaneously
  useEffect(() => {
    void registerNotificationServiceWorker();
  }, []);

  // Automatically attempt the native browser prompt once on entry if state is still default
  useEffect(() => {
    if (perm !== 'default' || !supportsSystemNotifications()) return;
    let cancelled = false;
    try {
      const maybePromise = Notification.requestPermission();
      Promise.resolve(maybePromise)
        .then((result) => {
          if (cancelled) return;
          setPerm(result);
          if (result === 'granted') {
            void registerNotificationServiceWorker();
          }
        })
        .catch(() => {});
    } catch {
      // Browser requires a direct user click — button below handles it in 1 click
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const syncPermission = useCallback(() => {
    const current = getSystemNotificationPermission();
    setPerm(current);
    return current;
  }, []);

  // Lock body scroll while mandatory gate is active
  useEffect(() => {
    if (perm === 'granted') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [perm]);

  // Auto-detect permission changes (e.g. user enables notifications in browser settings and returns)
  useEffect(() => {
    if (perm === 'granted' || !supportsSystemNotifications()) return;

    const handleReturn = () => {
      if (document.visibilityState === 'visible') {
        const next = syncPermission();
        if (next === 'granted') {
          void registerNotificationServiceWorker();
        }
      }
    };

    window.addEventListener('focus', handleReturn);
    document.addEventListener('visibilitychange', handleReturn);

    let permStatus: PermissionStatus | null = null;
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          permStatus = status;
          status.onchange = () => {
            const next = syncPermission();
            if (next === 'granted') {
              void registerNotificationServiceWorker();
            }
          };
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('focus', handleReturn);
      document.removeEventListener('visibilitychange', handleReturn);
      if (permStatus) permStatus.onchange = null;
    };
  }, [perm, syncPermission]);

  const handleRequestPermission = async () => {
    setBusy(true);
    setHint('');
    try {
      const next = await requestSystemNotificationPermission();
      setPerm(next);
      if (next === 'granted') {
        playNotificationSound('test', true);
        void showSystemNotification({
          title: lang === 'bn' ? 'SuperFast নোটিফিকেশন চালু!' : 'SuperFast Alerts Enabled!',
          body:
            lang === 'bn'
              ? 'ধন্যবাদ! এখন অর্ডার, ডেলিভারি আপডেট ও মেসেজ শব্দসহ ফোনের হেডারে আসবে।'
              : 'Thanks! Orders, updates, and messages will now arrive with sound.',
          tag: 'sf-mandatory-ok',
          notifType: 'test',
        });
      } else if (next === 'denied') {
        setHint(
          lang === 'bn'
            ? 'ব্রাউজার নোটিফিকেশন ব্লক করা আছে। নিচের নির্দেশনা মেনে Allow করে দিন।'
            : 'Notifications are blocked by your browser. Follow the steps below to allow them.'
        );
      } else if (next === 'default') {
        setHint(
          lang === 'bn'
            ? 'অনুমতি পপ-আপ থেকে "Allow" / "অনুমতি দিন" সিলেক্ট করুন।'
            : 'Please tap "Allow" in the browser permission prompt.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecheck = () => {
    const current = syncPermission();
    if (current === 'granted') {
      playNotificationSound('test', true);
      void registerNotificationServiceWorker();
      return;
    }
    setHint(
      current === 'denied'
        ? lang === 'bn'
          ? 'এখনো ব্লক করা আছে। ব্রাউজার সেটিংস থেকে Allow করে পেজটি রিফ্রেশ করুন।'
          : 'Still blocked. Allow notifications in browser settings and refresh.'
        : lang === 'bn'
          ? 'এখনো চালু হয়নি। উপরের "নোটিফিকেশন চালু করুন" বাটনে চাপুন।'
          : 'Not enabled yet. Tap "Enable Notifications" above.'
    );
  };

  // Already granted — app is completely unlocked
  if (perm === 'granted') return null;

  const isDenied = perm === 'denied';
  const isUnsupported = perm === 'unsupported';
  const isEmbedded = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  return (
    <div
      className="fixed inset-0 z-[200] bg-white flex items-center justify-center p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mandatory-notif-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-6 sm:p-7 space-y-5 text-center">
        <div className="flex justify-center">
          <SuperFastLogo />
        </div>

        <div
          className={`w-16 h-16 mx-auto rounded-2xl flex items-center justify-center ${
            isDenied || isUnsupported
              ? 'bg-red-50 text-red-600 border border-red-200'
              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          }`}
        >
          {isDenied || isUnsupported ? (
            <ShieldAlert className="w-8 h-8" />
          ) : (
            <BellRing className="w-8 h-8 animate-bounce" />
          )}
        </div>

        <div className="space-y-2">
          <h2 id="mandatory-notif-title" className="text-xl font-bold text-slate-900">
            {isUnsupported
              ? lang === 'bn'
                ? 'এই ব্রাউজারে নোটিফিকেশন সাপোর্ট নেই'
                : 'Notifications Not Supported Here'
              : isDenied
                ? lang === 'bn'
                  ? 'নোটিফিকেশন ব্লক করা আছে'
                  : 'Notifications Are Blocked'
                : lang === 'bn'
                  ? 'নোটিফিকেশন চালু করা বাধ্যতামূলক'
                  : 'Notifications Are Required'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isUnsupported
              ? lang === 'bn'
                ? 'SuperFast ব্যবহার করতে Google Chrome বা Safari ব্রাউজারে ওয়েবসাইটটি খুলুন এবং ফোনের নোটিফিকেশন চালু করুন।'
                : 'Please open SuperFast in Google Chrome or Safari and enable notifications to use the app.'
              : isDenied
                ? lang === 'bn'
                  ? 'আপনার ফোনের নোটিফিকেশন বন্ধ/ব্লক থাকায় অ্যাপটি ব্যবহার করা যাচ্ছে না। নিচের নিয়মে Allow করে নিলেই সাথে সাথে অ্যাপ খুলে যাবে।'
                  : 'SuperFast requires notifications to be enabled. Allow them in your browser settings to continue.'
                : lang === 'bn'
                  ? 'নতুন অর্ডার, ডেলিভারি আপডেট এবং চ্যাট মেসেজ শব্দসহ ফোনের হেডারে পাওয়ার জন্য নোটিফিকেশন চালু করা বাধ্যতামূলক। চালু না করলে এই অ্যাপ ব্যবহার করা যাবে না।'
                  : 'Enabling phone notifications is mandatory so you never miss orders, delivery updates, or chat messages.'}
          </p>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-left space-y-2 text-xs text-slate-700">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              {lang === 'bn'
                ? 'কাস্টমার অর্ডার করলে সাথে সাথে রাইডারের ফোনে শব্দ ও হেডারে অ্যালার্ট যাবে।'
                : 'Riders immediately get sound & header alerts when a new order arrives.'}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              {lang === 'bn'
                ? 'অর্ডার গ্রহণ, বাতিল বা দোকান বন্ধের আপডেট ক্রেতার ফোনে সাথে সাথে পৌঁছাবে।'
                : 'Customers instantly receive order status and shop-closed updates.'}
            </span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              {lang === 'bn'
                ? 'ক্রেতা ও রাইডারের চ্যাট মেসেজ এলেও শব্দসহ নোটিফিকেশন দেখাবে।'
                : 'Incoming chat messages trigger sound and notification bar alerts.'}
            </span>
          </div>
        </div>

        {(isDenied || isEmbedded) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-left text-xs text-amber-950 space-y-1.5">
            {isDenied && (
              <>
                <p className="font-bold">
                  {lang === 'bn' ? 'কীভাবে Allow করবেন:' : 'How to allow notifications:'}
                </p>
                <ol className="list-decimal list-inside space-y-1 text-amber-900">
                  <li>
                    {lang === 'bn'
                      ? 'ব্রাউজারের অ্যাড্রেস বারের বাম পাশের তালা / সেটিংস আইকনে ট্যাপ করুন।'
                      : 'Tap the lock/settings icon next to the website address.'}
                  </li>
                  <li>
                    {lang === 'bn'
                      ? 'Permissions → Notifications এ গিয়ে "Allow" সিলেক্ট করুন।'
                      : 'Go to Permissions → Notifications and choose "Allow".'}
                  </li>
                  <li>
                    {lang === 'bn'
                      ? 'এরপর নিচের "আবার যাচাই করুন" বাটনে চাপুন বা পেজ রিফ্রেশ করুন।'
                      : 'Then tap "Re-check Status" below or refresh the page.'}
                  </li>
                </ol>
              </>
            )}
            {isEmbedded && (
              <p className="text-[11px] text-amber-900 pt-1">
                {lang === 'bn'
                  ? 'নোট: কোনো প্রিভিউ ফ্রেম বা ইন-অ্যাপ ব্রাউজারের ভেতরে ব্রাউজার নোটিফিকেশন পপ-আপ ব্লক করতে পারে। সরাসরি নতুন ট্যাবে/Chrome ব্রাউজারে খুললে সহজেই Allow করা যাবে।'
                  : 'Note: Embedded preview frames can block notification prompts. Open directly in a new tab / Chrome to grant permission.'}
              </p>
            )}
          </div>
        )}

        {hint && (
          <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {hint}
          </p>
        )}

        <div className="space-y-2.5 pt-1">
          {!isUnsupported && !isDenied ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRequestPermission()}
              className="w-full py-3.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
            >
              <BellRing className="w-4 h-4" />
              {busy
                ? lang === 'bn'
                  ? 'অনুমতি চালু হচ্ছে...'
                  : 'Enabling...'
                : lang === 'bn'
                  ? 'Allow করুন — নোটিফিকেশন চালু করুন'
                  : 'Allow Notifications'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRecheck}
              className="w-full py-3 px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {lang === 'bn' ? 'আবার যাচাই করুন' : 'Re-check Status'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
