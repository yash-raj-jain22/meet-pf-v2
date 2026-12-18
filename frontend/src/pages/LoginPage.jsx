import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { motion } from 'framer-motion';
import { Lock, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredAuthTokens } from '@/api/client';
import { setUser } from '@/store/authSlice';
import { setThemePreference } from '@/store/themeSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/surfaces';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [twoFaTempToken, setTwoFaTempToken] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');
  const [loading, setLoading] = useState(false);

  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get('redirect') || '/';

  const completeSignIn = (user, accessToken, refreshToken) => {
    setStoredAuthTokens({ accessToken, refreshToken });
    dispatch(setUser(user));
    if (user?.preferences?.appearance?.theme) {
      dispatch(setThemePreference(user.preferences.appearance.theme));
    }
    toast.success(`Welcome back, ${user.name}`);
    navigate(redirectTo, { replace: true });
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.login({ email, password });
      if (res.requiresTwoFactor) {
        setTwoFaTempToken(res.tempToken);
        toast.info('Enter the 6-digit code from your authenticator app');
      } else {
        completeSignIn(res.user, res.accessToken, res.refreshToken);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to sign in'));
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
          {!twoFaTempToken ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Sign in</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Use your Meridian account to host or join private meetings.
                </p>
              </div>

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

              <Button type="submit" className="w-full" size="lg" loading={loading}>
                <Lock className="h-4 w-4" />
                Sign in
              </Button>

              <p className="text-center text-xs text-[var(--text-secondary)] pt-2">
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
            </form>
          ) : (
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
                Verify & Sign in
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
          )}
        </Card>

        <LegalFooter compact />
      </motion.div>
    </div>
  );
}
