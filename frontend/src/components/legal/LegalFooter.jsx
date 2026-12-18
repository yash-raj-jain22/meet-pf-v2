import React from 'react';
import { Link } from 'react-router-dom';

export const LEGAL_LINKS = [
  { to: '/privacy-policy', label: 'Privacy Policy' },
  { to: '/terms', label: 'Terms & Conditions' },
  { to: '/recording-policy', label: 'Recording Policy' },
  { to: '/cookie-policy', label: 'Cookie Policy' },
  { to: '/data-deletion', label: 'Data Deletion' },
  { to: '/acceptable-use', label: 'Acceptable Use' },
  { to: '/legal/contact', label: 'Contact' },
];

export function LegalFooter({ compact = false, className = '' }) {
  if (compact) {
    return (
      <footer
        aria-label="Legal navigation"
        className={`mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--text-muted)] ${className}`}
      >
        {LEGAL_LINKS.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="hover:text-[var(--text-primary)] hover:underline underline-offset-2 transition-colors"
          >
            {item.label}
          </Link>
        ))}
      </footer>
    );
  }

  return (
    <footer
      aria-label="Site footer"
      className={`border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 ${className}`}
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 sm:px-6 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
          <span className="font-medium text-[var(--text-secondary)]">Meridian</span>
          <span>·</span>
          <span>Private video conferencing</span>
        </div>

        <nav
          aria-label="Legal links"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-secondary)]"
        >
          {LEGAL_LINKS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="hover:text-[var(--accent-primary)] hover:underline underline-offset-2 transition-colors"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
