import React, { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { AppLang } from '../types';

interface OrderCountdownProps {
  expiresAtMs: number;
  lang: AppLang;
  onExpire?: () => void;
  compact?: boolean;
}

export const OrderCountdown: React.FC<OrderCountdownProps> = ({
  expiresAtMs,
  lang,
  onExpire,
  compact = false,
}) => {
  const [now, setNow] = useState(() => Date.now());
  const firedRef = useRef(false);

  useEffect(() => {
    firedRef.current = false;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresAtMs]);

  const remainingMs = Math.max(0, expiresAtMs - now);

  useEffect(() => {
    if (remainingMs === 0 && !firedRef.current) {
      firedRef.current = true;
      onExpire?.();
    }
  }, [remainingMs, onExpire]);

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const isExpired = remainingMs === 0;
  const isUrgent = !isExpired && remainingMs <= 60_000;
  const isWarning = !isExpired && !isUrgent && remainingMs <= 120_000;

  const tone = isExpired
    ? 'text-red-700 bg-red-50 border-red-200'
    : isUrgent
      ? 'text-red-700 bg-red-50 border-red-200'
      : isWarning
        ? 'text-amber-800 bg-amber-50 border-amber-200'
        : 'text-emerald-800 bg-emerald-50 border-emerald-200';

  return (
    <span
      className={`inline-flex items-center gap-1.5 border rounded-md font-mono font-semibold tabular-nums ${tone} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <Clock className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
      {isExpired
        ? lang === 'bn'
          ? 'সময় শেষ · অটো ক্যানসেল হচ্ছে'
          : 'Expired · Cancelling'
        : lang === 'bn'
          ? `${formatted} বাকি`
          : `${formatted} left`}
    </span>
  );
};
