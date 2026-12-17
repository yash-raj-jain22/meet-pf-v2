import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { motion } from 'framer-motion';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredAuthTokens } from '@/api/client';
import { setUser } from '@/store/authSlice';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/surfaces';

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get('redirect') || '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await authApi.register({ name, email, password });
      setStoredAuthTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      dispatch(setUser(res.user));
      toast.success('Your Meridian workspace is ready');
      navigate(redirectTo, { replace: true });
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to create account'));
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
            Set up your private video conferencing space
          </p>
        </div>

        <Card className="p-7 shadow-[var(--shadow-md)]">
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

            <Button type="submit" className="w-full" size="lg" loading={loading}>
              <UserPlus className="h-4 w-4" />
              Create account
            </Button>

            <p className="text-center text-xs text-[var(--text-secondary)] pt-2">
              Already have an account?{' '}
              <Link to="/login" className="font-medium text-[var(--accent-primary)] hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </Card>
      </motion.div>
    </div>
  );
}
