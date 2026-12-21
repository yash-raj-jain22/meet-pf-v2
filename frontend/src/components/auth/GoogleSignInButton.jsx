import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';

const LABELS = {
  signin_with: 'Sign in with Google',
  signup_with: 'Sign up with Google',
  continue_with: 'Continue with Google',
};

function GoogleMark() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.5 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.04v3.14C3.05 21.18 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.04A7.19 7.19 0 0 1 4.65 12c0-.71.13-1.4.38-2.04V6.82H1.04A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.04 5.18l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.83c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.04 6.82l3.99 3.14c.98-2.94 3.73-5.13 6.97-5.13Z"
      />
    </svg>
  );
}

export function GoogleSignInButton({
  clientId,
  disabled = false,
  text = 'continue_with',
  mode = 'login',
  redirectTo = '/',
  newsletterOptIn = false,
  acceptedTerms = false,
  acknowledgedPrivacy = false,
  onBeforeStart,
}) {
  const [starting, setStarting] = useState(false);

  if (!clientId) return null;

  const label = LABELS[text] || LABELS.continue_with;

  const handleClick = async () => {
    if (disabled || starting) return;
    if (onBeforeStart && onBeforeStart() === false) return;

    setStarting(true);
    try {
      const { authUrl } = await authApi.getGoogleAuthUrl({
        mode,
        redirect: redirectTo || '/',
        newsletterOptIn: Boolean(newsletterOptIn),
        acceptedTerms: Boolean(acceptedTerms),
        acknowledgedPrivacy: Boolean(acknowledgedPrivacy),
      });
      if (!authUrl) {
        throw new Error('Could not obtain Google Sign-In URL');
      }
      window.location.assign(authUrl);
    } catch (err) {
      setStarting(false);
      toast.error(getApiErrorMessage(err, 'Unable to start Google Sign-In'));
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || starting}
      className="flex h-10 w-full items-center justify-center gap-2.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] px-4 text-sm font-medium text-[var(--text-primary)] shadow-2xs transition-colors hover:bg-[var(--bg-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] disabled:pointer-events-none disabled:opacity-60 cursor-pointer"
    >
      {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleMark />}
      <span>{starting ? 'Redirecting to Google...' : label}</span>
    </button>
  );
}
