import React, { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import {
  ArrowDown,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Megaphone,
  Paperclip,
  RotateCw,
  Send,
  Smile,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { chatApi, filesApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { emitWithAck } from '@/services/socket';
import {
  addOptimisticMessage,
  clearUnreadChat,
  markMessageFailed,
  upsertServerMessage,
} from '@/store/meetingSlice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/surfaces';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/overlays';

const QUICK_EMOJIS = ['👍', '👏', '❤️', '😂', '🎉', '🙌', '👀', '🔥', '✅', '💡'];

function AttachmentPreview({ attachment, meetingCode }) {
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (attachment.resourceType === 'image' && attachment.fileId) {
      filesApi
        .getDownloadUrl(attachment.fileId, false, meetingCode)
        .then((res) => setUrl(res.url))
        .catch(() => {});
    }
  }, [attachment.fileId, attachment.resourceType, meetingCode]);

  const handleDownload = async () => {
    try {
      const res = await filesApi.getDownloadUrl(attachment.fileId, true, meetingCode);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not fetch attachment'));
    }
  };

  if (attachment.resourceType === 'image' && url) {
    return (
      <button
        type="button"
        onClick={handleDownload}
        className="mt-1.5 block overflow-hidden rounded-lg border border-[var(--border-subtle)] cursor-pointer"
      >
        <img src={url} alt={attachment.name} className="max-h-40 w-full object-cover" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
    >
      <span className="flex items-center gap-1.5 truncate">
        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
        <span className="truncate">{attachment.name}</span>
      </span>
      <Download className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
    </button>
  );
}

export function ChatPanel({
  meetingCode,
  meeting,
  messages,
  participants,
  self,
  isModerator,
}) {
  const dispatch = useDispatch();
  const [text, setText] = useState('');
  const [scope, setScope] = useState('public'); // 'public' | 'private' | 'announcement'
  const [recipientIdentity, setRecipientIdentity] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [uploadTasks, setUploadTasks] = useState([]); // { id, file, name, size, progress, status: 'uploading'|'failed', error }
  const [showScrollBtn, setShowScrollBtn] = useState(false);

  const listRef = useRef(null);
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);
  const xhrMapRef = useRef(new Map());

  const uploading = uploadTasks.some((t) => t.status === 'uploading');

  const formatFileSize = (bytes = 0) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const uploadSingleFile = async (file, existingTaskId = null) => {
    const taskId = existingTaskId || `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setUploadTasks((prev) => {
      const nextItem = {
        id: taskId,
        file,
        name: file.name,
        size: file.size,
        progress: 0,
        status: 'uploading',
        error: '',
      };
      const idx = prev.findIndex((t) => t.id === taskId);
      if (idx === -1) return [...prev, nextItem];
      const copy = [...prev];
      copy[idx] = nextItem;
      return copy;
    });

    try {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error(`${file.name} exceeds the 10 MB attachment limit`);
      }

      const sign = await filesApi.signUpload({
        meetingCode,
        purpose: 'chat_attachment',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
      });

      const uploaded = await new Promise((resolve, reject) => {
        const form = new FormData();
        form.append('file', file);
        form.append('api_key', sign.apiKey);
        form.append('timestamp', String(sign.timestamp));
        form.append('signature', sign.signature);
        form.append('folder', sign.folder);
        form.append('public_id', sign.publicId);
        form.append('type', sign.deliveryType);

        const xhr = new XMLHttpRequest();
        xhrMapRef.current.set(taskId, xhr);
        xhr.open('POST', sign.uploadUrl, true);
        xhr.timeout = 60_000;

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            const pct = Math.min(95, Math.round((ev.loaded / ev.total) * 95));
            setUploadTasks((prev) =>
              prev.map((t) => (t.id === taskId ? { ...t, progress: pct } : t))
            );
          }
        };

        xhr.onload = () => {
          xhrMapRef.current.delete(taskId);
          let parsed = null;
          try {
            parsed = JSON.parse(xhr.responseText || '{}');
          } catch {
            parsed = null;
          }
          if (xhr.status >= 200 && xhr.status < 300 && parsed?.public_id) {
            resolve(parsed);
          } else {
            reject(
              new Error(
                parsed?.error?.message || `Storage upload failed (HTTP ${xhr.status || 0})`
              )
            );
          }
        };

        xhr.onerror = () => {
          xhrMapRef.current.delete(taskId);
          reject(new Error('Network or CORS error while uploading attachment'));
        };
        xhr.ontimeout = () => {
          xhrMapRef.current.delete(taskId);
          reject(new Error('Upload timed out. Check your connection and retry.'));
        };
        xhr.onabort = () => {
          xhrMapRef.current.delete(taskId);
          reject(Object.assign(new Error('Upload cancelled'), { cancelled: true }));
        };

        xhr.send(form);
      });

      const confirmed = await filesApi.confirmUpload({
        meetingCode,
        publicId: uploaded.public_id,
        resourceType: sign.resourceType,
        originalName: file.name,
        mimeType: sign.effectiveMimeType || file.type || 'application/octet-stream',
        sizeBytes: file.size,
        format: uploaded.format || '',
      });

      setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
      setPendingAttachments((prev) => [
        ...prev,
        {
          fileId: confirmed.file._id,
          name: confirmed.file.originalName || file.name,
          mimeType: confirmed.file.mimeType || file.type || 'application/octet-stream',
          sizeBytes: file.size,
          resourceType: sign.resourceType,
        },
      ]);
      toast.success(`${file.name} attached`);
    } catch (err) {
      if (err?.cancelled) {
        setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
        return;
      }
      const msg = getApiErrorMessage(err, err?.message || 'Attachment upload failed');
      setUploadTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, status: 'failed', error: msg } : t
        )
      );
      toast.error(msg);
    }
  };

  const handleCancelUpload = (taskId) => {
    const xhr = xhrMapRef.current.get(taskId);
    if (xhr) {
      xhr.abort();
    } else {
      setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
    }
  };

  const scrollToLatest = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) scrollToLatest();
  }, [messages.length]);

  const markedIdsRef = useRef(new Set());
  useEffect(() => {
    const myId = self?.participantIdentity;
    if (!myId || !meetingCode) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const unreadIds = messages
      .filter(
        (m) =>
          m._id &&
          m.senderIdentity !== myId &&
          !markedIdsRef.current.has(String(m._id)) &&
          !(m.readBy || []).some((r) => r.participantIdentity === myId)
      )
      .map((m) => String(m._id));

    dispatch(clearUnreadChat());
    if (unreadIds.length === 0) return;

    unreadIds.forEach((id) => markedIdsRef.current.add(id));
    emitWithAck('chat:mark_read', { meetingCode, messageIds: unreadIds }).catch(() => {
      chatApi.markRead(meetingCode, { messageIds: unreadIds }).catch(() => {});
    });
  }, [messages, meetingCode, self?.participantIdentity, dispatch]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBtn(distance > 140);
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 5);
    e.target.value = '';
    if (files.length === 0) return;

    await Promise.all(files.map((file) => uploadSingleFile(file)));
  };

  const deliverMessage = async (msgPayload) => {
    try {
      const res = await emitWithAck('chat:send', { meetingCode, ...msgPayload });
      if (res?.data?.message) {
        dispatch(upsertServerMessage(res.data.message));
      }
      return true;
    } catch (sockErr) {
      try {
        const res = await chatApi.send(meetingCode, msgPayload);
        if (res?.message) dispatch(upsertServerMessage(res.message));
        return true;
      } catch (restErr) {
        dispatch(markMessageFailed(msgPayload.clientMessageId));
        const errObj = restErr?.response?.data?.error;
        const msg = errObj?.message || sockErr?.message || getApiErrorMessage(restErr, 'Message failed to send');
        toast.error(msg);
        if ((restErr?.response?.status === 429 || errObj?.code === 'RATE_LIMITED') && msgPayload.content) {
          setText((prev) => prev || msgPayload.content);
        }
        return false;
      }
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed && pendingAttachments.length === 0) return;

    if (scope === 'private' && !recipientIdentity) {
      toast.error('Choose a recipient for a private message');
      return;
    }

    const clientMessageId =
      typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const target = participants.find((p) => p.participantIdentity === recipientIdentity);
    const optimistic = {
      clientMessageId,
      senderIdentity: self?.participantIdentity,
      senderName: self?.displayName || 'You',
      scope,
      recipientIdentity: scope === 'private' ? recipientIdentity : '',
      recipientName: scope === 'private' ? target?.displayName || '' : '',
      content: trimmed,
      attachments: pendingAttachments,
      createdAt: new Date().toISOString(),
      deliveryStatus: 'sending',
    };

    dispatch(addOptimisticMessage(optimistic));
    setText('');
    setPendingAttachments([]);

    await deliverMessage({
      clientMessageId,
      content: trimmed,
      scope,
      recipientIdentity: scope === 'private' ? recipientIdentity : '',
      attachments: optimistic.attachments,
    });
  };

  const isObserver = Boolean(self?.isObserver || self?.role === 'observer');
  const chatDisabled = isObserver || (!meeting?.chatPolicy?.enabled && !isModerator);
  const announcementsOnly = meeting?.chatPolicy?.announcementsOnly && !isModerator;
  const otherParticipants = participants.filter(
    (p) => p.participantIdentity !== self?.participantIdentity
  );

  return (
    <div className="relative flex h-full flex-col">
      {/* Permission Banner */}
      {(chatDisabled || announcementsOnly) && (
        <div className="mb-2 rounded-xl bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {isObserver
            ? 'Support Observer mode is read-only — sending messages and attachments is disabled.'
            : chatDisabled
              ? 'Chat is currently disabled by the host.'
              : 'Host enabled announcement-only mode.'}
        </div>
      )}

      {/* Messages Feed */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto space-y-3 pr-1 pb-2"
      >
        {messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Messages sent here are visible to everyone in the call unless sent privately.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.senderIdentity === self?.participantIdentity;
            const isAnnouncement = m.scope === 'announcement';
            const isPrivate = m.scope === 'private';

            return (
              <div
                key={m.clientMessageId || m._id}
                className={`rounded-xl p-2.5 text-sm ${
                  isAnnouncement
                    ? 'border border-[var(--accent-primary)]/40 bg-[var(--accent-soft)]'
                    : isPrivate
                      ? 'border border-purple-500/30 bg-purple-500/10'
                      : isMine
                        ? 'bg-[var(--bg-surface-subtle)]'
                        : 'bg-[var(--bg-canvas)] border border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold truncate">
                    {!isMine && !isAnnouncement && (
                      <UserAvatar
                        name={m.senderName || 'Participant'}
                        size="xs"
                        className="h-5 w-5 text-[9px]"
                      />
                    )}
                    <span>{isMine ? 'You' : m.senderName}</span>
                    {isAnnouncement && (
                      <Badge variant="accent">
                        <Megaphone className="h-2.5 w-2.5" />
                        Announcement
                      </Badge>
                    )}
                    {isPrivate && (
                      <Badge variant="default">
                        Private {isMine ? `to ${m.recipientName}` : 'to you'}
                      </Badge>
                    )}
                  </div>
                  <span className="text-[var(--text-muted)] shrink-0">
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                {m.content && (
                  <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                    {m.content}
                  </p>
                )}

                {m.attachments?.map((att, idx) => (
                  <AttachmentPreview
                    key={`${att.fileId}-${idx}`}
                    attachment={att}
                    meetingCode={meetingCode}
                  />
                ))}

                {m.deliveryStatus === 'sending' ? (
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3" />
                    <span>Sending...</span>
                  </div>
                ) : m.deliveryStatus === 'failed' ? (
                  <button
                    type="button"
                    onClick={() =>
                      deliverMessage({
                        clientMessageId: m.clientMessageId,
                        content: m.content,
                        scope: m.scope,
                        recipientIdentity: m.recipientIdentity,
                        attachments: m.attachments,
                      })
                    }
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--danger)] hover:underline cursor-pointer"
                  >
                    <RotateCw className="h-3 w-3" />
                    Failed · Retry
                  </button>
                ) : isMine ? (
                  (() => {
                    const readers = (m.readBy || []).filter(
                      (r) => r.participantIdentity && r.participantIdentity !== self?.participantIdentity
                    );
                    const delivered = (m.deliveredTo || []).filter(
                      (d) => d.participantIdentity && d.participantIdentity !== self?.participantIdentity
                    );
                    const readTitle =
                      readers.length > 0
                        ? `Read by ${readers.map((r) => r.displayName || r.participantIdentity).join(', ')}`
                        : delivered.length > 0
                          ? `Delivered to ${delivered.length}`
                          : 'Sent';
                    const readSummary =
                      readers.length === 1
                        ? `Read by ${readers[0].displayName || 'recipient'}`
                        : readers.length > 1
                          ? `Read by ${readers.length}`
                          : delivered.length > 0
                            ? 'Delivered'
                            : 'Sent';

                    return (
                      <div
                        title={readTitle}
                        className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[var(--text-muted)]"
                      >
                        <span>{readSummary}</span>
                        {readers.length > 0 ? (
                          <CheckCheck className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                        ) : delivered.length > 0 ? (
                          <CheckCheck className="h-3.5 w-3.5" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                      </div>
                    );
                  })()
                ) : null}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {showScrollBtn && (
        <button
          type="button"
          onClick={scrollToLatest}
          className="absolute bottom-28 right-4 flex items-center gap-1 rounded-full bg-[var(--accent-primary)] px-3 py-1 text-xs font-medium text-white shadow-md cursor-pointer"
        >
          <ArrowDown className="h-3 w-3" />
          Latest
        </button>
      )}

      {/* Composer */}
      {!chatDisabled && !announcementsOnly && (
        <form onSubmit={handleSend} className="mt-2 space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
          {/* Scope Selector */}
          {(meeting?.chatPolicy?.allowPrivate || isModerator) && (
            <div className="flex items-center gap-2">
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="h-7 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px]"
              >
                <option value="public">Everyone</option>
                {(meeting?.chatPolicy?.allowPrivate || isModerator) && (
                  <option value="private">Private DM</option>
                )}
                {isModerator && <option value="announcement">Announcement</option>}
              </select>

              {scope === 'private' && (
                <select
                  value={recipientIdentity}
                  onChange={(e) => setRecipientIdentity(e.target.value)}
                  className="h-7 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px]"
                >
                  <option value="">Select recipient...</option>
                  {otherParticipants.map((p) => (
                    <option key={p.participantIdentity} value={p.participantIdentity}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {uploadTasks.length > 0 && (
            <div className="space-y-1.5">
              {uploadTasks.map((task) => (
                <div
                  key={task.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {task.name}{' '}
                      <span className="text-[var(--text-muted)] font-normal">
                        ({formatFileSize(task.size)})
                      </span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {task.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => uploadSingleFile(task.file, task.id)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)] cursor-pointer"
                        >
                          <RotateCw className="h-3 w-3" />
                          Retry
                        </button>
                      ) : (
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {task.progress}%
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCancelUpload(task.id)}
                        title={task.status === 'failed' ? 'Dismiss' : 'Cancel upload'}
                        className="rounded p-0.5 hover:bg-[var(--bg-surface)] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {task.status === 'uploading' ? (
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                      <div
                        className="h-full bg-[var(--accent-primary)] transition-all duration-150"
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>
                  ) : (
                    <p className="mt-1 text-[10px] text-[var(--danger)]">{task.error}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pendingAttachments.map((att, idx) => (
                <span
                  key={att.fileId}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface-subtle)] px-2.5 py-1 text-[11px]"
                >
                  <span className="max-w-[120px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
            />
            {(meeting?.chatPolicy?.allowAttachments || isModerator) && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                loading={uploading}
                onClick={() => fileInputRef.current?.click()}
                title="Attach file"
              >
                <Paperclip className="h-4 w-4" />
              </Button>
            )}

            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" title="Insert emoji">
                  <Smile className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-56 p-2" align="start">
                <div className="grid grid-cols-5 gap-1">
                  {QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setText((prev) => prev + emoji)}
                      className="rounded-lg p-1.5 text-lg hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Send a message..."
              className="h-9 flex-1 text-xs"
            />
            <Button type="submit" size="icon-sm" disabled={!text.trim() && !pendingAttachments.length}>
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
