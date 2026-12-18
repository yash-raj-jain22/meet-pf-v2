import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FolderPlus,
  HardDrive,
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

export function GoogleDriveCard() {
  const queryClient = useQueryClient();
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const { data: driveStatus, isLoading, refetch: refetchStatus } = useQuery({
    queryKey: ['google-drive-status'],
    queryFn: integrationsApi.googleDriveStatus,
  });

  const { data: foldersData, refetch: refetchFolders } = useQuery({
    queryKey: ['google-drive-folders'],
    queryFn: integrationsApi.googleDriveFolders,
    enabled: Boolean(driveStatus?.connected),
  });

  const updatePrefsMutation = useMutation({
    mutationFn: integrationsApi.updateGoogleDrivePreferences,
    onSuccess: () => {
      toast.success('Google Drive recording settings saved');
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const disconnectMutation = useMutation({
    mutationFn: integrationsApi.disconnectGoogleDrive,
    onSuccess: () => {
      setTestResult(null);
      toast.success('Google Drive disconnected');
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      queryClient.invalidateQueries({ queryKey: ['google-drive-folders'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const res = await integrationsApi.googleDriveConnectUrl('/settings?tab=recording');
      window.location.href = res.authUrl;
    } catch (err) {
      setConnecting(false);
      toast.error(getApiErrorMessage(err, 'Unable to start Google Drive authorization'));
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await integrationsApi.testGoogleDrive();
      setTestResult({ ok: true, ...res });
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      toast.success(`Google Drive verified (${res.email})`);
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Google Drive connection check failed');
      setTestResult({ ok: false, error: msg });
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const res = await integrationsApi.createGoogleDriveFolder(newFolderName.trim(), true);
      setNewFolderName('');
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      queryClient.invalidateQueries({ queryKey: ['google-drive-folders'] });
      toast.success(`Folder "${res.folder.name}" created and selected`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const folders = foldersData?.folders || [
    {
      id: driveStatus?.selectedFolderId || 'root',
      name: driveStatus?.selectedFolderName || 'My Drive',
    },
  ];

  return (
    <Card className="p-6 space-y-4 text-sm">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <HardDrive className="h-4 w-4 text-[var(--accent-primary)]" />
            <h2 className="text-base font-semibold">Google Drive recording destination</h2>
            {driveStatus?.connected ? (
              <Badge variant="success">
                <CheckCircle2 className="h-3 w-3" />
                Connected
              </Badge>
            ) : driveStatus?.status === 'revoked' ? (
              <Badge variant="danger">Authorization revoked</Badge>
            ) : (
              <Badge variant="default">Disconnected</Badge>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {driveStatus?.connected
              ? `Connected Google account: ${driveStatus.email}`
              : 'Connect your own Google account using narrow drive.file access. Your recordings stay private in your personal Google Drive.'}{' '}
            <Link
              to="/privacy-policy#google-drive-distinction"
              className="text-[var(--accent-primary)] hover:underline"
            >
              Privacy details
            </Link>{' '}
            ·{' '}
            <Link
              to="/recording-policy"
              className="text-[var(--accent-primary)] hover:underline"
            >
              Recording policy
            </Link>{' '}
            ·{' '}
            <Link
              to="/data-deletion"
              className="text-[var(--accent-primary)] hover:underline"
            >
              Data deletion
            </Link>
          </p>
          {driveStatus?.lastValidatedAt && driveStatus?.connected && (
            <p className="text-[11px] text-[var(--text-muted)]">
              Last validated: {new Date(driveStatus.lastValidatedAt).toLocaleString()}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {driveStatus?.connected ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={testing}
                onClick={handleTestConnection}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Test connection
              </Button>
              <Button
                variant="outline"
                size="sm"
                loading={disconnectMutation.isPending}
                onClick={() => disconnectMutation.mutate()}
              >
                <Unplug className="h-3.5 w-3.5" />
                Disconnect
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              loading={connecting}
              disabled={isLoading || !driveStatus?.configured}
              onClick={handleConnect}
            >
              {driveStatus?.status === 'revoked' || driveStatus?.status === 'expired'
                ? 'Reconnect Google Drive'
                : 'Connect Google Drive'}
            </Button>
          )}
        </div>
      </div>

      {testResult && (
        <div
          className={`flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
            testResult.ok
              ? 'bg-[var(--success-soft)] text-[var(--success)]'
              : 'bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          {testResult.ok ? (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Drive connection verified for <strong>{testResult.email}</strong> (folder:{' '}
                <strong>{testResult.folderName}</strong>
                {testResult.quotaLimitBytes > 0
                  ? ` · ${formatBytes(testResult.quotaUsedBytes || 0)} used of ${formatBytes(
                      testResult.quotaLimitBytes
                    )}`
                  : ''}
                ).
              </span>
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{testResult.error}</span>
            </>
          )}
        </div>
      )}

      {!isLoading && !driveStatus?.configured && (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning)]">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Google Drive OAuth is not configured on the backend yet (`GOOGLE_CLIENT_ID`,
            `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`).
          </span>
        </div>
      )}

      {driveStatus?.lastError && !testResult && (
        <div className="flex items-start gap-2 rounded-xl bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{driveStatus.lastError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[var(--text-secondary)]">
            Default recording destination
          </label>
          <select
            value={driveStatus?.defaultDestination || 'ask'}
            onChange={(e) =>
              updatePrefsMutation.mutate({ defaultDestination: e.target.value })
            }
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
          >
            <option value="ask">Ask before every recording</option>
            <option value="google_drive" disabled={!driveStatus?.connected}>
              My Google Drive {driveStatus?.connected ? `(${driveStatus.email})` : '(Connect first)'}
            </option>
            {driveStatus?.appStorageAvailable && (
              <option value="app_storage">Application storage (Cloudinary)</option>
            )}
          </select>
        </div>

        {driveStatus?.connected && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              Preferred Google Drive folder
            </label>
            <div className="flex gap-1.5">
              <select
                value={driveStatus.selectedFolderId || 'root'}
                onChange={(e) => {
                  const chosen = folders.find((f) => f.id === e.target.value);
                  updatePrefsMutation.mutate({
                    selectedFolderId: e.target.value,
                    selectedFolderName: chosen?.name || 'My Drive',
                  });
                }}
                className="h-10 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Refresh Drive folders"
                onClick={() => {
                  refetchStatus();
                  refetchFolders();
                }}
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {driveStatus?.connected && (
        <form onSubmit={handleCreateFolder} className="flex flex-col sm:flex-row gap-2 pt-1">
          <Input
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Create new Drive folder (e.g. Client Calls)..."
            className="h-9 text-xs flex-1"
          />
          <Button type="submit" size="sm" variant="secondary" loading={creatingFolder}>
            <FolderPlus className="h-3.5 w-3.5" />
            Create folder
          </Button>
        </form>
      )}
    </Card>
  );
}
