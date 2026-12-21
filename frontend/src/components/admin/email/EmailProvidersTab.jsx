import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Info, KeyRound, Send, ShieldCheck, Sliders } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, ExpandableSection } from '@/components/ui/surfaces';

const CATEGORY_LABELS = [
  { key: 'transactional', label: 'Transactional' },
  { key: 'otp', label: 'Email OTP' },
  { key: 'security', label: 'Security Alerts' },
  { key: 'meeting_reminder', label: 'Meeting Reminders' },
  { key: 'newsletter', label: 'Newsletter' },
  { key: 'marketing', label: 'Marketing Campaigns' },
  { key: 'app_update', label: 'App Updates' },
];

export function EmailProvidersTab({ overview, form, setForm, queueForm, setQueueForm, cfg }) {
  const queryClient = useQueryClient();
  const [testTo, setTestTo] = useState('');
  const [testCategory, setTestCategory] = useState('transactional');
  const [testProvider, setTestProvider] = useState('');
  const [senderPreview, setSenderPreview] = useState(null);

  const saveConfigMutation = useMutation({
    mutationFn: () =>
      adminApi.saveEmailConfig({
        ...form,
        queueConfig: queueForm,
      }),
    onSuccess: (res) => {
      toast.success('Email API providers, sender hierarchy & queue settings saved');
      setForm((prev) => ({
        ...prev,
        senderEmail: res.config.senderEmail,
        senderName: res.config.senderName,
        replyToName: res.config.replyToName || '',
        replyToEmail: res.config.replyToEmail || '',
        brevo: { ...res.config.brevo, apiKey: '' },
        gmail: { ...res.config.gmail, oauthClientSecret: '' },
      }));
      if (res.config.queueConfig) setQueueForm(res.config.queueConfig);
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const sendTestMutation = useMutation({
    mutationFn: () =>
      adminApi.sendTestEmail({
        to: testTo.trim(),
        provider: testProvider,
        category: testCategory,
      }),
    onSuccess: (res) => {
      const fromUsed = res.resolvedSender?.senderEmail || res.result?.from || '';
      toast.success(
        res.result?.skipped
          ? 'Skipped (no active provider configured)'
          : `Test email accepted via ${res.result?.provider} from ${fromUsed}`
      );
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleInspectSender = async () => {
    try {
      const res = await adminApi.previewEmailSender({
        category: testCategory,
        provider: testProvider,
      });
      setSenderPreview(res.sender);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const brevoStatus = overview?.status?.brevo;
  const gmailStatus = overview?.status?.gmail;

  return (
    <div className="space-y-4 text-xs">
      {/* Centralized Sender Identity & Effective Hierarchy */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Centralized Sender &amp; Provider Routing</h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Hierarchy: Template override → Category sender → Verified provider / Global sender. No silent personal Gmail fallback.
            </p>
          </div>
          {cfg?.effectiveSender ? (
            <Badge variant="success">
              Effective From: {cfg.effectiveSender.senderName} &lt;{cfg.effectiveSender.senderEmail}&gt; ({cfg.effectiveSender.source})
            </Badge>
          ) : (
            <Badge variant="danger">{cfg?.senderError || 'Missing Sender Address'}</Badge>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Primary Provider (HTTPS API)</label>
            <select
              value={form.primaryProvider}
              onChange={(e) => setForm({ ...form, primaryProvider: e.target.value })}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
            >
              <option value="brevo">Brevo REST API v3</option>
              <option value="gmail_api">Gmail API (OAuth 2.0)</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Fallback Provider</label>
            <select
              value={form.fallbackProvider}
              onChange={(e) => setForm({ ...form, fallbackProvider: e.target.value })}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
            >
              <option value="none">None</option>
              <option value="brevo">Brevo REST API v3</option>
              <option value="gmail_api">Gmail API (OAuth 2.0)</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Default Sender Name</label>
            <Input
              value={form.senderName}
              onChange={(e) => setForm({ ...form, senderName: e.target.value })}
              placeholder="Meridian"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Default Sender Email</label>
            <Input
              type="email"
              value={form.senderEmail}
              onChange={(e) => setForm({ ...form, senderEmail: e.target.value })}
              placeholder="verified-sender@yourdomain.com"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Reply-To Name (optional)</label>
            <Input
              value={form.replyToName || ''}
              onChange={(e) => setForm({ ...form, replyToName: e.target.value })}
              placeholder="Meridian Support"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)]">Reply-To Email (optional)</label>
            <Input
              type="email"
              value={form.replyToEmail || ''}
              onChange={(e) => setForm({ ...form, replyToEmail: e.target.value })}
              placeholder="support@yourdomain.com"
            />
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-3 space-y-2">
          <div className="font-medium text-[var(--text-secondary)]">Routing &amp; Optional Category Sender Override</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {CATEGORY_LABELS.map(({ key, label }) => (
              <div key={key} className="rounded-xl border border-[var(--border-subtle)] p-2.5 space-y-1.5">
                <div className="font-medium text-[11px]">{label}</div>
                <select
                  value={form.routing?.[key] || 'primary'}
                  onChange={(e) =>
                    setForm({ ...form, routing: { ...form.routing, [key]: e.target.value } })
                  }
                  className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px]"
                >
                  <option value="primary">Primary default</option>
                  <option value="brevo">Brevo API</option>
                  <option value="gmail_api">Gmail API</option>
                </select>
                <Input
                  placeholder="Optional sender override"
                  className="h-7 text-[11px]"
                  value={form.categorySenders?.[key]?.senderEmail || ''}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      categorySenders: {
                        ...(form.categorySenders || {}),
                        [key]: {
                          ...(form.categorySenders?.[key] || {}),
                          senderEmail: e.target.value,
                        },
                      },
                    })
                  }
                />
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Provider A: Brevo REST API */}
      <ExpandableSection
        title="Brevo Transactional Email API (HTTPS REST v3)"
        description="Primary provider for OTPs, security, reminders, newsletters & batch campaigns over HTTPS port 443."
        badge={
          <Badge variant={brevoStatus?.reachable ? 'success' : 'default'}>
            {brevoStatus?.reachable ? 'Connected (REST v3)' : brevoStatus?.status || 'disabled'}
          </Badge>
        }
        defaultOpen
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-medium">Enable Brevo REST API v3</span>
            <Switch
              checked={Boolean(form.brevo?.enabled)}
              onCheckedChange={(v) => setForm({ ...form, brevo: { ...form.brevo, enabled: v } })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[var(--text-secondary)]">Brevo API Key (xkeysib-...)</label>
              <Input
                type="password"
                placeholder={
                  cfg?.brevo?.hasApiKey
                    ? `Saved (${cfg.brevo.apiKeyMasked}) — enter to replace`
                    : 'xkeysib-...'
                }
                value={form.brevo?.apiKey || ''}
                onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, apiKey: e.target.value } })}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[var(--text-secondary)]">Brevo Verified Sender Email</label>
              <Input
                type="email"
                placeholder="sender@yourdomain.com"
                value={form.brevo?.senderEmail || ''}
                onChange={(e) =>
                  setForm({ ...form, brevo: { ...form.brevo, senderEmail: e.target.value } })
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[var(--text-secondary)]">Brevo Sender Display Name</label>
              <Input
                value={form.brevo?.senderName || ''}
                onChange={(e) =>
                  setForm({ ...form, brevo: { ...form.brevo, senderName: e.target.value } })
                }
              />
            </div>
            <div className="space-y-1">
              <label className="text-[var(--text-secondary)]">Brevo Reply-To Email (optional)</label>
              <Input
                type="email"
                value={form.brevo?.replyToEmail || ''}
                onChange={(e) =>
                  setForm({ ...form, brevo: { ...form.brevo, replyToEmail: e.target.value } })
                }
              />
            </div>
          </div>

          {Array.isArray(brevoStatus?.verifiedSenders) && brevoStatus.verifiedSenders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg-surface-subtle)] p-2.5">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                Verified Brevo Senders on Account:
              </span>
              {brevoStatus.verifiedSenders.map((s) => (
                <button
                  key={s.email}
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      senderEmail: s.email,
                      brevo: { ...form.brevo, senderEmail: s.email, senderName: s.name || form.brevo.senderName },
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] hover:border-[var(--accent-primary)] cursor-pointer"
                >
                  <CheckCircle2 className="h-3 w-3 text-[var(--success)]" />
                  {s.email}
                </button>
              ))}
            </div>
          )}
        </div>
      </ExpandableSection>

      {/* Provider B: Gmail REST API */}
      <ExpandableSection
        title="Gmail REST API (Google OAuth 2.0)"
        description="HTTPS delivery via gmail.googleapis.com. Requires explicit application Gmail sender authorization (separate from user Google Sign-In)."
        badge={
          <Badge variant={gmailStatus?.reachable ? 'success' : 'default'}>
            {gmailStatus?.reachable ? 'Authorized' : gmailStatus?.status || 'disabled'}
          </Badge>
        }
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-medium">Enable Gmail REST API Provider</span>
            <Switch
              checked={Boolean(form.gmail?.enabled)}
              onCheckedChange={(v) => setForm({ ...form, gmail: { ...form.gmail, enabled: v } })}
            />
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-[var(--accent-soft)]/50 p-2.5 text-[11px] text-[var(--text-secondary)]">
            <Info className="h-4 w-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
            <span>
              Gmail API sends through the authorized application sender account over HTTPS using scope{' '}
              <code>https://www.googleapis.com/auth/gmail.send</code>. Do not treat personal Gmail quotas as unlimited bulk mailing; use Brevo REST API for campaigns.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              placeholder="OAuth Client ID (optional override)"
              value={form.gmail?.oauthClientId || ''}
              onChange={(e) =>
                setForm({ ...form, gmail: { ...form.gmail, oauthClientId: e.target.value } })
              }
            />
            <Input
              type="password"
              placeholder={
                cfg?.gmail?.hasOauthClientSecret
                  ? `Client Secret saved (${cfg.gmail.oauthClientSecretMasked})`
                  : 'OAuth Client Secret (optional override)'
              }
              value={form.gmail?.oauthClientSecret || ''}
              onChange={(e) =>
                setForm({ ...form, gmail: { ...form.gmail, oauthClientSecret: e.target.value } })
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  try {
                    const res = await adminApi.gmailConnectUrl();
                    window.location.href = res.authUrl;
                  } catch (err) {
                    toast.error(getApiErrorMessage(err));
                  }
                }}
              >
                <KeyRound className="h-3.5 w-3.5" />
                {cfg?.gmail?.hasOauthRefreshToken ? 'Reconnect Gmail API Sender' : 'Authorize Gmail API Sender'}
              </Button>
              {cfg?.gmail?.hasOauthRefreshToken && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-[var(--danger)]"
                  onClick={() =>
                    setForm({
                      ...form,
                      gmail: { ...form.gmail, disconnectOauth: true, enabled: false },
                    })
                  }
                >
                  Disconnect Gmail
                </Button>
              )}
              {cfg?.gmail?.connectedAccountEmail && (
                <span className="text-[var(--success)] font-medium">
                  Sender: {cfg.gmail.connectedAccountEmail}
                </span>
              )}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
              <Switch
                checked={Boolean(form.gmail?.allowBulkNewsletter)}
                onCheckedChange={(v) =>
                  setForm({ ...form, gmail: { ...form.gmail, allowBulkNewsletter: v } })
                }
              />
              Allow bulk marketing override (not recommended)
            </label>
          </div>
        </div>
      </ExpandableSection>

      {/* Email Queue & Batch Worker Configuration */}
      <ExpandableSection
        title="Batch Queue & Worker Configuration"
        description="MongoDB priority queue ensures High-priority OTPs always preempt Low-priority campaign batches."
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { key: 'batchSize', label: 'Batch Size (default 50)', min: 5, max: 500 },
              { key: 'maxConcurrency', label: 'Max Concurrent Requests', min: 1, max: 10 },
              { key: 'batchDelayMs', label: 'Delay Between Batches (ms)', min: 0, max: 60000 },
              { key: 'maxRetries', label: 'Max Retry Attempts', min: 1, max: 10 },
              { key: 'retryBackoffBaseMs', label: 'Retry Backoff Base (ms)', min: 1000, max: 60000 },
              { key: 'providerTimeoutMs', label: 'Provider Timeout (ms)', min: 3000, max: 60000 },
              { key: 'maxCampaignThroughputPerMin', label: 'Max Throughput / min', min: 10, max: 5000 },
              { key: 'workerProcessingLimit', label: 'Worker Jobs / Tick', min: 1, max: 200 },
            ].map((field) => (
              <div key={field.key} className="space-y-1">
                <label className="text-[11px] text-[var(--text-secondary)]">{field.label}</label>
                <Input
                  type="number"
                  min={field.min}
                  max={field.max}
                  value={queueForm?.[field.key] ?? ''}
                  onChange={(e) =>
                    setQueueForm({
                      ...queueForm,
                      [field.key]: Number(e.target.value),
                    })
                  }
                />
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Render Free note: When running on a free sleeping web dyno, scheduled tasks pause while asleep; run a dedicated background worker (<code>npm run worker</code>) or scheduled trigger for strict continuous off-hours delivery.
          </p>
        </div>
      </ExpandableSection>

      {/* Save + Live Test Send */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <Button onClick={() => saveConfigMutation.mutate()} loading={saveConfigMutation.isPending}>
          <ShieldCheck className="h-4 w-4" />
          Save all provider &amp; queue settings
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="recipient@example.com"
            className="h-9 w-48 text-xs"
          />
          <select
            value={testCategory}
            onChange={(e) => setTestCategory(e.target.value)}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            {CATEGORY_LABELS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={testProvider}
            onChange={(e) => setTestProvider(e.target.value)}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
          >
            <option value="">Auto routing</option>
            <option value="brevo">Force Brevo API</option>
            <option value="gmail_api">Force Gmail API</option>
          </select>
          <Button type="button" size="sm" variant="ghost" onClick={handleInspectSender}>
            <Sliders className="h-3.5 w-3.5" />
            Check From
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!testTo}
            loading={sendTestMutation.isPending}
            onClick={() => sendTestMutation.mutate()}
          >
            <Send className="h-3.5 w-3.5" />
            Send test email
          </Button>
        </div>

        {senderPreview && (
          <div className="w-full rounded-lg bg-[var(--bg-surface-subtle)] px-3 py-2 text-[11px] flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            <span>
              Resolved From: <strong>{senderPreview.senderName} &lt;{senderPreview.senderEmail}&gt;</strong>{' '}
              via <code>{senderPreview.provider}</code> (source: <code>{senderPreview.source}</code>)
              {senderPreview.replyToEmail ? ` · Reply-To: ${senderPreview.replyToEmail}` : ''}
            </span>
          </div>
        )}
      </Card>
    </div>
  );
}
