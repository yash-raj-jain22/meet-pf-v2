import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { authApi, legalApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredAuthTokens } from '@/api/client';
import { setUser } from '@/store/authSlice';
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

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Explicitly unchecked by default — never preselect consent or marketing checkboxes
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acknowledgedPrivacy, setAcknowledgedPrivacy] = useState(false);
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);

  const [verifyStep, setVerifyStep] = useState(null); // { email }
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

  const termsVersion = legalOverview?.requiredVersions?.terms || '1.0.0';
  const privacyVersion = legalOverview?.requiredVersions?.privacy || '1.0.0';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!acceptedTerms || !acknowledgedPrivacy) {
      toast.error('Please accept the Terms and Conditions and acknowledge the Privacy Policy.');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.register({
        name,
        email,
        password,
        acceptedTerms: true,
        acknowledgedPrivacy: true,
        acceptedTermsVersion: termsVersion,
        acknowledgedPrivacyVersion: privacyVersion,
        newsletterOptIn,
      });
      setStoredAuthTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      dispatch(setUser(res.user));
      if (res.verificationRecommended) {
        setVerifyStep({ email });
        toast.info('Account created! Enter the 6-digit OTP code sent to verify your email.');
      } else {
        toast.success('Your Meridian workspace is ready');
        navigate(redirectTo, { replace: true });
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to create account'));
    } finally {
      setLoading(false);
    }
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
          toast.info('An account with this email already exists — sign in to link Google.');
          navigate('/login', { replace: true });
          return;
        }
        if (res.requiresConsent) {
          toast.info('Please accept the Terms and Privacy Policy to finish creating your account.');
          return;
        }
        setStoredAuthTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
        dispatch(setUser(res.user));
        toast.success('Your Meridian workspace is ready');
        navigate(redirectTo, { replace: true });
      })
      .catch((err) => {
        toast.error(getApiErrorMessage(err, 'Google sign-up failed'));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [searchParams, setSearchParams, dispatch, navigate, redirectTo]);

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
            Set up your private video conferencing space
          </p>
        </div>

        <Card className="p-7 shadow-[var(--shadow-md)]">
          {verifyStep ? (
            <EmailOtpCard
              email={verifyStep.email}
              purpose="register_verify"
              title="Verify your email address"
              subtitle={`Enter the 6-digit verification code sent to ${verifyStep.email}.`}
              onVerified={(res) => {
                if (res.user) dispatch(setUser(res.user));
                toast.success('Email verified! Welcome to Meridian.');
                navigate(redirectTo, { replace: true });
              }}
              onCancel={() => navigate(redirectTo, { replace: true })}
            />
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Create account</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  The first account created becomes the private owner.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="reg-name">
                  Full name
                </label>
                <Input
                  id="reg-name"
                  required
                  placeholder="Alex Morgan"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="reg-email">
                  Email address
                </label>
                <Input
                  id="reg-email"
                  type="email"
                  required
                  placeholder="alex@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]" htmlFor="reg-password">
                  Password (min. 8 characters)
                </label>
                <Input
                  id="reg-password"
                  type="password"
                  required
                  minLength={8}
                  placeholder="Create a strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 p-3.5 text-xs text-[var(--text-secondary)]">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    id="reg-accept-terms"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)] cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    I accept the{' '}
                    <Link
                      to="/terms"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Terms and Conditions
                    </Link>{' '}
                    (v{termsVersion}) and{' '}
                    <Link
                      to="/acceptable-use"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Acceptable Use Policy
                    </Link>
                    .
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    id="reg-ack-privacy"
                    type="checkbox"
                    checked={acknowledgedPrivacy}
                    onChange={(e) => setAcknowledgedPrivacy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)] cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    I acknowledge the{' '}
                    <Link
                      to="/privacy-policy"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Privacy Policy
                    </Link>{' '}
                    (v{privacyVersion}) and{' '}
                    <Link
                      to="/recording-policy"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Recording &amp; Consent Policy
                    </Link>
                    .
                  </span>
                </label>
              </div>

              {/* Visually separated optional newsletter subscription opt-in */}
              <label className="flex items-start gap-2.5 rounded-xl border border-dashed border-[var(--border-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  id="reg-newsletter-optin"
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
                <UserPlus className="h-4 w-4" />
                Create account
              </Button>

              {authStatus?.googleSignInEnabled && authStatus?.googleClientId && (
                <div className="pt-1 space-y-2">
                  <div className="text-center text-[11px] text-[var(--text-muted)]">or sign up with Google</div>
                  <GoogleSignInButton
                    clientId={authStatus.googleClientId}
                    mode="register"
                    redirectTo={redirectTo}
                    newsletterOptIn={newsletterOptIn}
                    acceptedTerms={acceptedTerms}
                    acknowledgedPrivacy={acknowledgedPrivacy}
                    onBeforeStart={() => {
                      if (!acceptedTerms || !acknowledgedPrivacy) {
                        toast.error('Please check the Terms and Privacy boxes before signing up with Google.');
                        return false;
                      }
                      return true;
                    }}
                    disabled={loading}
                    text="signup_with"
                  />
                </div>
              )}

              <p className="text-center text-xs text-[var(--text-secondary)] pt-2">
                Already have an account?{' '}
                <Link to="/login" className="font-medium text-[var(--accent-primary)] hover:underline">
                  Sign in
                </Link>
              </p>
            </form>
          )}
        </Card>

        <LegalFooter compact />
      </motion.div>
    </div>
  );
}
