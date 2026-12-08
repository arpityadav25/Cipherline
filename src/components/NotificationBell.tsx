import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Loader2,
  MessageSquarePlus,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  dismissNotification,
  markAllNotificationsRead,
  markNotificationRead,
  respondToFriendRequest,
} from '../services/firestoreService';
import type { AppNotificationDoc } from '../shared/types';
import { Avatar } from './Avatar';

function extractReadableError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  const msg = err.message.trim();
  if (msg.startsWith('{') && msg.endsWith('}')) {
    try {
      const parsed = JSON.parse(msg) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
        return parsed.error;
      }
    } catch {
      // fall through to raw message
    }
  }
  return msg;
}

interface NotificationBellProps {
  currentUid: string;
  notifications: AppNotificationDoc[];
  loading: boolean;
  error: string | null;
  onStartChatWithUid: (peerUid: string) => Promise<void> | void;
}

function formatNotifTime(ts: unknown): string {
  if (
    ts &&
    typeof ts === 'object' &&
    'seconds' in ts &&
    typeof (ts as { seconds?: unknown }).seconds === 'number'
  ) {
    const ms = (ts as { seconds: number }).seconds * 1000;
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  }
  return 'Just now';
}

export function NotificationBell({
  currentUid,
  notifications,
  loading,
  error,
  onStartChatWithUid,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [startingChatId, setStartingChatId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (ev: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    setActionError(null);
    setOpen((prev) => !prev);
  };

  const handleDecision = async (
    notif: AppNotificationDoc,
    decision: 'accepted' | 'rejected'
  ) => {
    if (busyId || markingAll) return;
    setBusyId(notif.id);
    setActionError(null);
    try {
      await respondToFriendRequest({
        currentUid,
        requestId: notif.requestId,
        decision,
      });
    } catch (err) {
      const readable = extractReadableError(
        err,
        'Unable to update friend request.'
      );
      if (/not found/i.test(readable)) {
        await dismissNotification(currentUid, notif.id).catch(() => undefined);
        setActionError('This friend request is no longer active.');
      } else if (/already (accepted|rejected)/i.test(readable)) {
        if (!notif.read) {
          await markNotificationRead(currentUid, notif.id).catch(
            () => undefined
          );
        }
        setActionError(readable);
      } else {
        setActionError(readable);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || busyId) return;
    setMarkingAll(true);
    setActionError(null);
    try {
      await markAllNotificationsRead(currentUid, notifications);
    } catch (err) {
      setActionError(
        extractReadableError(err, 'Unable to mark notifications read.')
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleDismiss = async (notif: AppNotificationDoc) => {
    if (busyId || markingAll) return;
    setBusyId(notif.id);
    setActionError(null);
    try {
      await dismissNotification(currentUid, notif.id);
    } catch (err) {
      setActionError(
        extractReadableError(err, 'Unable to dismiss notification.')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenChat = async (notif: AppNotificationDoc) => {
    if (startingChatId) return;
    setStartingChatId(notif.id);
    setActionError(null);
    try {
      if (!notif.read) {
        void markNotificationRead(currentUid, notif.id).catch(() => undefined);
      }
      await onStartChatWithUid(notif.actorUid);
      setOpen(false);
    } catch (err) {
      setActionError(
        extractReadableError(err, 'Unable to start conversation right now.')
      );
    } finally {
      setStartingChatId(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        title="Notifications"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        aria-expanded={open}
        className="relative min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-icon)] hover:bg-[var(--cl-surface-alt)]"
      >
        <span className="relative inline-flex items-center justify-center">
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-2 -right-2 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--cl-accent)] text-[var(--cl-accent-text)] text-[10px] font-semibold font-mono-tabular flex items-center justify-center leading-none ring-2 ring-[var(--cl-surface)]">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="fixed left-2.5 right-2.5 top-[calc(4.125rem+env(safe-area-inset-top))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[340px] md:right-[-92px] md:w-[314px] lg:w-[334px] cl-card z-50 overflow-hidden shadow-[var(--cl-shadow-float)]"
          >
            <div className="px-4 py-3 border-b border-[var(--cl-border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="font-display text-xs font-semibold text-[var(--cl-text)]">
                  Notifications
                </h3>
                {unreadCount > 0 && (
                  <span className="text-[11px] text-[var(--cl-text-muted)] font-mono-tabular whitespace-nowrap">
                    ({unreadCount} unread)
                  </span>
                )}
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markingAll || Boolean(busyId)}
                  onClick={() => void handleMarkAllRead()}
                  className="text-[11px] font-medium text-[var(--cl-accent-link)] hover:underline inline-flex items-center gap-1 min-h-[32px] px-1.5 -mr-1.5 rounded-[var(--cl-radius-sm)] disabled:opacity-50 shrink-0"
                >
                  {markingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3.5 h-3.5" />
                  )}
                  Mark all read
                </button>
              )}
            </div>

            {(error || actionError) && (
              <div className="px-4 py-2.5 bg-[var(--cl-danger)]/10 border-b border-[var(--cl-danger)]/30 flex items-center justify-between gap-2 text-xs text-[var(--cl-danger)]">
                <span className="min-w-0 break-words">
                  {actionError || error}
                </span>
                {actionError && (
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    aria-label="Dismiss error"
                    className="shrink-0 underline text-[11px]"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}

            <div className="max-h-[70dvh] sm:max-h-[360px] overflow-y-auto divide-y divide-[var(--cl-border)]">
              {loading && notifications.length === 0 ? (
                <div className="px-4 py-8 flex items-center justify-center gap-2 text-xs text-[var(--cl-text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading notifications...
                </div>
              ) : notifications.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-1.5">
                  <p className="text-xs font-medium text-[var(--cl-text)]">
                    All caught up
                  </p>
                  <p className="text-[11px] text-[var(--cl-text-muted)] leading-relaxed">
                    Incoming friend requests and approvals will show up here in
                    real time.
                  </p>
                </div>
              ) : (
                notifications.map((notif) => {
                  const isBusy = busyId === notif.id;
                  const isStartingChat = startingChatId === notif.id;
                  return (
                    <div
                      key={notif.id}
                      onClick={() => {
                        if (
                          !notif.read &&
                          (notif.type === 'friend_accepted' ||
                            notif.status !== 'pending')
                        ) {
                          void markNotificationRead(currentUid, notif.id).catch(
                            () => undefined
                          );
                        }
                      }}
                      className={`p-3.5 space-y-2.5 transition-colors ${
                        !notif.read ? 'bg-[var(--cl-accent-soft)]/50' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <Avatar
                          name={notif.actorName}
                          photoUrl={notif.actorPhotoUrl || undefined}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {!notif.read && (
                                  <span
                                    aria-label="Unread"
                                    className="w-1.5 h-1.5 rounded-full bg-[var(--cl-accent)] shrink-0"
                                  />
                                )}
                                <span className="text-xs font-semibold text-[var(--cl-text)] truncate">
                                  {notif.actorName}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--cl-text-muted)] font-mono-tabular">
                                Key: {notif.actorUniqueKey || '—'} ·{' '}
                                {formatNotifTime(notif.createdAt)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDismiss(notif);
                              }}
                              disabled={isBusy || markingAll}
                              aria-label="Dismiss notification"
                              className="min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] -mt-1 -mr-1 flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] shrink-0 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <X className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          <p className="text-xs text-[var(--cl-text-muted)] mt-1">
                            {notif.type === 'friend_request'
                              ? 'Sent you a friend request.'
                              : 'Accepted your friend request.'}
                          </p>
                        </div>
                      </div>

                      {notif.type === 'friend_request' &&
                        notif.status === 'pending' && (
                          <div className="flex items-center gap-2 pl-10">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDecision(notif, 'accepted');
                              }}
                              disabled={Boolean(busyId) || markingAll}
                              className="cl-btn-primary flex-1 py-2 sm:py-1.5 px-3 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] disabled:opacity-60"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDecision(notif, 'rejected');
                              }}
                              disabled={Boolean(busyId) || markingAll}
                              className="cl-btn-secondary flex-1 py-2 sm:py-1.5 px-3 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] disabled:opacity-60"
                            >
                              Reject
                            </button>
                          </div>
                        )}

                      {notif.type === 'friend_request' &&
                        notif.status !== 'pending' && (
                          <div className="flex items-center justify-between gap-2 pl-10">
                            <span className="text-[11px] font-medium text-[var(--cl-text-muted)]">
                              {notif.status === 'accepted'
                                ? 'Friend request accepted'
                                : 'Friend request declined'}
                            </span>
                            {notif.status === 'accepted' && (
                              <button
                                type="button"
                                disabled={Boolean(startingChatId)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleOpenChat(notif);
                                }}
                                className="text-xs font-medium text-[var(--cl-accent-link)] hover:underline inline-flex items-center gap-1 min-h-[32px] disabled:opacity-60"
                              >
                                {isStartingChat ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <MessageSquarePlus className="w-3.5 h-3.5" />
                                )}
                                Start Chat
                              </button>
                            )}
                          </div>
                        )}

                      {notif.type === 'friend_accepted' && (
                        <div className="flex items-center justify-end pl-10">
                          <button
                            type="button"
                            disabled={Boolean(startingChatId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenChat(notif);
                            }}
                            className="cl-btn-primary py-1.5 px-3 text-xs font-medium inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-[34px] disabled:opacity-60"
                          >
                            {isStartingChat ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <MessageSquarePlus className="w-3.5 h-3.5" />
                            )}
                            Start Chat
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
