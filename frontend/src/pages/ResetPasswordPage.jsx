import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/surfaces';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const navigate = useNavigate();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      await authApi.resetPassword({ token, newPassword });
      toast.success('Password updated. Sign in with your new password.');
      navigate('/login');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Invalid or expired reset link'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md"
      >
        <div className="mb-8 flex flex-col items-center text-center">
          <MeridianLogo size={40} />
        </div>
        <Card className="p-7 shadow-[var(--shadow-md)] space-y-4">
          {!token ? (
            <div className="text-center space-y-3">
              <h1 className="text-xl font-semibold">Invalid reset link</h1>
              <p className="text-sm text-[var(--text-secondary)]">
                This password reset link is missing its token.
              </p>
              <Link to="/forgot-password">
                <Button variant="secondary" className="w-full">
                  Request a new link
                </Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Choose new password</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Must be at least 8 characters. Active sessions will be signed out.
                </p>
              </div>
              <Input
                type="password"
                required
                minLength={8}
                placeholder="New password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <Input
                type="password"
                required
                minLength={8}
                placeholder="Confirm new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              <Button type="submit" className="w-full" size="lg" loading={loading}>
                <KeyRound className="h-4 w-4" />
                Reset password
              </Button>
            </form>
          )}
        </Card>

        <LegalFooter compact />
      </motion.div>
    </div>
  );
}
