import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card } from '@/components/ui/surfaces';

export function AdminAuthSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-auth-settings'],
    queryFn: adminApi.authSettings,
  });

  const [form, setForm] = useState(null);

  useEffect(() => {
    if (data?.settings && !form) {
      setForm({ ...data.settings });
    }
  }, [data?.settings, form]);

  const saveMutation = useMutation({
    mutationFn: () => adminApi.saveAuthSettings(form),
    onSuccess: (res) => {
      setForm(res.settings);
      toast.success('Authentication & Email OTP settings updated');
      queryClient.invalidateQueries({ queryKey: ['admin-auth-settings'] });
      queryClient.invalidateQueries({ queryKey: ['auth-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !form) {
    return <Card className="p-6 text-sm">Loading authentication settings...</Card>;
  }

  return (
    <div className="space-y-5 text-xs">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-[var(--accent-primary)]" />
          Authentication, Google Sign-In &amp; Email OTP
        </h2>
        <p className="text-[var(--text-secondary)]">
          Manage Google Identity Services Sign-In, Email OTP verification, and registration controls. Server validates all ID tokens &amp; OTP hashes independently.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold text-sm">Google Sign-In</div>
            <div className="text-[var(--text-muted)]">
              Uses Google Identity Services with server-side ID token verification and ownership checks before account linking.
            </div>
          </div>
          <Switch
            checked={Boolean(form.googleSignInEnabled)}
            onCheckedChange={(v) => setForm({ ...form, googleSignInEnabled: v })}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Google OAuth Client ID (public GIS ID)</label>
            <Input
              value={form.googleClientId || ''}
              onChange={(e) => setForm({ ...form, googleClientId: e.target.value })}
              placeholder="xxxxxxxx.apps.googleusercontent.com"
            />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3 py-2">
            <div>
              <div className="font-medium">Allow New Sign-Ups via Google</div>
              <div className="text-[11px] text-[var(--text-muted)]">Requires explicit Terms &amp; Privacy acceptance</div>
            </div>
            <Switch
              checked={Boolean(form.allowAutoSignupWithGoogle)}
              onCheckedChange={(v) => setForm({ ...form, allowAutoSignupWithGoogle: v })}
            />
          </div>
        </div>

        <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3 text-[11px] space-y-1 text-[var(--text-secondary)]">
          <div className="font-semibold text-[var(--text-primary)]">Google Cloud Configuration Checklist:</div>
          <div>1. Configure OAuth Consent Screen &amp; Authorized JavaScript origins for your Vercel + localhost URLs.</div>
          <div>2. Do NOT use user Sign-In tokens to send Gmail API emails — Gmail API sending uses its own dedicated admin OAuth connection.</div>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold text-sm flex items-center gap-2">
              Email OTP Verification &amp; Sign-In
              <Badge variant="accent">High Priority Queue</Badge>
            </div>
            <div className="text-[var(--text-muted)]">
              Cryptographic 6-digit single-use codes hashed at rest, rate-limited with resend cooldowns.
            </div>
          </div>
          <Switch
            checked={Boolean(form.emailOtpLoginEnabled)}
            onCheckedChange={(v) => setForm({ ...form, emailOtpLoginEnabled: v })}
          />
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] p-3">
          <div>
            <div className="font-medium">Require Email OTP Verification on Password Login</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              When enabled, unverified password accounts must verify a 6-digit Email OTP before completing sign-in.
            </div>
          </div>
          <Switch
            checked={Boolean(form.requireEmailVerification)}
            onCheckedChange={(v) => setForm({ ...form, requireEmailVerification: v })}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">OTP Expiry (minutes)</label>
            <Input
              type="number"
              min={3}
              max={30}
              value={form.otpExpiryMinutes ?? 10}
              onChange={(e) => setForm({ ...form, otpExpiryMinutes: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Resend Cooldown (seconds)</label>
            <Input
              type="number"
              min={15}
              max={300}
              value={form.otpCooldownSeconds ?? 60}
              onChange={(e) => setForm({ ...form, otpCooldownSeconds: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Max Attempts Before Lock</label>
            <Input
              type="number"
              min={3}
              max={10}
              value={form.otpMaxAttempts ?? 5}
              onChange={(e) => setForm({ ...form, otpMaxAttempts: Number(e.target.value) })}
            />
          </div>
        </div>

        <div>
          <Button onClick={() => saveMutation.mutate()} loading={saveMutation.isPending}>
            <ShieldCheck className="h-4 w-4" />
            Save authentication settings
          </Button>
        </div>
      </Card>
    </div>
  );
}
