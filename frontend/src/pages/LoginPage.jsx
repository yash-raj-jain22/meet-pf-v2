import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Link2, Lock, Mail, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { authApi, legalApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredAuthTokens } from '@/api/client';
import { setUser } from '@/store/authSlice';
import { setThemePreference } from '@/store/themeSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import {
  GoogleSignInButton,
  readCachedAuthStatus,
  writeCachedAuthStatus,
} from '@/components/auth/GoogleSignInButton';
import { EmailOtpCard } from '@/components/auth/EmailOtpCard';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/surfaces';

export function LoginPage() {
  const [authMode, setAuthMode] = useState('password'); // 'password' | 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Explicitly unchecked optional newsletter opt-in
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);

  const [twoFaTempToken, setTwoFaTempToken] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');

  // Email OTP sign-in & verification challenge state
  const [otpChallenge, setOtpChallenge] = useState(null); // { purpose, email, expiresAt, resendAvailableAt }

  // Google account-linking & first-time Google signup legal consent states
  const [googleLinkChallenge, setGoogleLinkChallenge] = useState(null); // { linkToken, email, googleName, hasPassword }
  const [linkPassword, setLinkPassword] = useState('');
  const [link2fa, setLink2fa] = useState('');
  const [linkOtp, setLinkOtp] = useState('');
  const [linkMode, setLinkMode] = useState('password'); // 'password' | 'otp'

  const [googleConsentChallenge, setGoogleConsentChallenge] = useState(null); // { signupToken, email, name }
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acknowledgedPrivacy, setAcknowledgedPrivacy] = useState(false);

  const [loading, setLoading] = useState(false);

  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const redirectTo = searchParams.get('redirect') || '/';
  const handledOAuthRef = useRef('');

  const { data: authStatus } = useQuery({
    queryKey: ['auth-status'],
    queryFn: async () => {
      const data = await authApi.status();
      writeCachedAuthStatus(data);
      return data;
    },
    initialData: readCachedAuthStatus,
    staleTime: 300_000,
  });

  const { data: legalOverview } = useQuery({
    queryKey: ['legal-overview'],
    queryFn: legalApi.overview,
  });

  const completeSignIn = (user, accessToken, refreshToken) => {
    setStoredAuthTokens({ accessToken, refreshToken });
    dispatch(setUser(user));
    if (user?.preferences?.appearance?.theme) {
      dispatch(setThemePreference(user.preferences.appearance.theme));
    }
    toast.success(`Welcome back, ${user.name}`);
    navigate(redirectTo, { replace: true });
  };

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.login({ email, password, newsletterOptIn });
      if (res.requiresTwoFactor) {
        setTwoFaTempToken(res.tempToken);
        toast.info('Enter the 6-digit code from your authenticator app');
      } else if (res.requiresEmailVerification) {
        setOtpChallenge({
          purpose: 'register_verify',
          email: res.email || email,
          expiresAt: res.expiresAt,
        });
        toast.info('Please verify your email address using the 6-digit code sent to you.');
      } else {
        completeSignIn(res.user, res.accessToken, res.refreshToken);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to sign in'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestLoginOtp = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    try {
      const res = await authApi.requestOtp({ email: email.trim(), purpose: 'login_otp' });
      setOtpChallenge({
        purpose: 'login_otp',
        email: email.trim(),
        expiresAt: res.expiresAt,
        resendAvailableAt: res.resendAvailableAt,
      });
      toast.success('If an account exists for that email, a 6-digit sign-in code was sent.');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to send verification code'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtpSubmit = async (code) => {
    if (otpChallenge?.purpose === 'register_verify') {
      await authApi.verifyOtp({ email: otpChallenge.email, purpose: 'register_verify', code });
      const res = await authApi.login({ email: otpChallenge.email, password, newsletterOptIn });
      completeSignIn(res.user, res.accessToken, res.refreshToken);
      return;
    }
    const res = await authApi.loginWithOtp({
      email: otpChallenge.email,
      code,
      newsletterOptIn,
    });
    if (res.requiresTwoFactor) {
      setOtpChallenge(null);
      setTwoFaTempToken(res.tempToken);
      toast.info('Enter the 6-digit code from your authenticator app');
      return;
    }
    completeSignIn(res.user, res.accessToken, res.refreshToken);
  };

  useEffect(() => {
    const oauthError = searchParams.get('google_oauth_error');
    const oauthCode = searchParams.get('google_oauth_code');
    if (oauthError) {
      const next = new URLSearchParams(searchParams);
      next.delete('google_oauth_error');
      setSearchParams(next, { replace: true });
      toast.error(oauthError);
      return;
    }
    if (!oauthCode || handledOAuthRef.current === oauthCode) return;
    handledOAuthRef.current = oauthCode;

    const next = new URLSearchParams(searchParams);
    next.delete('google_oauth_code');
    setSearchParams(next, { replace: true });

    setLoading(true);
    authApi
      .exchangeGoogleCode(oauthCode)
      .then((res) => {
        if (res.requiresAccountLinking) {
          setGoogleLinkChallenge(res);
          setLinkMode(res.hasPassword ? 'password' : 'otp');
          toast.info('Confirm ownership of your existing account to link Google Sign-In');
        } else if (res.requiresConsent) {
          setGoogleConsentChallenge(res);
          setAcceptedTerms(false);
          setAcknowledgedPrivacy(false);
        } else {
          completeSignIn(res.user, res.accessToken, res.refreshToken);
        }
      })
      .catch((err) => {
        toast.error(getApiErrorMessage(err, 'Google Sign-In failed'));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [searchParams, setSearchParams]);

  const handleGoogleConsentComplete = async (e) => {
    e.preventDefault();
    if (!acceptedTerms || !acknowledgedPrivacy) {
      toast.error('Please accept the Terms and Privacy Policy to continue.');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.googleSignIn({
        signupToken: googleConsentChallenge.signupToken,
        acceptedTerms: true,
        acknowledgedPrivacy: true,
        acceptedTermsVersion: legalOverview?.requiredVersions?.terms || '1.0.0',
        acknowledgedPrivacyVersion: legalOverview?.requiredVersions?.privacy || '1.0.0',
        newsletterOptIn,
      });
      completeSignIn(res.user, res.accessToken, res.refreshToken);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLinkComplete = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.googleLink({
        linkToken: googleLinkChallenge.linkToken,
        password: linkMode === 'password' ? linkPassword : '',
        twoFactorCode: linkMode === 'password' ? link2fa : '',
        otpCode: linkMode === 'otp' ? linkOtp : '',
        newsletterOptIn,
      });
      toast.success('Google Sign-In safely linked to your account');
      completeSignIn(res.user, res.accessToken, res.refreshToken);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not verify ownership'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.verify2faLogin({ tempToken: twoFaTempToken, code: twoFaCode });
      completeSignIn(res.user, res.accessToken, res.refreshToken);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Invalid verification code'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="w-full max-w-md"
      >
        <div className="mb-8 flex flex-col items-center text-center">
          <MeridianLogo size={40} />
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Private, calm video meetings
          </p>
        </div>

        <Card className="p-7 shadow-[var(--shadow-md)]">
          {twoFaTempToken ? (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold">Two-factor verification</h1>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Enter your 6-digit TOTP code or a backup code
                  </p>
                </div>
              </div>

              <Input
                autoFocus
                required
                placeholder="000000"
                className="text-center font-mono text-lg tracking-widest"
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value)}
              />

              <Button type="submit" className="w-full" size="lg" loading={loading}>
                Verify &amp; Sign in
              </Button>

              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => {
                  setTwoFaTempToken('');
                  setTwoFaCode('');
                }}
              >
                Back to sign in
              </Button>
            </form>
          ) : googleLinkChallenge ? (
            <form onSubmit={handleGoogleLinkComplete} className="space-y-4">
              <div className="flex items-start gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                  <Link2 className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold">Confirm account linking</h1>
                  <p className="text-xs text-[var(--text-secondary)]">
                    An existing account matches <strong>{googleLinkChallenge.email}</strong>. Prove ownership before linking Google Sign-In.
                  </p>
                </div>
              </div>

              <div className="flex gap-1.5 rounded-lg bg-[var(--bg-surface-subtle)] p-1 text-xs">
                {googleLinkChallenge.hasPassword && (
                  <button
                    type="button"
                    onClick={() => setLinkMode('password')}
                    className={`flex-1 rounded-md py-1.5 font-medium cursor-pointer ${
                      linkMode === 'password' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Password
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLinkMode('otp')}
                  className={`flex-1 rounded-md py-1.5 font-medium cursor-pointer ${
                    linkMode === 'otp' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Email OTP
                </button>
              </div>

              {linkMode === 'password' ? (
                <div className="space-y-3">
                  <Input
                    type="password"
                    required
                    placeholder="Existing account password"
                    value={linkPassword}
                    onChange={(e) => setLinkPassword(e.target.value)}
                  />
                  <Input
                    placeholder="2FA code (if enabled on your account)"
                    value={link2fa}
                    onChange={(e) => setLink2fa(e.target.value)}
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={async () => {
                      try {
                        await authApi.requestOtp({
                          email: googleLinkChallenge.email,
                          purpose: 'google_link',
                        });
                        toast.success(`6-digit verification code sent to ${googleLinkChallenge.email}`);
                      } catch (err) {
                        toast.error(getApiErrorMessage(err));
                      }
                    }}
                  >
                    Send verification OTP to {googleLinkChallenge.email}
                  </Button>
                  <Input
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="6-digit OTP code"
                    className="text-center font-mono tracking-widest"
                    value={linkOtp}
                    onChange={(e) => setLinkOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </div>
              )}

              <Button type="submit" className="w-full" loading={loading}>
                Link Google &amp; Sign in
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => setGoogleLinkChallenge(null)}
              >
                Cancel
              </Button>
            </form>
          ) : googleConsentChallenge ? (
            <form onSubmit={handleGoogleConsentComplete} className="space-y-4">
              <div>
                <h1 className="text-lg font-semibold">Complete sign-up</h1>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Signing in as <strong>{googleConsentChallenge.email}</strong>. Review legal terms to create your private workspace.
                </p>
              </div>
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 p-3 text-xs">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                  />
                  <span>
                    I accept the{' '}
                    <Link to="/terms" target="_blank" className="text-[var(--accent-primary)] hover:underline">
                      Terms &amp; Conditions
                    </Link>
                    .
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acknowledgedPrivacy}
                    onChange={(e) => setAcknowledgedPrivacy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent-primary)]"
                  />
                  <span>
                    I acknowledge the{' '}
                    <Link to="/privacy-policy" target="_blank" className="text-[var(--accent-primary)] hover:underline">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>
              </div>
              <Button type="submit" className="w-full" loading={loading}>
                Create Account &amp; Continue
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => setGoogleConsentChallenge(null)}
              >
                Cancel
              </Button>
            </form>
          ) : otpChallenge ? (
            <EmailOtpCard
              email={otpChallenge.email}
              purpose={otpChallenge.purpose}
              title={otpChallenge.purpose === 'register_verify' ? 'Verify your email' : 'Enter sign-in code'}
              initialExpiresAt={otpChallenge.expiresAt}
              initialResendAt={otpChallenge.resendAvailableAt}
              onSubmitCode={handleVerifyOtpSubmit}
              onChangeEmail={() => setOtpChallenge(null)}
              loading={loading}
            />
          ) : (
            <div className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Sign in</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Use your Meridian account to host or join private meetings.
                </p>
              </div>

              {authStatus?.googleSignInEnabled && authStatus?.googleClientId && (
                <>
                  <GoogleSignInButton
                    clientId={authStatus.googleClientId}
                    mode="login"
                    redirectTo={redirectTo}
                    newsletterOptIn={newsletterOptIn}
                    disabled={loading}
                    text="signin_with"
                  />
                  <div className="relative flex items-center py-1 text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                    <div className="flex-1 border-t border-[var(--border-subtle)]" />
                    <span className="px-3">or continue with email</span>
                    <div className="flex-1 border-t border-[var(--border-subtle)]" />
                  </div>
                </>
              )}

              {authStatus?.emailOtpLoginEnabled !== false && (
                <div className="flex gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setAuthMode('password')}
                    className={`flex-1 rounded-lg py-1.5 font-medium cursor-pointer transition-colors ${
                      authMode === 'password'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('otp')}
                    className={`flex-1 rounded-lg py-1.5 font-medium cursor-pointer transition-colors ${
                      authMode === 'otp'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Email OTP
                  </button>
                </div>
              )}

              <form
                onSubmit={authMode === 'otp' ? handleRequestLoginOtp : handlePasswordLogin}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="login-email">
                    Email address
                  </label>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                {authMode === 'password' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="login-password">
                        Password
                      </label>
                      <Link
                        to="/forgot-password"
                        className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <Input
                      id="login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                )}

                {/* Clearly separated optional newsletter consent — unchecked by default */}
                <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/40 px-3 py-2.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    id="login-newsletter-optin"
                    type="checkbox"
                    checked={newsletterOptIn}
                    onChange={(e) => setNewsletterOptIn(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent-primary)] cursor-pointer"
                  />
                  <span>
                    Send me product updates, new features, and occasional announcements.{' '}
                    <span className="text-[var(--text-muted)]">(Optional)</span>
                  </span>
                </label>

                <Button type="submit" className="w-full" size="lg" loading={loading}>
                  {authMode === 'otp' ? <Mail className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  {authMode === 'otp' ? 'Send 6-digit sign-in code' : 'Sign in'}
                </Button>
              </form>

              <p className="text-center text-xs text-[var(--text-secondary)] pt-1">
                First time setting up?{' '}
                <Link
                  to={`/register${redirectTo !== '/' ? `?redirect=${encodeURIComponent(redirectTo)}` : ''}`}
                  className="font-medium text-[var(--accent-primary)] hover:underline"
                >
                  Create private account
                </Link>
              </p>

              <p className="text-center text-[11px] text-[var(--text-muted)]">
                Review our{' '}
                <Link to="/privacy-policy" className="text-[var(--accent-primary)] hover:underline">
                  Privacy Policy
                </Link>{' '}
                and{' '}
                <Link to="/terms" className="text-[var(--accent-primary)] hover:underline">
                  Terms and Conditions
                </Link>
                .
              </p>
            </div>
          )}
        </Card>

        <LegalFooter compact />
      </motion.div>
    </div>
  );
}
