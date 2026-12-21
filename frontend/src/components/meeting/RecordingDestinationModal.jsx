import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FolderPlus,
  HardDrive,
  Lock,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { integrationsApi, recordingsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/surfaces';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function RecordingDestinationModal({
  open,
  onOpenChange,
  meetingCode,
  onConfirmStart,
}) {
  const queryClient = useQueryClient();
  const [destination, setDestination] = useState('google_drive');
  const [mode, setMode] = useState('video');
  const [accessPolicy, setAccessPolicy] = useState('host_only');
  const [retentionDays, setRetentionDays] = useState(30);
  const [folderId, setFolderId] = useState('root');
  const [folderName, setFolderName] = useState('My Drive');
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [rememberChoice, setRememberChoice] = useState(true);
  const [starting, setStarting] = useState(false);
  const [connectingDrive, setConnectingDrive] = useState(false);

  const { data: capData, isLoading: loadingCaps, refetch: refetchCaps } = useQuery({
    queryKey: ['meeting-recording-caps', meetingCode],
    queryFn: () => recordingsApi.list(meetingCode),
    enabled: open && Boolean(meetingCode),
  });

  const { data: driveStatus, refetch: refetchDrive } = useQuery({
    queryKey: ['google-drive-status'],
    queryFn: integrationsApi.googleDriveStatus,
    enabled: open,
  });

  const driveConnected = Boolean(driveStatus?.connected ?? capData?.capabilities?.driveConnected);
  const driveConfigured = Boolean(
    driveStatus?.configured ?? capData?.capabilities?.googleDriveConfigured
  );
  const appStorageAvailable = Boolean(capData?.capabilities?.appStorageAvailable);
  const cloudProviders = capData?.capabilities?.cloudProviders || {};
  const recordingStorageAllowed =
    capData?.capabilities?.allowMeetingRecording !== false &&
    capData?.capabilities?.allowPersistentRecordingStorage !== false;

  const { data: foldersData, refetch: refetchFolders } = useQuery({
    queryKey: ['google-drive-folders'],
    queryFn: integrationsApi.googleDriveFolders,
    enabled: open && driveConnected,
  });

  useEffect(() => {
    if (!open) return;
    const def = driveStatus?.defaultDestination || capData?.capabilities?.defaultDestination;
    if (def === 'app_storage' && appStorageAvailable) {
      setDestination('app_storage');
    } else if (def === 'google_drive' || driveConnected) {
      setDestination('google_drive');
    } else if (appStorageAvailable) {
      setDestination('app_storage');
    } else {
      setDestination('google_drive');
    }

    const selId = driveStatus?.selectedFolderId || capData?.capabilities?.selectedFolderId;
    const selName = driveStatus?.selectedFolderName || capData?.capabilities?.selectedFolderName;
    if (selId) setFolderId(selId);
    if (selName) setFolderName(selName);
  }, [open, driveStatus, capData, driveConnected, appStorageAvailable]);

  const folders = foldersData?.folders || [
    { id: folderId || 'root', name: folderName || 'My Drive' },
  ];

  const handleConnectDrive = async () => {
    setConnectingDrive(true);
    try {
      const returnTo = `/meet/${meetingCode}`;
      const res = await integrationsApi.googleDriveConnectUrl(returnTo);
      const popup = window.open(
        res.authUrl,
        'meridian_gdrive_oauth',
        'width=540,height=660,menubar=no,toolbar=no'
      );
      if (!popup) {
        window.location.href = res.authUrl;
        return;
      }
      toast.info('Complete Google Drive authorization in the opened window');
      const pollTimer = setInterval(async () => {
        if (popup.closed) {
          clearInterval(pollTimer);
          setConnectingDrive(false);
          await Promise.all([refetchDrive(), refetchCaps(), refetchFolders()]);
        }
      }, 900);
    } catch (err) {
      setConnectingDrive(false);
      toast.error(getApiErrorMessage(err, 'Could not start Google Drive authorization'));
    }
  };

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const res = await integrationsApi.createGoogleDriveFolder(newFolderName.trim(), true);
      setFolderId(res.folder.id);
      setFolderName(res.folder.name);
      setNewFolderName('');
      setShowNewFolder(false);
      queryClient.invalidateQueries({ queryKey: ['google-drive-folders'] });
      queryClient.invalidateQueries({ queryKey: ['google-drive-status'] });
      toast.success(`Folder "${res.folder.name}" selected`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleConfirm = async () => {
    if (destination === 'none') {
      onOpenChange(false);
      return;
    }
    if (destination === 'google_drive' && !driveConnected) {
      toast.error('Connect Google Drive first or select another recording destination.');
      return;
    }
    if (destination === 'onedrive' && !cloudProviders?.onedrive?.connected) {
      toast.error('Connect Microsoft OneDrive first or pick another recording destination.');
      return;
    }
    if (destination === 'dropbox' && !cloudProviders?.dropbox?.connected) {
      toast.error('Connect Dropbox first or pick another recording destination.');
      return;
    }
    if (destination === 'app_storage' && !appStorageAvailable) {
      toast.error('Application storage is not configured on this server.');
      return;
    }

    setStarting(true);
    try {
      if (rememberChoice) {
        await integrationsApi
          .updateStoragePreferences({
            defaultDestination: destination,
            ...(destination === 'google_drive'
              ? { provider: 'google_drive', selectedFolderId: folderId, selectedFolderName: folderName }
              : {}),
          })
          .catch(() => {});
      }

      const chosenCloud = cloudProviders?.[destination];
      await onConfirmStart({
        destination,
        mode,
        accessPolicy,
        retentionDays,
        folderId:
          destination === 'google_drive'
            ? folderId
            : chosenCloud?.selectedFolderId || undefined,
        folderName:
          destination === 'google_drive'
            ? folderName
            : chosenCloud?.selectedFolderName || undefined,
      });
      onOpenChange(false);
    } finally {
      setStarting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose where to save this recording</DialogTitle>
          <DialogDescription>
            Select where this recording will be saved before capture begins. Participants see an
            active recording indicator.
          </DialogDescription>
        </DialogHeader>

        {loadingCaps ? (
          <div className="py-6 text-center text-sm text-[var(--text-muted)]">
            Checking storage options...
          </div>
        ) : !recordingStorageAllowed ? (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-xl border border-[var(--warning)]/35 bg-[var(--warning-soft)] p-4 text-xs text-[var(--warning)]">
              {capData?.capabilities?.allowMeetingRecording === false
                ? 'Meeting recording is currently disabled by administrator policy.'
                : 'Persistent recording storage is currently turned off by administrator policy. New stored recordings cannot be started right now.'}
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : capData?.capabilities?.canStartRecording === false ? (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 text-xs text-[var(--text-secondary)]">
              {capData?.capabilities?.recordingOwnerEmail
                ? 'Only the primary meeting host is allowed to start recording under the current meeting policy.'
                : 'Sign in with a personal account and receive recording permission to start a recording.'}
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            {capData?.capabilities?.recordingOwnerEmail && (
              <div className="flex items-center justify-between rounded-xl bg-[var(--bg-surface-subtle)]/70 px-3 py-2 text-xs text-[var(--text-secondary)]">
                <span>
                  Recording owner:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {capData.capabilities.recordingOwnerName}
                  </strong>{' '}
                  ({capData.capabilities.recordingOwnerEmail})
                </span>
                <Badge variant="default">Private owner credentials</Badge>
              </div>
            )}

            {!driveConnected && !appStorageAvailable && (
              <div className="flex items-start gap-2 rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-xs text-[var(--warning)]">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Connect your personal Google Drive account below to save recordings. Recordings are
                  never saved to another user’s or the platform owner’s Google Drive.
                </span>
              </div>
            )}
            {/* Option A: Google Drive */}
            <div
              onClick={() => setDestination('google_drive')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setDestination('google_drive');
              }}
              className={`rounded-xl border p-3.5 transition-colors cursor-pointer space-y-2.5 ${
                destination === 'google_drive'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/35'
                  : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <HardDrive className="h-4 w-4 text-[var(--accent-primary)] mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold text-sm flex items-center gap-2">
                      Save to my Google Drive
                      {driveConnected ? (
                        <Badge variant="success">
                          <CheckCircle2 className="h-3 w-3" />
                          Connected
                        </Badge>
                      ) : (
                        <Badge variant="warning">Not connected</Badge>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {driveConnected
                        ? `Saves privately to ${driveStatus?.email || capData?.capabilities?.driveEmail}`
                        : driveConfigured
                          ? 'Authorize your Google account to save recordings directly into your Drive.'
                          : 'Google Drive OAuth credentials are not configured on the backend yet.'}
                    </p>
                  </div>
                </div>
                <input
                  type="radio"
                  name="rec-destination"
                  checked={destination === 'google_drive'}
                  onChange={() => setDestination('google_drive')}
                />
              </div>

              {destination === 'google_drive' && (
                <div
                  className="pt-2 border-t border-[var(--border-subtle)] space-y-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {driveConnected ? (
                    <>
                      <div className="flex items-center gap-2">
                        <select
                          value={folderId}
                          onChange={(e) => {
                            const f = folders.find((x) => x.id === e.target.value);
                            setFolderId(e.target.value);
                            setFolderName(f?.name || 'My Drive');
                          }}
                          aria-label="Google Drive destination folder"
                          className="h-9 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                        >
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              Folder: {f.name}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setShowNewFolder((v) => !v)}
                        >
                          <FolderPlus className="h-3.5 w-3.5" />
                          New
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Refresh folders"
                          onClick={() => refetchFolders()}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                      </div>

                      {showNewFolder && (
                        <form onSubmit={handleCreateFolder} className="flex gap-2">
                          <Input
                            value={newFolderName}
                            onChange={(e) => setNewFolderName(e.target.value)}
                            placeholder="New Drive folder name..."
                            className="h-8 text-xs"
                          />
                          <Button type="submit" size="sm" loading={creatingFolder}>
                            Create
                          </Button>
                        </form>
                      )}
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[var(--warning)] flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {driveStatus?.lastError || 'Authorization required before saving to Google Drive.'}
                      </span>
                      {driveConfigured && (
                        <Button
                          type="button"
                          size="sm"
                          loading={connectingDrive}
                          onClick={handleConnectDrive}
                        >
                          Connect Google Drive
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Connected OneDrive & Dropbox options */}
            {[
              { key: 'onedrive', title: 'Save to my Microsoft OneDrive' },
              { key: 'dropbox', title: 'Save to my Dropbox' },
            ].map((cp) => {
              const info = cloudProviders?.[cp.key];
              if (!info?.enabledByAdmin && !info?.connected) return null;
              return (
                <div
                  key={cp.key}
                  onClick={() => info?.connected && setDestination(cp.key)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && info?.connected) setDestination(cp.key);
                  }}
                  className={`rounded-xl border p-3.5 transition-colors cursor-pointer ${
                    destination === cp.key
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/35'
                      : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <Cloud className="h-4 w-4 text-[var(--accent-primary)] mt-0.5 shrink-0" />
                      <div>
                        <div className="font-semibold text-sm flex items-center gap-2">
                          {cp.title}
                          {info?.connected ? (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" />
                              Connected
                            </Badge>
                          ) : (
                            <Badge variant="default">Not connected</Badge>
                          )}
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {info?.connected
                            ? `Saves privately to ${info.accountEmail || cp.key} · Folder: ${info.selectedFolderName || 'Root'}`
                            : `Connect your ${cp.key} account in Settings → Storage & Recordings to use this destination.`}
                        </p>
                      </div>
                    </div>
                    <input
                      type="radio"
                      name="rec-destination"
                      disabled={!info?.connected}
                      checked={destination === cp.key}
                      onChange={() => setDestination(cp.key)}
                    />
                  </div>
                </div>
              );
            })}

            {/* Option B: Application Storage (rendered only when configured) */}
            {appStorageAvailable && (
              <div
                onClick={() => setDestination('app_storage')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setDestination('app_storage');
                  }
                }}
                className={`rounded-xl border p-3.5 transition-colors cursor-pointer ${
                  destination === 'app_storage'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/35'
                    : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <Cloud className="h-4 w-4 text-[var(--text-secondary)] mt-0.5 shrink-0" />
                    <div>
                      <div className="font-semibold text-sm flex items-center gap-2">
                        Save to application storage
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                        Owned by you and stored privately on application Cloudinary storage with
                        access limited by your chosen visibility policy.
                      </p>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="rec-destination"
                    checked={destination === 'app_storage'}
                    onChange={() => setDestination('app_storage')}
                  />
                </div>
              </div>
            )}

            {/* Option C: Don't record */}
            <div
              onClick={() => setDestination('none')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setDestination('none');
              }}
              className={`rounded-xl border p-3 transition-colors cursor-pointer ${
                destination === 'none'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/35'
                  : 'border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <XCircle className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                  <div>
                    <div className="font-medium text-sm">Don&apos;t record</div>
                    <div className="text-xs text-[var(--text-muted)]">
                      Continue the meeting without starting a recording.
                    </div>
                  </div>
                </div>
                <input
                  type="radio"
                  name="rec-destination"
                  checked={destination === 'none'}
                  onChange={() => setDestination('none')}
                />
              </div>
            </div>

            {destination !== 'none' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">Format</label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                  >
                    <option value="video">Video + Audio</option>
                    <option value="audio_only">Audio only</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Who can access
                  </label>
                  <select
                    value={accessPolicy}
                    onChange={(e) => setAccessPolicy(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                  >
                    <option value="host_only">Host only (Private)</option>
                    <option value="participants">Meeting participants</option>
                    <option value="invited">Invited attendees</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Retention (days)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value) || 30)}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            )}

            {destination !== 'none' && (
              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  Remember this destination & folder
                </span>
                <Switch checked={rememberChoice} onCheckedChange={setRememberChoice} />
              </div>
            )}

            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed pt-1">
              Hosts must inform participants and comply with local recording consent laws. Review our{' '}
              <a
                href="/recording-policy"
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent-primary)] hover:underline"
              >
                Recording &amp; Consent Policy
              </a>{' '}
              and{' '}
              <a
                href="/privacy-policy"
                target="_blank"
                rel="noreferrer"
                className="text-[var(--accent-primary)] hover:underline"
              >
                Privacy Policy
              </a>
              .
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                variant={destination === 'none' ? 'secondary' : 'destructive'}
                loading={starting}
                disabled={
                  (destination === 'google_drive' && !driveConnected) ||
                  (destination === 'app_storage' && !appStorageAvailable)
                }
                onClick={handleConfirm}
              >
                {destination === 'none' ? 'Continue without recording' : 'Start recording'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
