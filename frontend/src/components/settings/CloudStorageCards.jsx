import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Cloud,
  FolderPlus,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { integrationsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { formatBytes } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';

function SingleCloudProviderCard({ providerKey, title, description, status }) {
  const queryClient = useQueryClient();
  const [testing, setTesting] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const { data: foldersData } = useQuery({
    queryKey: ['cloud-folders', providerKey],
    queryFn: () => integrationsApi.cloudFolders(providerKey),
    enabled: Boolean(status?.connected),
  });

  const updatePrefMutation = useMutation({
    mutationFn: (payload) => integrationsApi.updateStoragePreferences({ provider: providerKey, ...payload }),
    onSuccess: () => {
      toast.success(`${title} preferences saved`);
      queryClient.invalidateQueries({ queryKey: ['all-storage-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => integrationsApi.cloudDisconnect(providerKey),
    onSuccess: () => {
      toast.success(`${title} disconnected`);
      queryClient.invalidateQueries({ queryKey: ['all-storage-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleConnect = async () => {
    try {
      const res = await integrationsApi.cloudConnectUrl(providerKey, '/settings?tab=recording');
      window.location.href = res.authUrl;
    } catch (err) {
      toast.error(getApiErrorMessage(err, `Unable to start ${title} authorization`));
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await integrationsApi.cloudTest(providerKey);
      toast.success(`${title} verified (${res.email || 'connected'})`);
      queryClient.invalidateQueries({ queryKey: ['all-storage-status'] });
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const res = await integrationsApi.cloudCreateFolder(providerKey, newFolderName.trim());
      setNewFolderName('');
      queryClient.invalidateQueries({ queryKey: ['cloud-folders', providerKey] });
      queryClient.invalidateQueries({ queryKey: ['all-storage-status'] });
      toast.success(`Folder "${res.folder.name}" selected`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const folders = foldersData?.folders || [
    { id: status?.selectedFolderId || 'root', name: status?.selectedFolderName || 'Root folder' },
  ];

  return (
    <Card className="p-6 space-y-4 text-sm">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Cloud className="h-4 w-4 text-[var(--accent-primary)]" />
            <h3 className="text-base font-semibold">{title}</h3>
            {status?.connected ? (
              <Badge variant="success">
                <CheckCircle2 className="h-3 w-3" />
                Connected
              </Badge>
            ) : !status?.enabledByAdmin ? (
              <Badge variant="default">Disabled by admin</Badge>
            ) : (
              <Badge variant="default">Not connected</Badge>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)]">{description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {status?.connected ? (
            <>
              <Button size="sm" variant="secondary" loading={testing} onClick={handleTest}>
                <RefreshCw className="h-3.5 w-3.5" />
                Test
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={disconnectMutation.isPending}
                onClick={() => disconnectMutation.mutate()}
              >
                <Unplug className="h-3.5 w-3.5 text-[var(--danger)]" />
                Disconnect
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={!status?.enabledByAdmin || !status?.configured}
              onClick={handleConnect}
            >
              Connect {title}
            </Button>
          )}
        </div>
      </div>

      {status?.connected && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-[var(--text-secondary)]">
              Account: <strong className="text-[var(--text-primary)]">{status.accountEmail || 'Authorized'}</strong>
              {status.quotaTotalBytes > 0 && (
                <span className="ml-2 text-[var(--text-muted)]">
                  · {formatBytes(status.quotaUsedBytes || 0)} / {formatBytes(status.quotaTotalBytes)} used
                </span>
              )}
            </div>
            <Badge variant="accent">
              <ShieldCheck className="h-3 w-3" />
              Private account tokens
            </Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-[var(--text-secondary)]">Destination folder</label>
              <select
                value={status.selectedFolderId || ''}
                onChange={(e) => {
                  const found = folders.find((f) => f.id === e.target.value);
                  updatePrefMutation.mutate({
                    selectedFolderId: e.target.value,
                    selectedFolderName: found?.name || 'Root folder',
                  });
                }}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <form onSubmit={handleCreateFolder} className="space-y-1">
              <label className="text-xs text-[var(--text-secondary)]">Create subfolder</label>
              <div className="flex gap-1.5">
                <Input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name..."
                  className="h-9 text-xs"
                />
                <Button type="submit" size="sm" variant="secondary" loading={creatingFolder}>
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {!status?.connected && !status?.configured && status?.enabledByAdmin && (
        <p className="text-xs text-[var(--text-muted)]">
          OAuth client credentials for {title} can be added by an administrator in Admin Panel → Storage Policy.
        </p>
      )}
    </Card>
  );
}

export function CloudStorageCards() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['all-storage-status'],
    queryFn: integrationsApi.storageStatus,
  });

  const handleDefaultChange = async (defaultDestination) => {
    try {
      await integrationsApi.updateStoragePreferences({ defaultDestination });
      queryClient.invalidateQueries({ queryKey: ['all-storage-status'] });
      toast.success('Default recording destination updated');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const providers = data?.providers || {};

  return (
    <div className="space-y-4">
      <Card className="p-6 space-y-3 text-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Default recording destination</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Pre-select your personal drive in the destination dialog before recording starts.
            </p>
          </div>
          <select
            value={data?.defaultDestination || 'ask'}
            onChange={(e) => handleDefaultChange(e.target.value)}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs"
          >
            <option value="ask">Ask before each recording</option>
            <option value="google_drive">My Google Drive</option>
            <option value="onedrive">My Microsoft OneDrive</option>
            <option value="dropbox">My Dropbox</option>
            <option value="app_storage">Application Storage</option>
          </select>
        </div>

        {data?.policy && (!data.policy.allowMeetingRecording || !data.policy.allowPersistentRecordingStorage) && (
          <div className="rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning)]">
            {!data.policy.allowMeetingRecording
              ? 'Meeting recording is currently disabled by administrator policy.'
              : 'Persistent stored recordings are disabled by administrator policy right now.'}
          </div>
        )}
      </Card>

      <SingleCloudProviderCard
        providerKey="onedrive"
        title="Microsoft OneDrive"
        description="Connect your personal or Microsoft 365 OneDrive account via OAuth 2.0."
        status={providers.onedrive}
      />

      <SingleCloudProviderCard
        providerKey="dropbox"
        title="Dropbox"
        description="Save recordings directly into your connected Dropbox folder."
        status={providers.dropbox}
      />
    </div>
  );
}
