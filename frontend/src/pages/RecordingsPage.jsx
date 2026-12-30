import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Cloud,
  Download,
  ExternalLink,
  HardDrive,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { recordingsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { formatBytes, formatDuration } from '@/lib/utils';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function uploadStatusBadge(rec) {
  switch (rec.uploadStatus) {
    case 'completed':
      return <Badge variant="success">Upload completed</Badge>;
    case 'uploading':
      return <Badge variant="accent">Uploading {rec.uploadProgress ? `${rec.uploadProgress}%` : '...'}</Badge>;
    case 'pending':
      return <Badge variant="default">Upload pending</Badge>;
    case 'action_required':
      return <Badge variant="warning">Reconnect Drive</Badge>;
    case 'failed':
      return <Badge variant="danger">Upload failed</Badge>;
    default:
      return <Badge variant="default">{rec.uploadStatus || rec.status}</Badge>;
  }
}

function captureStatusLabel(status) {
  switch (status) {
    case 'requested':
      return 'Recording requested';
    case 'starting':
      return 'Starting recording';
    case 'recording':
    case 'in_progress':
      return 'Recording in progress';
    case 'paused':
      return 'Paused';
    case 'stop_requested':
    case 'stopping':
      return 'Stopping recording';
    case 'processing':
      return 'Recording processing';
    case 'applying_branding':
      return 'Applying branding';
    case 'upload_pending':
      return 'Preparing upload';
    case 'uploading':
      return 'Uploading recording';
    case 'ready':
    case 'completed':
      return 'Finalized';
    case 'failed':
      return 'Capture failed';
    default:
      return status || 'Processing';
  }
}

export function RecordingsPage() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [destFilter, setDestFilter] = useState('all');
  const [playbackRec, setPlaybackRec] = useState(null);
  const [playbackUrl, setPlaybackUrl] = useState('');
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['user-recordings', query, destFilter],
    queryFn: () =>
      recordingsApi.listUserRecordings({
        ...(query ? { q: query } : {}),
        ...(destFilter !== 'all' ? { destination: destFilter } : {}),
      }),
    refetchInterval: (q) =>
      (q.state.data?.recordings || []).some(
        (r) =>
          r.uploadStatus === 'pending' ||
          r.uploadStatus === 'uploading' ||
          ['stop_requested', 'stopping', 'processing', 'applying_branding', 'upload_pending', 'uploading'].includes(
            r.processingStatus || r.status
          )
      )
        ? 4000
        : false,
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, title }) => recordingsApi.renameRecording(id, title),
    onSuccess: () => {
      toast.success('Recording renamed');
      setRenameTarget(null);
      queryClient.invalidateQueries({ queryKey: ['user-recordings'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => recordingsApi.deleteRecording(id),
    onSuccess: () => {
      toast.success('Recording deleted');
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['user-recordings'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const retryMutation = useMutation({
    mutationFn: (id) => recordingsApi.retryUpload(id),
    onSuccess: () => {
      toast.success('Upload retry queued');
      queryClient.invalidateQueries({ queryKey: ['user-recordings'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handlePlayOrDownload = async (rec, download = false) => {
    try {
      const res = await recordingsApi.getDownloadUrl(rec._id, download);
      if (download) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else {
        setPlaybackRec(rec);
        setPlaybackUrl(res.streamUrl || res.url);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const recordings = data?.recordings || [];

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Recordings</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Private recordings saved to your Google Drive or application storage.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search recordings..."
                className="pl-9"
              />
            </div>
            <Link to="/settings?tab=recording">
              <Button variant="outline" size="sm">
                <HardDrive className="h-4 w-4" />
                Drive settings
              </Button>
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All (${recordings.length})` },
            { id: 'google_drive', label: 'Google Drive' },
            { id: 'app_storage', label: 'App Storage' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDestFilter(opt.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                destFilter === opt.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="py-16 text-center text-sm text-[var(--text-muted)]">
            Loading recordings...
          </div>
        ) : isError ? (
          <Card className="p-8 text-center space-y-3">
            <div className="text-sm font-medium">Could not load recordings</div>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </Card>
        ) : recordings.length === 0 ? (
          <Card className="p-12 text-center space-y-2">
            <Video className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
            <div className="text-sm font-medium">No recordings yet</div>
            <p className="text-xs text-[var(--text-muted)]">
              Start a recording inside a meeting and save it to Google Drive or application storage.
            </p>
          </Card>
        ) : (
          <div className="space-y-3">
            {recordings.map((rec) => (
              <Card key={rec._id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-base truncate">
                        {rec.title || rec.meetingTitle || 'Meeting Recording'}
                      </h2>
                      <Badge variant={rec.destination === 'google_drive' ? 'accent' : 'default'}>
                        {rec.destination === 'google_drive' ? (
                          <HardDrive className="h-3 w-3" />
                        ) : (
                          <Cloud className="h-3 w-3" />
                        )}
                        {rec.destination === 'google_drive' ? 'Google Drive' : 'App Storage'}
                      </Badge>
                      {uploadStatusBadge(rec)}
                      <Badge variant="default">
                        {captureStatusLabel(rec.processingStatus || rec.status)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                      <span>
                        Meeting:{' '}
                        <Link
                          to={`/meetings/${rec.meetingCode}/summary`}
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          {rec.meetingTitle}
                        </Link>
                      </span>
                      <span>·</span>
                      <span>{new Date(rec.meetingDate).toLocaleString()}</span>
                      <span>·</span>
                      <span>{formatDuration(rec.durationSec)}</span>
                      <span>·</span>
                      <span>{formatBytes(rec.sizeBytes)}</span>
                      {rec.destination === 'google_drive' && rec.driveAccountEmail && (
                        <>
                          <span>·</span>
                          <span>Account: {rec.driveAccountEmail}</span>
                        </>
                      )}
                      {rec.destination === 'google_drive' && rec.destinationFolderName && (
                        <>
                          <span>·</span>
                          <span>Folder: {rec.destinationFolderName}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {rec.uploadStatus === 'completed' && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handlePlayOrDownload(rec, false)}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Play
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handlePlayOrDownload(rec, true)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </Button>
                      </>
                    )}

                    {rec.driveWebViewLink && (
                      <a
                        href={rec.driveWebViewLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Button size="sm" variant="outline">
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open in Drive
                        </Button>
                      </a>
                    )}

                    {rec.canManage &&
                      (rec.uploadStatus === 'failed' || rec.uploadStatus === 'action_required') && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={retryMutation.isPending}
                          onClick={() => retryMutation.mutate(rec._id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry upload
                        </Button>
                      )}

                    {rec.canManage && (
                      <>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Rename recording"
                          onClick={() => {
                            setRenameTarget(rec);
                            setRenameTitle(rec.title || rec.meetingTitle || '');
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Delete recording"
                          onClick={() => setDeleteTarget(rec)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {rec.uploadError && (
                  <div className="flex items-start gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{rec.uploadError}</span>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </main>

      {/* Authorized Playback Modal */}
      <Dialog
        open={Boolean(playbackRec)}
        onOpenChange={(v) => {
          if (!v) {
            setPlaybackRec(null);
            setPlaybackUrl('');
          }
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{playbackRec?.title || 'Recording playback'}</DialogTitle>
            <DialogDescription>
              Private stream · {playbackRec?.destination === 'google_drive' ? 'Google Drive' : 'App Storage'}
            </DialogDescription>
          </DialogHeader>
          {playbackUrl && (
            <video
              src={playbackUrl}
              controls
              autoPlay
              className="w-full rounded-xl bg-black aspect-video"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Rename Recording Dialog */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(v) => !v && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename recording</DialogTitle>
            <DialogDescription>
              Updates the recording title in Meridian{renameTarget?.driveFileId ? ' and Google Drive' : ''}.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (renameTarget && renameTitle.trim()) {
                renameMutation.mutate({ id: renameTarget._id, title: renameTitle.trim() });
              }
            }}
          >
            <Input
              value={renameTitle}
              onChange={(e) => setRenameTitle(e.target.value)}
              placeholder="Recording title..."
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={renameMutation.isPending}>
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Recording Confirmation */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete recording?</DialogTitle>
            <DialogDescription>
              This permanently removes "{deleteTarget?.title || 'this recording'}" from Meridian
              {deleteTarget?.driveFileId ? ' and Google Drive' : ''}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(deleteTarget._id)}
            >
              Delete permanently
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <LegalFooter />
    </div>
  );
}
