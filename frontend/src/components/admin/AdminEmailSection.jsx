import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, RefreshCw, Send, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, ExpandableSection, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';

export function AdminEmailSection() {
  const queryClient = useQueryClient();
  const { data: overview, isLoading } = useQuery({
    queryKey: ['admin-email-overview'],
    queryFn: () => adminApi.emailOverview(30),
  });
  const { data: templatesData } = useQuery({
    queryKey: ['admin-email-templates'],
    queryFn: adminApi.emailTemplates,
  });
  const { data: automationsData } = useQuery({
    queryKey: ['admin-email-automations'],
    queryFn: adminApi.emailAutomations,
  });

  const cfg = overview?.config;
  const [form, setForm] = useState(null);
  const [testTo, setTestTo] = useState('');
  const [testProvider, setTestProvider] = useState('');

  // Template editor state
  const [activeTplKey, setActiveTplKey] = useState('welcome');
  const [tplDraft, setTplDraft] = useState({ subject: '', htmlBody: '', textBody: '', enabled: true });
  const [tplPreview, setTplPreview] = useState(null);

  // Campaign state
  const [campTitle, setCampTitle] = useState('');
  const [campType, setCampType] = useState('feature');
  const [campAudience, setCampAudience] = useState('newsletter_subscribers');
  const [campSubject, setCampSubject] = useState('');
  const [campBody, setCampBody] = useState('');
  const [campEstimate, setCampEstimate] = useState(null);

  useEffect(() => {
    if (cfg && !form) {
      setForm({
        primaryProvider: cfg.primaryProvider,
        fallbackProvider: cfg.fallbackProvider,
        senderName: cfg.senderName,
        senderEmail: cfg.senderEmail,
        routing: { ...cfg.routing },
        brevo: { ...cfg.brevo, smtpKey: '', apiKey: '' },
        gmail: { ...cfg.gmail, appPassword: '', oauthClientSecret: '' },
      });
    }
  }, [cfg, form]);

  const activeTemplate = (templatesData?.templates || []).find((t) => t.key === activeTplKey);
  useEffect(() => {
    if (activeTemplate) {
      setTplDraft({
        subject: activeTemplate.subject,
        htmlBody: activeTemplate.htmlBody,
        textBody: activeTemplate.textBody || '',
        enabled: activeTemplate.enabled !== false,
      });
      setTplPreview(null);
    }
  }, [activeTemplate]);

  const saveConfigMutation = useMutation({
    mutationFn: () => adminApi.saveEmailConfig(form),
    onSuccess: (res) => {
      toast.success('Email provider settings saved (secrets encrypted)');
      setForm((prev) => ({
        ...prev,
        brevo: { ...res.config.brevo, smtpKey: '', apiKey: '' },
        gmail: { ...res.config.gmail, appPassword: '', oauthClientSecret: '' },
      }));
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const testVerifyMutation = useMutation({
    mutationFn: adminApi.verifyEmailProviders,
    onSuccess: () => {
      toast.success('Verified SMTP provider reachability');
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const sendTestMutation = useMutation({
    mutationFn: () => adminApi.sendTestEmail({ to: testTo.trim(), provider: testProvider }),
    onSuccess: (res) => {
      toast.success(`Test email ${res.result?.skipped ? 'skipped (provider unconfigured)' : `accepted via ${res.result?.provider}`}`);
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !form) {
    return <Card className="p-6 text-sm">Loading email infrastructure...</Card>;
  }

  const summary = overview?.summary || {};

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Mail className="h-5 w-5 text-[var(--accent-primary)]" />
            Email Infrastructure &amp; Automation
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Configure Brevo SMTP, Gmail SMTP (OAuth XOAUTH2 / Workspace relay / App Password), fallback routing, templates, and announcements.
          </p>
        </div>
        <Button size="sm" variant="secondary" loading={testVerifyMutation.isPending} onClick={() => testVerifyMutation.mutate()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Verify providers
        </Button>
      </div>

      <Tabs defaultValue="dashboard">
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="dashboard">Dashboard &amp; Logs</TabsTrigger>
          <TabsTrigger value="providers">Providers &amp; Routing</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
          <TabsTrigger value="automations">Automations</TabsTrigger>
          <TabsTrigger value="campaigns">Announcements</TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard" className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Card className="p-4">
              <div className="text-[var(--text-muted)]">Sent / Accepted</div>
              <div className="text-xl font-semibold mt-1">{summary.sent ?? 0}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[var(--text-muted)]">Pending / Queued</div>
              <div className="text-xl font-semibold mt-1">{summary.pending ?? 0}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[var(--text-muted)]">Failed / Bounced</div>
              <div className="text-xl font-semibold mt-1 text-[var(--danger)]">
                {(summary.failed ?? 0) + (summary.bounced ?? 0)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[var(--text-muted)]">Suppressed</div>
              <div className="text-xl font-semibold mt-1">{summary.suppressed ?? 0}</div>
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold">Recent Delivery Logs</h3>
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3">Recipient</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Provider</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {(overview?.recentLogs || []).slice(0, 20).map((log) => (
                    <tr key={log._id}>
                      <td className="py-2 pr-3 truncate max-w-[160px]">{log.to}</td>
                      <td className="py-2 pr-3 truncate max-w-[200px]">{log.subject}</td>
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        {log.provider}
                        {log.fallbackUsed ? ' (fallback)' : ''}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge
                          variant={
                            log.status === 'failed' || log.status === 'bounced'
                              ? 'danger'
                              : log.status === 'suppressed'
                                ? 'warning'
                                : 'success'
                          }
                        >
                          {log.status}
                        </Badge>
                        {log.errorMessage && (
                          <div className="mt-0.5 text-[10px] text-[var(--danger)] max-w-[220px] truncate" title={log.errorMessage}>
                            {log.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-2 text-[var(--text-muted)]">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="providers" className="space-y-4">
          <Card className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-[var(--text-secondary)]">Primary Provider</label>
                <select
                  value={form.primaryProvider}
                  onChange={(e) => setForm({ ...form, primaryProvider: e.target.value })}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
                >
                  <option value="brevo">Brevo SMTP</option>
                  <option value="gmail_smtp">Gmail SMTP</option>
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
                  <option value="brevo">Brevo SMTP</option>
                  <option value="gmail_smtp">Gmail SMTP</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[var(--text-secondary)]">Default Sender Name</label>
                <Input
                  value={form.senderName}
                  onChange={(e) => setForm({ ...form, senderName: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[var(--text-secondary)]">Default Sender Email</label>
                <Input
                  value={form.senderEmail}
                  onChange={(e) => setForm({ ...form, senderEmail: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 border-t border-[var(--border-subtle)] pt-3">
              {['transactional', 'newsletter', 'meeting_reminder', 'security', 'app_update'].map((cat) => (
                <div key={cat} className="space-y-1">
                  <label className="capitalize text-[11px] text-[var(--text-muted)]">{cat.replace('_', ' ')}</label>
                  <select
                    value={form.routing[cat] || 'primary'}
                    onChange={(e) =>
                      setForm({ ...form, routing: { ...form.routing, [cat]: e.target.value } })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px]"
                  >
                    <option value="primary">Primary default</option>
                    <option value="brevo">Brevo SMTP</option>
                    <option value="gmail_smtp">Gmail SMTP</option>
                  </select>
                </div>
              ))}
            </div>
          </Card>

          <ExpandableSection
            title="Brevo Email Configuration (HTTPS API v3 & SMTP)"
            description="Recommended for Render and newsletters. Supports Brevo HTTP API keys (xkeysib-..., port 443) and SMTP relay keys (xsmtpsib-...)."
            badge={
              <Badge variant={overview?.status?.brevo?.reachable ? 'success' : 'default'}>
                {overview?.status?.brevo?.mode === 'http_api' && overview?.status?.brevo?.reachable
                  ? 'connected (HTTPS API v3)'
                  : overview?.status?.brevo?.status || (form.brevo.enabled ? 'enabled' : 'disabled')}
              </Badge>
            }
          >
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium">Enable Brevo Email</span>
                <Switch
                  checked={form.brevo.enabled}
                  onCheckedChange={(v) => setForm({ ...form, brevo: { ...form.brevo, enabled: v } })}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[var(--text-secondary)] font-medium">
                  Brevo REST API v3 Key (xkeysib-... — Recommended on Render; bypasses port 587 blocks)
                </label>
                <Input
                  type="password"
                  placeholder={cfg?.brevo?.hasApiKey ? `Saved (${cfg.brevo.apiKeyMasked}) — enter to replace` : 'xkeysib-...'}
                  value={form.brevo.apiKey || ''}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, apiKey: e.target.value } })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  placeholder="smtp-relay.brevo.com"
                  value={form.brevo.smtpHost}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, smtpHost: e.target.value } })}
                />
                <Input
                  type="number"
                  placeholder="587"
                  value={form.brevo.smtpPort}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, smtpPort: Number(e.target.value) } })}
                />
                <select
                  value={form.brevo.encryption}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, encryption: e.target.value } })}
                  className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
                >
                  <option value="starttls">STARTTLS (587)</option>
                  <option value="tls">TLS (465)</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  placeholder="Brevo SMTP Login"
                  value={form.brevo.smtpUser}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, smtpUser: e.target.value } })}
                />
                <Input
                  type="password"
                  placeholder={cfg?.brevo?.hasSmtpKey ? `Saved (${cfg.brevo.smtpKeyMasked}) — enter to replace` : 'Brevo SMTP Relay Key (xsmtpsib-...)'}
                  value={form.brevo.smtpKey}
                  onChange={(e) => setForm({ ...form, brevo: { ...form.brevo, smtpKey: e.target.value } })}
                />
              </div>
            </div>
          </ExpandableSection>

          <ExpandableSection
            title="Gmail SMTP Configuration"
            description="Supports OAuth 2.0 XOAUTH2, Workspace relay, or App Password (not intended for unrestricted bulk blasts)."
            badge={
              <Badge variant={overview?.status?.gmail?.reachable ? 'success' : 'default'}>
                {overview?.status?.gmail?.status || (form.gmail.enabled ? 'enabled' : 'disabled')}
              </Badge>
            }
          >
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium">Enable Gmail SMTP</span>
                <Switch
                  checked={form.gmail.enabled}
                  onCheckedChange={(v) => setForm({ ...form, gmail: { ...form.gmail, enabled: v } })}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={form.gmail.authMethod}
                  onChange={(e) => setForm({ ...form, gmail: { ...form.gmail, authMethod: e.target.value } })}
                  className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
                >
                  <option value="oauth2">OAuth 2.0 (XOAUTH2)</option>
                  <option value="workspace_relay">Google Workspace SMTP Relay</option>
                  <option value="app_password">App Password</option>
                </select>
                <Input
                  placeholder="Gmail Address"
                  value={form.gmail.userEmail}
                  onChange={(e) => setForm({ ...form, gmail: { ...form.gmail, userEmail: e.target.value } })}
                />
                <Input
                  placeholder="smtp.gmail.com"
                  value={form.gmail.smtpHost}
                  onChange={(e) => setForm({ ...form, gmail: { ...form.gmail, smtpHost: e.target.value } })}
                />
              </div>
              {form.gmail.authMethod === 'oauth2' ? (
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
                    Connect Gmail via Google OAuth
                  </Button>
                  {cfg?.gmail?.hasOauthRefreshToken && (
                    <span className="text-[var(--success)]">
                      Connected account: {cfg.gmail.connectedAccountEmail || cfg.gmail.userEmail}
                    </span>
                  )}
                </div>
              ) : (
                <Input
                  type="password"
                  placeholder={cfg?.gmail?.hasAppPassword ? `Saved (${cfg.gmail.appPasswordMasked}) — enter to replace` : 'Google App Password'}
                  value={form.gmail.appPassword}
                  onChange={(e) => setForm({ ...form, gmail: { ...form.gmail, appPassword: e.target.value } })}
                />
              )}
            </div>
          </ExpandableSection>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button onClick={() => saveConfigMutation.mutate()} loading={saveConfigMutation.isPending}>
              Save provider configuration
            </Button>

            <div className="flex items-center gap-2">
              <Input
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="test@example.com"
                className="h-9 w-52 text-xs"
              />
              <select
                value={testProvider}
                onChange={(e) => setTestProvider(e.target.value)}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
              >
                <option value="">Auto routing</option>
                <option value="brevo">Force Brevo</option>
                <option value="gmail_smtp">Force Gmail SMTP</option>
              </select>
              <Button size="sm" variant="secondary" disabled={!testTo} loading={sendTestMutation.isPending} onClick={() => sendTestMutation.mutate()}>
                <Send className="h-3.5 w-3.5" />
                Send test
              </Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          <Card className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <select
                value={activeTplKey}
                onChange={(e) => setActiveTplKey(e.target.value)}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium"
              >
                {(templatesData?.templates || []).map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name} ({t.category})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <span>Enabled</span>
                <Switch
                  checked={tplDraft.enabled}
                  onCheckedChange={(v) => setTplDraft({ ...tplDraft, enabled: v })}
                />
              </div>
            </div>

            {activeTemplate && (
              <>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Variables: {(activeTemplate.variables || []).map((v) => `{{${v}}}`).join(', ')}
                </div>
                <Input
                  value={tplDraft.subject}
                  onChange={(e) => setTplDraft({ ...tplDraft, subject: e.target.value })}
                  placeholder="Subject template"
                />
                <textarea
                  rows={5}
                  value={tplDraft.htmlBody}
                  onChange={(e) => setTplDraft({ ...tplDraft, htmlBody: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 font-mono text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      await adminApi.updateEmailTemplate(activeTplKey, tplDraft);
                      toast.success('Template saved (HTML sanitized)');
                      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
                    }}
                  >
                    Save template
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const prev = await adminApi.previewEmailTemplate(activeTplKey, { overrides: tplDraft });
                      setTplPreview(prev);
                    }}
                  >
                    Preview rendered email
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await adminApi.restoreEmailTemplate(activeTplKey);
                      toast.success('Restored default template');
                      queryClient.invalidateQueries({ queryKey: ['admin-email-templates'] });
                    }}
                  >
                    Restore default
                  </Button>
                </div>
                {tplPreview && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-white p-4 text-slate-900 space-y-2">
                    <div className="text-xs font-semibold">Subject: {tplPreview.subject}</div>
                    <div
                      className="text-xs"
                      dangerouslySetInnerHTML={{ __html: tplPreview.html }}
                    />
                  </div>
                )}
              </>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="automations" className="space-y-3">
          {(automationsData?.rules || []).map((rule) => (
            <Card key={rule.key} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold text-sm">{rule.name}</div>
                <div className="text-[var(--text-secondary)]">{rule.description}</div>
              </div>
              <div className="flex items-center gap-3">
                {rule.trigger === 'meeting_reminder' && (
                  <Input
                    type="number"
                    className="h-8 w-24 text-xs"
                    defaultValue={rule.offsetMinutes}
                    onBlur={async (e) => {
                      await adminApi.updateEmailAutomation(rule.key, {
                        offsetMinutes: Number(e.target.value),
                      });
                      queryClient.invalidateQueries({ queryKey: ['admin-email-automations'] });
                    }}
                  />
                )}
                <Switch
                  checked={rule.enabled}
                  onCheckedChange={async (v) => {
                    await adminApi.updateEmailAutomation(rule.key, { enabled: v });
                    toast.success(`${rule.name} ${v ? 'enabled' : 'disabled'}`);
                    queryClient.invalidateQueries({ queryKey: ['admin-email-automations'] });
                  }}
                />
              </div>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="campaigns" className="space-y-4">
          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
              Create Announcement Campaign
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Input value={campTitle} onChange={(e) => setCampTitle(e.target.value)} placeholder="Announcement Title" />
              <select
                value={campType}
                onChange={(e) => setCampType(e.target.value)}
                className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
              >
                <option value="feature">New Feature</option>
                <option value="improvement">Improvement</option>
                <option value="maintenance">Maintenance Notice</option>
                <option value="security_update">Security Update</option>
              </select>
              <select
                value={campAudience}
                onChange={(e) => setCampAudience(e.target.value)}
                className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
              >
                <option value="newsletter_subscribers">Verified Newsletter Subscribers</option>
                <option value="all_eligible_users">All Eligible Users</option>
                <option value="active_users">Active Users</option>
                <option value="inactive_users">Inactive Users</option>
              </select>
            </div>
            <Input value={campSubject} onChange={(e) => setCampSubject(e.target.value)} placeholder="Email subject line" />
            <textarea
              rows={4}
              value={campBody}
              onChange={(e) => setCampBody(e.target.value)}
              placeholder="HTML or plain message body..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-xs"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  const res = await adminApi.estimateCampaign({ audienceType: campAudience });
                  setCampEstimate(res.estimatedRecipients);
                }}
              >
                Estimate recipients
              </Button>
              {campEstimate !== null && (
                <Badge variant="accent">Estimated recipients: {campEstimate}</Badge>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!campTitle || !campSubject || !campBody}
                onClick={async () => {
                  await adminApi.createCampaign({
                    title: campTitle,
                    announcementType: campType,
                    category: campAudience === 'newsletter_subscribers' ? 'newsletter' : 'app_update',
                    audienceType: campAudience,
                    subject: campSubject,
                    htmlBody: `<p>${campBody}</p>`,
                    textBody: campBody,
                    confirmed: true,
                  });
                  toast.success('Campaign queued for background delivery');
                  setCampTitle('');
                  setCampSubject('');
                  setCampBody('');
                  setCampEstimate(null);
                  queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                }}
              >
                Confirm &amp; queue campaign
              </Button>
            </div>
          </Card>

          {(overview?.recentCampaigns || []).map((c) => (
            <Card key={c._id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold">{c.title}</div>
                <div className="text-[var(--text-muted)]">
                  Audience: {c.audienceType} · Sent {c.sentCount}/{c.estimatedRecipients} · Status: {c.status}
                </div>
              </div>
              {['draft', 'queued'].includes(c.status) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-[var(--danger)]"
                  onClick={async () => {
                    await adminApi.cancelCampaign(c._id);
                    toast.success('Campaign cancelled');
                    queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                  }}
                >
                  Cancel
                </Button>
              )}
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
