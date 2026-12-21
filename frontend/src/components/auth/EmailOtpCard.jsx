import React, { useEffect, useState } from 'react';
import { KeyRound, MailCheck, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function EmailOtpCard({
  email,
  purpose = 'register_verify',
  title = 'Verify your email',
  subtitle = '',
  initialExpiresAt = null,
  initialResendAt = null,
  onVerified,
  onSubmitCode,
  onChangeEmail = null,
  onCancel = null,
  loading: externalLoading = false,
}) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resendSecondsLeft, setResendSecondsLeft] = useState(() => {
    if (!initialResendAt) return 0;
    return Math.max(0, Math.ceil((new Date(initialResendAt).getTime() - Date.now()) / 1000));
  });
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt);

  useEffect(() => {
    if (resendSecondsLeft <= 0) return undefined;
    const t = setInterval(() => {
      setResendSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [resendSecondsLeft]);

  const handleResend = async () => {
    setResending(true);
    setErrorMsg('');
    try {
      const res = await authApi.requestOtp({ email, purpose });
      if (res.expiresAt) setExpiresAt(res.expiresAt);
      if (res.resendAvailableAt) {
        setResendSecondsLeft(
          Math.max(1, Math.ceil((new Date(res.resendAvailableAt).getTime() - Date.now()) / 1000))
        );
      } else {
        setResendSecondsLeft(res.cooldownSeconds || 60);
      }
      toast.success(`A fresh 6-digit verification code was sent to ${email}`);
    } catch (err) {
      const retrySec = err?.response?.data?.error?.retryAfterSec;
      if (retrySec) setResendSecondsLeft(Number(retrySec));
      setErrorMsg(getApiErrorMessage(err, 'Could not resend verification code'));
    } finally {
      setResending(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    const cleaned = code.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setErrorMsg('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      if (onSubmitCode) {
        await onSubmitCode(cleaned);
      } else {
        const res = await authApi.verifyOtp({ email, purpose, code: cleaned });
        onVerified?.(res);
      }
    } catch (err) {
      setErrorMsg(getApiErrorMessage(err, 'Invalid or expired verification code'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleVerify} className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
          <MailCheck className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            {subtitle || (
              <>
                Enter the 6-digit code sent to{' '}
                <strong className="text-[var(--text-primary)]">{email}</strong>.
              </>
            )}
          </p>
        </div>
      </div>

      {expiresAt && (
        <div className="rounded-lg bg-[var(--bg-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
          Single-use code expires around {new Date(expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)]/50 px-3 py-2 text-xs text-[var(--danger)]">
          {errorMsg}
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-[var(--text-secondary)]">
          6-digit verification code
        </label>
        <Input
          autoFocus
          required
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          className="text-center font-mono text-xl tracking-[0.35em]"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </div>

      <Button type="submit" className="w-full" size="lg" loading={loading || externalLoading}>
        <KeyRound className="h-4 w-4" />
        Verify &amp; Continue
      </Button>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <button
          type="button"
          disabled={resendSecondsLeft > 0 || resending}
          onClick={handleResend}
          className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-primary)] hover:underline disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${resending ? 'animate-spin' : ''}`} />
          {resendSecondsLeft > 0
            ? `Resend code in ${resendSecondsLeft}s`
            : 'Resend verification code'}
        </button>

        {onChangeEmail && (
          <button
            type="button"
            onClick={onChangeEmail}
            className="text-[var(--text-secondary)] hover:underline cursor-pointer"
          >
            Use different email
          </button>
        )}

        {onCancel && !onChangeEmail && (
          <button
            type="button"
            onClick={onCancel}
            className="text-[var(--text-secondary)] hover:underline cursor-pointer"
          >
            Back
          </button>
        )}
      </div>
    </form>
  );
}
