import React from 'react';
import { cn } from '@/lib/utils';

export function MeridianLogo({ size = 32, showWordmark = true, className }) {
  return (
    <div className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <rect width="36" height="36" rx="10" fill="url(#meridianGrad)" />
        <path
          d="M9.5 22.5C9.5 16.701 14.201 12 20 12C22.4 12 24.6 12.8 26.35 14.15"
          stroke="white"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M26.5 13.5C26.5 19.299 21.799 24 16 24C13.6 24 11.4 23.2 9.65 21.85"
          stroke="rgba(255,255,255,0.72)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="18" cy="18" r="2.75" fill="white" />
        <defs>
          <linearGradient id="meridianGrad" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2563EB" />
            <stop offset="1" stopColor="#4F46E5" />
          </linearGradient>
        </defs>
      </svg>
      {showWordmark && (
        <span className="text-[19px] font-semibold tracking-tight text-[var(--text-primary)]">
          Meridian
        </span>
      )}
    </div>
  );
}
