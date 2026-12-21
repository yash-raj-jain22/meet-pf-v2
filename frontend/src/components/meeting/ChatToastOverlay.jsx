import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Lock, MessageSquare, X } from 'lucide-react';
import { UserAvatar } from '@/components/ui/UserAvatar';

export function ChatToastOverlay({
  toasts = [],
  previewMode = 'full',
  onOpenChat,
  onDismiss,
}) {
  if (!toasts.length || previewMode === 'hidden') return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-24 right-4 z-40 flex flex-col gap-2 w-[310px] max-w-[calc(100vw-32px)]"
    >
      <AnimatePresence>
        {toasts.map((t) => {
          const timeLabel = new Date(t.createdAt || Date.now()).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.16 }}
              onClick={() => onOpenChat?.(t)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onOpenChat?.(t);
              }}
              className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-3 shadow-[var(--shadow-lg)] backdrop-blur-md hover:border-[var(--accent-primary)] transition-colors cursor-pointer"
            >
              <UserAvatar
                name={t.senderName}
                avatarUrl={t.senderAvatarUrl}
                avatarColor={t.senderAvatarColor}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {t.senderName}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">{timeLabel}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-xs text-[var(--text-secondary)] truncate">
                  {t.isPrivate ? (
                    <Lock className="h-3 w-3 shrink-0 text-[var(--accent-primary)]" />
                  ) : (
                    <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="truncate">
                    {previewMode === 'sender_only'
                      ? t.isPrivate
                        ? 'Sent you a direct message'
                        : 'Sent a new message'
                      : t.previewText || 'Sent an attachment'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss message notification"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss?.(t.id);
                }}
                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
