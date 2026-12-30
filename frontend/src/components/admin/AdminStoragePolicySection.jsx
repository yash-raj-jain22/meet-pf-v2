import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Cloud, HardDrive, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { adminApi } from '@/api/endpoints';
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
import { Switch } from '@/components/ui/switch';
import { Badge, Card, Skeleton } from '@/components/ui/surfaces';
import { formatBytes } from '@/lib/utils';

export function AdminStoragePolicySection() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(null);
  const [impactDialog, setImpactDialog] = useState(null);
  const [pendingConfirmSave, setPendingConfirmSave] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-storage-policy'],
    queryFn: adminApi.storagePolicy,
  });

  useEffect(() => {
    if (data?.policy && !form) {
      const p = data.policy;
      setForm({
        allowMeetingRecording: p.allowMeetingRecording !== false,
        allowPersistentRecordingStorage: p.allowPersistentRecordingStorage !== false,
        emptyRoomGraceSeconds: p.emptyRoomGraceSeconds ?? 120,
        retentionEnabled: Boolean(p.retentionEnabled),
        retentionDays: p.retentionDays || 30,
        maxRetentionDays: p.maxRetentionDays || 365,
        notifyDaysBeforeDeletion: p.notifyDaysBeforeDeletion || 3,
        recordingBranding: {
          brandName: p.recordingBranding?.brandName || 'Meridian',
          tagline: p.recordingBranding?.tagline || 'Private Video Conferencing',
          accentColor: p.recordingBranding?.accentColor || '#4F46E5',
          showIntro: p.recordingBranding?.showIntro !== false,
          introDurationSec: p.recordingBranding?.introDurationSec || 3.5,
          showOutro: p.recordingBranding?.showOutro !== false,
          outroDurationSec: p.recordingBranding?.outroDurationSec || 2.5,
          showWatermark: p.recordingBranding?.showWatermark !== false,
        },
        providers: {
          google_drive: {
            enabled: p.providers?.google_drive?.enabled !== false,
          },
          onedrive: {
            enabled: Boolean(p.providers?.onedrive?.enabled),
            clientId: p.providers?.onedrive?.clientId || '',
            tenantId: p.providers?.onedrive?.tenantId || 'common',
            redirectUri: p.providers?.onedrive?.redirectUri || '',
            clientSecret: '',
            clearClientSecret: false,
          },
          dropbox: {
            enabled: Boolean(p.providers?.dropbox?.enabled),
            clientId: p.providers?.dropbox?.clientId || '',
            redirectUri: p.providers?.dropbox?.redirectUri || '',
            clientSecret: '',
            clearClientSecret: false,
          },
        },
      });
    }
  }, [data?.policy, form]);

  const previewMutation = useMutation({
    mutationFn: (days) => adminApi.previewRetention(days),
    onSuccess: (impact) => setImpactDialog(impact),
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const saveMutation = useMutation({
    mutationFn: () => adminApi.saveStoragePolicy(form),
    onSuccess: (res) => {
      toast.success('Recording storage & retention policy saved');
      setPendingConfirmSave(false);
      setImpactDialog(null);
      setForm((prev) => ({
        ...prev,
        providers: {
          ...prev.providers,
          onedrive: {
            ...prev.providers.onedrive,
            clientId: res.policy.providers?.onedrive?.clientId || prev.providers.onedrive.clientId,
            clientSecret: '',
            clearClientSecret: false,
          },
          dropbox: {
            ...prev.providers.dropbox,
            clientId: res.policy.providers?.dropbox?.clientId || prev.providers.dropbox.clientId,
            clientSecret: '',
            clearClientSecret: false,
          },
        },
      }));
      queryClient.invalidateQueries({ queryKey: ['admin-storage-policy'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleSaveClick = async () => {
    // If enabling or changing retention, preview impact & require confirmation first
    const orig = data?.policy;
    const retentionChanged =
      form.retentionEnabled &&
      (!orig?.retentionEnabled || Number(form.retentionDays) < Number(orig?.retentionDays || 365));

    if (retentionChanged) {
      setPendingConfirmSave(true);
      previewMutation.mutate(Number(form.retentionDays));
      return;
    }
    saveMutation.mutate();
  };

  if (isLoading || !form) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const pMeta = data.policy.providers || {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-[var(--accent-primary)]" />
            Recording Storage &amp; Cloud Provider Policy
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Control recording availability, automatic retention expiry, and user-owned cloud storage integrations.
          </p>
        </div>
        <Button
          loading={saveMutation.isPending || (pendingConfirmSave && previewMutation.isPending)}
          onClick={handleSaveClick}
        >
          Save Storage Policy
        </Button>
      </div>

      {/* Master Governance Controls */}
      <Card className="p-5 space-y-4">
        <h3 className="text-sm font-semibold">Recording Governance</h3>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div>
              <div className="text-sm font-medium">Allow Meeting Recording</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Master switch controlling whether hosts can start LiveKit recording across meetings.
              </div>
            </div>
            <Switch
              checked={form.allowMeetingRecording}
              onCheckedChange={(checked) =>
                setForm((p) => ({ ...p, allowMeetingRecording: checked }))
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div>
              <div className="text-sm font-medium">Allow Persistent Recording Storage</div>
              <div className="text-xs text-[var(--text-secondary)]">
                When turned OFF, LiveKit recording starts will be rejected unless a user records locally via browser tools.
              </div>
            </div>
            <Switch
              checked={form.allowPersistentRecordingStorage}
              onCheckedChange={(checked) =>
                setForm((p) => ({ ...p, allowPersistentRecordingStorage: checked }))
              }
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div>
              <div className="text-sm font-medium">Empty-Room Grace Window (Seconds)</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Wait duration after the last participant disconnects before automatically stopping active Egress recording and ending the meeting.
              </div>
            </div>
            <Input
              type="number"
              min={5}
              max={1800}
              value={form.emptyRoomGraceSeconds}
              onChange={(e) =>
                setForm((p) => ({ ...p, emptyRoomGraceSeconds: Number(e.target.value) }))
              }
              className="h-9 w-28 text-xs"
            />
          </div>
        </div>
      </Card>

      {/* Meridian Recording Branding */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Recording Branding (Intro, Watermark &amp; Outro)</h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Customize the branded intro, subtle watermark, and outro applied to new meeting recordings.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Brand Name</label>
            <Input
              value={form.recordingBranding.brandName}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  recordingBranding: { ...p.recordingBranding, brandName: e.target.value },
                }))
              }
              maxLength={60}
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Tagline</label>
            <Input
              value={form.recordingBranding.tagline}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  recordingBranding: { ...p.recordingBranding, tagline: e.target.value },
                }))
              }
              maxLength={100}
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Accent Color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.recordingBranding.accentColor}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    recordingBranding: { ...p.recordingBranding, accentColor: e.target.value },
                  }))
                }
                className="h-9 w-11 rounded-lg border border-[var(--border-subtle)] bg-transparent p-0.5 cursor-pointer"
              />
              <Input
                value={form.recordingBranding.accentColor}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    recordingBranding: { ...p.recordingBranding, accentColor: e.target.value },
                  }))
                }
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] p-2.5">
            <span>Show Intro ({form.recordingBranding.introDurationSec}s)</span>
            <Switch
              checked={form.recordingBranding.showIntro}
              onCheckedChange={(checked) =>
                setForm((p) => ({
                  ...p,
                  recordingBranding: { ...p.recordingBranding, showIntro: checked },
                }))
              }
            />
          </label>
          <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] p-2.5">
            <span>Show Watermark</span>
            <Switch
              checked={form.recordingBranding.showWatermark}
              onCheckedChange={(checked) =>
                setForm((p) => ({
                  ...p,
                  recordingBranding: { ...p.recordingBranding, showWatermark: checked },
                }))
              }
            />
          </label>
          <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] p-2.5">
            <span>Show Outro ({form.recordingBranding.outroDurationSec}s)</span>
            <Switch
              checked={form.recordingBranding.showOutro}
              onCheckedChange={(checked) =>
                setForm((p) => ({
                  ...p,
                  recordingBranding: { ...p.recordingBranding, showOutro: checked },
                }))
              }
            />
          </label>
        </div>
      </Card>

      {/* Retention Policy */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold">Automatic Retention &amp; Cleanup Policy</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Notify recording owners in advance before removing expired recordings when retention is enabled.
            </p>
          </div>
          <Switch
            checked={form.retentionEnabled}
            onCheckedChange={(checked) => setForm((p) => ({ ...p, retentionEnabled: checked }))}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Retention Window (Days)</label>
            <Input
              type="number"
              min={1}
              max={form.maxRetentionDays}
              value={form.retentionDays}
              onChange={(e) => setForm((p) => ({ ...p, retentionDays: Number(e.target.value) }))}
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Maximum Allowed Retention (Days)</label>
            <Input
              type="number"
              min={1}
              max={3650}
              value={form.maxRetentionDays}
              onChange={(e) => setForm((p) => ({ ...p, maxRetentionDays: Number(e.target.value) }))}
              className="h-9 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[var(--text-secondary)] font-medium">Notify Owners Before Delete (Days)</label>
            <Input
              type="number"
              min={1}
              max={30}
              value={form.notifyDaysBeforeDeletion}
              onChange={(e) =>
                setForm((p) => ({ ...p, notifyDaysBeforeDeletion: Number(e.target.value) }))
              }
              className="h-9 text-xs"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-[var(--text-muted)]">
            Users are always notified before automated deletion runs in the background worker.
          </span>
          <Button
            size="xs"
            variant="outline"
            loading={previewMutation.isPending && !pendingConfirmSave}
            onClick={() => {
              setPendingConfirmSave(false);
              previewMutation.mutate(Number(form.retentionDays));
            }}
          >
            Preview Retention Impact
          </Button>
        </div>
      </Card>

      {/* Cloud Providers OAuth Configuration */}
      <Card className="p-5 space-y-5">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Cloud className="h-4 w-4 text-[var(--accent-primary)]" />
            Personal Cloud Storage Providers
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Each participant connects and owns their own personal Drive/OneDrive/Dropbox tokens. Admins never gain access to users&apos; personal files.
          </p>
        </div>

        {/* Google Drive */}
        <div className="rounded-xl border border-[var(--border-subtle)] p-4 flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-medium">
              Google Drive
              <Badge variant={pMeta.google_drive?.oauthConfigured ? 'success' : 'warning'}>
                {pMeta.google_drive?.oauthConfigured ? 'OAuth Env Ready' : 'Env Missing'}
              </Badge>
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              Configured via GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI.
            </div>
          </div>
          <Switch
            checked={form.providers.google_drive.enabled}
            onCheckedChange={(checked) =>
              setForm((p) => ({
                ...p,
                providers: { ...p.providers, google_drive: { enabled: checked } },
              }))
            }
          />
        </div>

        {/* Microsoft OneDrive */}
        <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              Microsoft OneDrive (OAuth 2.0)
              <Badge variant={pMeta.onedrive?.oauthConfigured ? 'success' : 'warning'}>
                {pMeta.onedrive?.oauthConfigured ? 'Configured' : 'Needs OAuth App'}
              </Badge>
              {pMeta.onedrive?.hasClientSecret && (
                <Badge variant="default">Secret: {pMeta.onedrive.clientSecretMasked}</Badge>
              )}
            </div>
            <Switch
              checked={form.providers.onedrive.enabled}
              onCheckedChange={(checked) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    onedrive: { ...p.providers.onedrive, enabled: checked },
                  },
                }))
              }
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <Input
              placeholder="Azure App Client ID"
              value={form.providers.onedrive.clientId}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    onedrive: { ...p.providers.onedrive, clientId: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs"
            />
            <Input
              placeholder="Tenant ID (default: common)"
              value={form.providers.onedrive.tenantId}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    onedrive: { ...p.providers.onedrive, tenantId: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs"
            />
            <Input
              placeholder="Redirect URI (/api/v1/integrations/storage/onedrive/callback)"
              value={form.providers.onedrive.redirectUri}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    onedrive: { ...p.providers.onedrive, redirectUri: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs"
            />
            <Input
              type="password"
              placeholder={
                pMeta.onedrive?.hasClientSecret ? '•••••••• (saved encrypted)' : 'Client Secret'
              }
              value={form.providers.onedrive.clientSecret}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    onedrive: { ...p.providers.onedrive, clientSecret: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs font-mono"
            />
          </div>
        </div>

        {/* Dropbox */}
        <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              Dropbox (OAuth 2.0)
              <Badge variant={pMeta.dropbox?.oauthConfigured ? 'success' : 'warning'}>
                {pMeta.dropbox?.oauthConfigured ? 'Configured' : 'Needs OAuth App'}
              </Badge>
              {pMeta.dropbox?.hasClientSecret && (
                <Badge variant="default">Secret: {pMeta.dropbox.clientSecretMasked}</Badge>
              )}
            </div>
            <Switch
              checked={form.providers.dropbox.enabled}
              onCheckedChange={(checked) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    dropbox: { ...p.providers.dropbox, enabled: checked },
                  },
                }))
              }
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <Input
              placeholder="Dropbox App Key (Client ID)"
              value={form.providers.dropbox.clientId}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    dropbox: { ...p.providers.dropbox, clientId: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs"
            />
            <Input
              placeholder="Redirect URI (/api/v1/integrations/storage/dropbox/callback)"
              value={form.providers.dropbox.redirectUri}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    dropbox: { ...p.providers.dropbox, redirectUri: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs"
            />
            <Input
              type="password"
              placeholder={
                pMeta.dropbox?.hasClientSecret ? '•••••••• (saved encrypted)' : 'Dropbox App Secret'
              }
              value={form.providers.dropbox.clientSecret}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  providers: {
                    ...p.providers,
                    dropbox: { ...p.providers.dropbox, clientSecret: e.target.value },
                  },
                }))
              }
              className="h-9 text-xs font-mono"
            />
          </div>
        </div>
      </Card>

      {/* Retention Impact Confirmation Modal */}
      <Dialog
        open={Boolean(impactDialog)}
        onOpenChange={() => {
          setImpactDialog(null);
          setPendingConfirmSave(false);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {pendingConfirmSave ? (
                <AlertTriangle className="h-5 w-5 text-[var(--warning)]" />
              ) : (
                <ShieldCheck className="h-5 w-5 text-[var(--accent-primary)]" />
              )}
              Retention Impact Preview ({impactDialog?.days} days)
            </DialogTitle>
            <DialogDescription>
              {impactDialog?.affectedCount === 0
                ? 'No existing recordings are currently older than the selected retention window.'
                : `${impactDialog?.affectedCount} recording(s) created before ${
                    impactDialog?.cutoff ? new Date(impactDialog.cutoff).toLocaleDateString() : ''
                  } will be scheduled for retention notification and cleanup.`}
            </DialogDescription>
          </DialogHeader>

          {(impactDialog?.sample || []).length > 0 && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
              {impactDialog.sample.map((rec) => (
                <div
                  key={rec._id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <span className="truncate font-medium">
                    {rec.title || rec.fileName || rec._id}
                  </span>
                  <span className="text-[var(--text-muted)] shrink-0">
                    {formatBytes(rec.sizeBytes)} · {new Date(rec.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setImpactDialog(null);
                setPendingConfirmSave(false);
              }}
            >
              {pendingConfirmSave ? 'Cancel' : 'Close'}
            </Button>
            {pendingConfirmSave && (
              <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                Confirm &amp; Save Policy
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
