import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Pause, Play, Send, Sparkles, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';

export function EmailCampaignsTab({ overview, templatesData, cfg }) {
  const queryClient = useQueryClient();
  const templates = templatesData?.templates || [];

  const [campTitle, setCampTitle] = useState('');
  const [campType, setCampType] = useState('feature');
  const [campCategory, setCampCategory] = useState('newsletter');
  const [campAudience, setCampAudience] = useState('newsletter_subscribers');
  const [segmentName, setSegmentName] = useState('general');
  const [inactivityDays, setInactivityDays] = useState(30);
  const [createdAfter, setCreatedAfter] = useState('');
  const [createdBefore, setCreatedBefore] = useState('');
  const [selectedEmailsRaw, setSelectedEmailsRaw] = useState('');

  const [templateKey, setTemplateKey] = useState('');
  const [campSubject, setCampSubject] = useState('');
  const [campBody, setCampBody] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [campEstimate, setCampEstimate] = useState(null);
  const [testTo, setTestTo] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const audienceFilters = {
    ...(campAudience === 'subscriber_segment' ? { segment: segmentName } : {}),
    ...(campAudience === 'inactive_users' ? { inactivityDays: Number(inactivityDays) || 30 } : {}),
    ...(campAudience === 'date_range_users' ? { createdAfter, createdBefore } : {}),
    ...(campAudience === 'selected_users'
      ? {
          emails: selectedEmailsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }
      : {}),
  };

  const applyTemplateChoice = (key) => {
    setTemplateKey(key);
    const tpl = templates.find((t) => t.key === key);
    if (tpl) {
      setCampSubject(tpl.subject || campSubject);
      if (!campBody) setCampBody(tpl.textBody || '');
    }
  };

  const launchMutation = useMutation({
    mutationFn: (confirmed) =>
      adminApi.createCampaign({
        title: campTitle.trim(),
        announcementType: campType,
        category: campCategory,
        audienceType: campAudience,
        audienceFilters,
        templateKey,
        subject: campSubject.trim(),
        htmlBody: campBody.includes('<') ? campBody : `<p>${campBody}</p>`,
        textBody: campBody,
        ...(scheduledFor ? { scheduledFor } : {}),
        confirmed,
      }),
    onSuccess: (_res, confirmed) => {
      toast.success(
        confirmed
          ? 'Campaign validated and split into persistent background batches'
          : 'Campaign draft saved'
      );
      setConfirmOpen(false);
      setCampTitle('');
      setCampSubject('');
      setCampBody('');
      setCampEstimate(null);
      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const campaigns = overview?.recentCampaigns || [];

  return (
    <div className="space-y-4 text-xs">
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
            Create Batched Campaign
          </h3>
          {cfg?.effectiveSender && (
            <Badge variant="accent">
              From: {cfg.effectiveSender.senderName} &lt;{cfg.effectiveSender.senderEmail}&gt;
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <Input
            value={campTitle}
            onChange={(e) => setCampTitle(e.target.value)}
            placeholder="Campaign Title"
          />
          <select
            value={campCategory}
            onChange={(e) => setCampCategory(e.target.value)}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
          >
            <option value="newsletter">Category: Newsletter</option>
            <option value="app_update">Category: App Update</option>
            <option value="marketing">Category: Marketing</option>
          </select>
          <select
            value={campType}
            onChange={(e) => setCampType(e.target.value)}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
          >
            <option value="feature">Type: New Feature</option>
            <option value="improvement">Type: Improvement</option>
            <option value="maintenance">Type: Maintenance</option>
            <option value="security_update">Type: Security Update</option>
            <option value="newsletter">Type: Newsletter</option>
          </select>
          <select
            value={templateKey}
            onChange={(e) => applyTemplateChoice(e.target.value)}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
          >
            <option value="">Custom content (no template)</option>
            {templates.map((t) => (
              <option key={t.key} value={t.key}>
                Template: {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <select
            value={campAudience}
            onChange={(e) => setCampAudience(e.target.value)}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5"
          >
            <option value="newsletter_subscribers">Verified Newsletter Subscribers</option>
            <option value="product_update_subscribers">Product Update Subscribers</option>
            <option value="subscriber_segment">Subscriber Segment</option>
            <option value="active_users">Opted-in Active Users</option>
            <option value="inactive_users">Opted-in Inactive Users</option>
            <option value="date_range_users">Registration Date Range</option>
            <option value="selected_users">Selected Recipients</option>
          </select>

          {campAudience === 'subscriber_segment' && (
            <Input
              value={segmentName}
              onChange={(e) => setSegmentName(e.target.value)}
              placeholder="Segment (e.g. general, early_access)"
            />
          )}
          {campAudience === 'inactive_users' && (
            <Input
              type="number"
              min={7}
              value={inactivityDays}
              onChange={(e) => setInactivityDays(e.target.value)}
              placeholder="Inactive days (e.g. 30)"
            />
          )}
          {campAudience === 'date_range_users' && (
            <div className="flex gap-2">
              <Input type="date" value={createdAfter} onChange={(e) => setCreatedAfter(e.target.value)} />
              <Input type="date" value={createdBefore} onChange={(e) => setCreatedBefore(e.target.value)} />
            </div>
          )}
          {campAudience === 'selected_users' && (
            <Input
              value={selectedEmailsRaw}
              onChange={(e) => setSelectedEmailsRaw(e.target.value)}
              placeholder="Comma-separated user emails..."
            />
          )}
          {!['subscriber_segment', 'inactive_users', 'date_range_users', 'selected_users'].includes(campAudience) && (
            <Input
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
              aria-label="Schedule send time (optional)"
            />
          )}
        </div>

        <Input
          value={campSubject}
          onChange={(e) => setCampSubject(e.target.value)}
          placeholder="Email subject line"
        />
        <textarea
          rows={4}
          value={campBody}
          onChange={(e) => setCampBody(e.target.value)}
          placeholder="Campaign message body (HTML or plain text — unsubscribe footer is automatically included)..."
          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-xs"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={async () => {
                try {
                  const res = await adminApi.estimateCampaign({
                    audienceType: campAudience,
                    audienceFilters,
                    category: campCategory,
                  });
                  setCampEstimate(res);
                } catch (err) {
                  toast.error(getApiErrorMessage(err));
                }
              }}
            >
              Preview Eligible Recipients
            </Button>
            {campEstimate !== null && (
              <Badge variant="accent">
                Eligible (suppressed excluded): {campEstimate.estimatedRecipients}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="Test recipient..."
              className="h-8 w-44"
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!testTo || !campSubject}
              onClick={async () => {
                try {
                  await adminApi.sendTestEmail({
                    to: testTo.trim(),
                    templateKey: templateKey || 'app_announcement',
                    category: campCategory,
                    subject: campSubject,
                    htmlBody: campBody.includes('<') ? campBody : `<p>${campBody}</p>`,
                  });
                  toast.success('Campaign test email sent');
                } catch (err) {
                  toast.error(getApiErrorMessage(err));
                }
              }}
            >
              <Send className="h-3.5 w-3.5" />
              Test
            </Button>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!campTitle || !campSubject || !campBody}
              onClick={() => launchMutation.mutate(false)}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!campTitle || !campSubject || !campBody}
              onClick={() => setConfirmOpen(true)}
            >
              Review &amp; Launch
            </Button>
          </div>
        </div>
      </Card>

      {/* Campaign History & Live Batch Controls */}
      <div className="space-y-2.5">
        {campaigns.map((c) => (
          <Card key={c._id} className="p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 font-semibold text-sm">
                  {c.title}
                  <Badge
                    variant={
                      c.status === 'sent'
                        ? 'success'
                        : c.status === 'paused'
                          ? 'warning'
                          : c.status === 'failed' || c.status === 'cancelled'
                            ? 'danger'
                            : 'accent'
                    }
                  >
                    {c.status}
                  </Badge>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Audience: {c.audienceType} · From: {c.senderEmail || 'configured sender'} · Batches:{' '}
                  {c.completedBatches ?? 0}/{c.totalBatches ?? 0}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {['draft', 'cancelled'].includes(c.status) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await adminApi.queueCampaign(c._id);
                      toast.success('Campaign queued for batched delivery');
                      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                    }}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Queue
                  </Button>
                )}
                {['queued', 'sending'].includes(c.status) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await adminApi.pauseCampaign(c._id);
                      toast.success('Campaign paused');
                      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                    }}
                  >
                    <Pause className="h-3.5 w-3.5" />
                    Pause
                  </Button>
                )}
                {c.status === 'paused' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await adminApi.resumeCampaign(c._id);
                      toast.success('Campaign resumed');
                      queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                    }}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Resume
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await adminApi.duplicateCampaign(c._id);
                    toast.success('Campaign duplicated as draft');
                    queryClient.invalidateQueries({ queryKey: ['admin-email-overview'] });
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicate
                </Button>
                {['draft', 'queued', 'sending', 'paused'].includes(c.status) && (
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
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 rounded-lg bg-[var(--bg-surface-subtle)] p-2 text-[11px]">
              <div>Eligible: <strong>{c.estimatedRecipients ?? 0}</strong></div>
              <div>Accepted: <strong>{c.acceptedCount ?? c.sentCount ?? 0}</strong></div>
              <div>Delivered: <strong>{c.deliveredCount ?? 0}</strong></div>
              <div>Opened / Clicks: <strong>{c.openedCount ?? 0}/{c.clickedCount ?? 0}</strong></div>
              <div>Bounced / Fail: <strong>{c.bouncedCount ?? 0}/{c.failedCount ?? 0}</strong></div>
              <div>Unsubscribed: <strong>{c.unsubscribedCount ?? 0}</strong></div>
            </div>
          </Card>
        ))}
      </div>

      {/* Final Campaign Launch Confirmation */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Batched Campaign Launch</DialogTitle>
            <DialogDescription>
              Messages are queued at Low priority so Email OTPs and security alerts are never delayed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-xl bg-[var(--bg-surface-subtle)] p-3 text-xs">
            <div><strong>Title:</strong> {campTitle}</div>
            <div><strong>Subject:</strong> {campSubject}</div>
            <div>
              <strong>From:</strong>{' '}
              {cfg?.effectiveSender
                ? `${cfg.effectiveSender.senderName} <${cfg.effectiveSender.senderEmail}>`
                : 'Configured sender'}
            </div>
            <div><strong>Audience:</strong> {campAudience}</div>
            {campEstimate && (
              <div><strong>Estimated eligible recipients:</strong> {campEstimate.estimatedRecipients}</div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Back
            </Button>
            <Button onClick={() => launchMutation.mutate(true)} loading={launchMutation.isPending}>
              Confirm &amp; Queue Batches
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
