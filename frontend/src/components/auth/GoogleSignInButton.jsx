import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';

const AUTH_STATUS_CACHE_KEY = 'meridian_auth_status_cache_v1';
const AUTH_STATUS_CACHE_TTL_MS = 5 * 60 * 1000;

export function readCachedAuthStatus() {
  try {
    const raw = sessionStorage.getItem(AUTH_STATUS_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!parsed?.data || !parsed?.savedAt) return undefined;
    if (Date.now() - parsed.savedAt > AUTH_STATUS_CACHE_TTL_MS) return undefined;
    return parsed.data;
  } catch {
    return undefined;
  }
}

export function writeCachedAuthStatus(data) {
  try {
    if (!data) return;
    sessionStorage.setItem(
      AUTH_STATUS_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // ignore storage errors
  }
}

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
  const clickedRef = useRef(false);
  const prefetchRef = useRef({ key: '', authUrl: '', promise: null });

  const requestKey = `${clientId || ''}|${mode}|${redirectTo || '/'}|${Boolean(newsletterOptIn)}|${Boolean(acceptedTerms)}|${Boolean(acknowledgedPrivacy)}`;
  const shouldPrefetch =
    Boolean(clientId) &&
    !disabled &&
    (mode === 'login' || (Boolean(acceptedTerms) && Boolean(acknowledgedPrivacy)));

  useEffect(() => {
    if (!shouldPrefetch) return undefined;
    if (prefetchRef.current.key === requestKey && (prefetchRef.current.authUrl || prefetchRef.current.promise)) {
      return undefined;
    }

    let cancelled = false;
    const promise = authApi
      .getGoogleAuthUrl({
        mode,
        redirect: redirectTo || '/',
        newsletterOptIn: Boolean(newsletterOptIn),
        acceptedTerms: Boolean(acceptedTerms),
        acknowledgedPrivacy: Boolean(acknowledgedPrivacy),
      })
      .then((res) => {
        if (!cancelled && res?.authUrl) {
          prefetchRef.current = { key: requestKey, authUrl: res.authUrl, promise: null };
        }
        return res?.authUrl || '';
      })
      .catch(() => {
        if (!cancelled && prefetchRef.current.key === requestKey) {
          prefetchRef.current = { key: '', authUrl: '', promise: null };
        }
        return '';
      });

    prefetchRef.current = { key: requestKey, authUrl: '', promise };
    return () => {
      cancelled = true;
    };
  }, [shouldPrefetch, requestKey, mode, redirectTo, newsletterOptIn, acceptedTerms, acknowledgedPrivacy]);

  if (!clientId) return null;

  const label = LABELS[text] || LABELS.continue_with;

  const handleClick = async () => {
    if (disabled || starting || clickedRef.current) return;
    if (onBeforeStart && onBeforeStart() === false) return;

    clickedRef.current = true;
    setStarting(true);
    try {
      let authUrl = '';
      if (prefetchRef.current.key === requestKey) {
        if (prefetchRef.current.authUrl) {
          authUrl = prefetchRef.current.authUrl;
        } else if (prefetchRef.current.promise) {
          authUrl = await prefetchRef.current.promise;
        }
      }

      if (!authUrl) {
        const res = await authApi.getGoogleAuthUrl({
          mode,
          redirect: redirectTo || '/',
          newsletterOptIn: Boolean(newsletterOptIn),
          acceptedTerms: Boolean(acceptedTerms),
          acknowledgedPrivacy: Boolean(acknowledgedPrivacy),
        });
        authUrl = res?.authUrl || '';
      }

      if (!authUrl) {
        throw new Error('Could not obtain Google Sign-In URL');
      }
      window.location.assign(authUrl);
    } catch (err) {
      clickedRef.current = false;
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
