import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/surfaces';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await authApi.forgotPassword(email);
      setSent(true);
      toast.success('If that account exists, a reset link has been queued');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to process request'));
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
          {sent ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                <Mail className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-semibold">Check your inbox</h1>
              <p className="text-sm text-[var(--text-secondary)]">
                If an account matches <strong>{email}</strong>, a password reset link was sent via Brevo.
              </p>
              <Link to="/login">
                <Button variant="secondary" className="w-full">
                  Return to sign in
                </Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Reset password</h1>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Enter your email to receive a 30-minute recovery link.
                </p>
              </div>
              <Input
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Button type="submit" className="w-full" size="lg" loading={loading}>
                Send reset link
              </Button>
              <Link
                to="/login"
                className="flex items-center justify-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] pt-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </form>
          )}
        </Card>

        <LegalFooter compact />
      </motion.div>
    </div>
  );
}
