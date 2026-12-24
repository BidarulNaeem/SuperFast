import React from 'react';

interface LogoProps {
  compact?: boolean;
  dark?: boolean;
  logoUrl?: string;
  showText?: boolean;
}

export const SuperFastLogo: React.FC<LogoProps> = ({
  compact = false,
  dark = false,
  logoUrl,
  showText = true,
}) => {
  const cleanUrl = (logoUrl || '').trim();
  const shouldShowText = !compact && showText;

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      {cleanUrl ? (
        <img
          src={cleanUrl}
          alt="SuperFast"
          className={`h-9 w-auto object-contain rounded-lg shrink-0 ${
            shouldShowText ? 'max-w-[120px]' : 'max-w-[180px]'
          }`}
        />
      ) : (
        <svg
          width="30"
          height="30"
          viewBox="0 0 36 36"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect
            width="36"
            height="36"
            rx="9"
            style={{ fill: dark ? 'var(--color-brand-500, #10B981)' : 'var(--color-brand-700, #047857)' }}
          />
          <path
            d="M9.5 21L19.5 9.5L17.5 17H26.5L16.5 26.5L18.5 19H9.5V21Z"
            fill={dark ? '#0f172a' : '#FFFFFF'}
          />
        </svg>
      )}
      {shouldShowText && (
        <span
          className={`font-display text-lg font-bold tracking-tight ${
            dark ? 'text-white' : 'text-slate-900'
          }`}
        >
          Super<span className={dark ? 'text-emerald-400' : 'text-emerald-700'}>Fast</span>
        </span>
      )}
    </span>
  );
};
