import React from 'react';

interface LogoProps {
  compact?: boolean;
  dark?: boolean;
}

export const SuperFastLogo: React.FC<LogoProps> = ({ compact = false, dark = false }) => {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="36" height="36" rx="9" fill={dark ? '#10B981' : '#047857'} />
        <path
          d="M9.5 21L19.5 9.5L17.5 17H26.5L16.5 26.5L18.5 19H9.5V21Z"
          fill={dark ? '#064E3B' : '#FFFFFF'}
        />
      </svg>
      {!compact && (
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
