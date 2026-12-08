import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  SmilePlus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { isImageAttachment } from '../crypto/attachments';
import { downloadAndDecryptAttachment } from '../services/messagingEngine';
import type { StoredMessage } from '../shared/types';
import { useAppStore } from '../store/useAppStore';

const QUICK_REACTIONS = ['👍', '❤️', '🔒', '🔥', '😂'];

interface MessageBubbleProps {
  message: StoredMessage;
  isOwn: boolean;
  user: User;
  onReact: (messageId: string, emoji: string) => void;
  onPreviewImage: (src: string, fileName: string) => void;
}

export function MessageBubble({
  message,
  isOwn,
  user,
  onReact,
  onPreviewImage,
}: MessageBubbleProps) {
  const visualStyle = useAppStore((s) => s.theme.style);
  const [showPicker, setShowPicker] = useState(false);
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(
    message.expiresAtMs > 0
      ? Math.max(0, Math.ceil((message.expiresAtMs - Date.now()) / 1000))
      : null
  );

  const attachment = message.attachment;
  const attachmentIsImage = attachment ? isImageAttachment(attachment) : false;

  // Disappearing countdown timer
  useEffect(() => {
    if (message.expiresAtMs <= 0) {
      setSecondsLeft(null);
      return;
    }
    const update = () => {
      setSecondsLeft(
        Math.max(0, Math.ceil((message.expiresAtMs - Date.now()) / 1000))
      );
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [message.expiresAtMs]);

  // Auto-decrypt image attachments for inline preview (cached in messagingEngine, never revoked prematurely)
  useEffect(() => {
    if (!attachment || !attachmentIsImage) return;
    let active = true;
    setLoadingFile(true);
    setAttachmentError(null);

    downloadAndDecryptAttachment({
      user,
      pointer: attachment,
      conversationId: message.conversationId,
      forceRetry: retryNonce > 0,
    })
      .then((url) => {
        if (!active) return;
        setAttachmentUrl(url);
      })
      .catch((err) => {
        if (!active) return;
        setAttachmentUrl(null);
        setAttachmentError(
          err instanceof Error ? err.message : 'Failed to decrypt image.'
        );
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });

    return () => {
      active = false;
    };
  }, [
    attachment?.attachmentId,
    attachment?.sha256B64,
    attachmentIsImage,
    message.conversationId,
    user,
    retryNonce,
  ]);

  const handleDownloadFile = async (forceRetry = false) => {
    if (!attachment) return;
    if (attachmentUrl && !forceRetry) {
      const a = document.createElement('a');
      a.href = attachmentUrl;
      a.download = attachment.fileName;
      a.click();
      return;
    }
    setLoadingFile(true);
    setAttachmentError(null);
    try {
      const url = await downloadAndDecryptAttachment({
        user,
        pointer: attachment,
        conversationId: message.conversationId,
        forceRetry,
      });
      setAttachmentUrl(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.fileName;
      a.click();
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : 'Failed to download encrypted file.'
      );
    } finally {
      setLoadingFile(false);
    }
  };

  const formattedTime = new Date(message.createdAtMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const reactionEntries = Object.entries(message.reactions || {});
  const groupedReactions = reactionEntries.reduce<Record<string, number>>(
    (acc, [, emoji]) => {
      acc[emoji] = (acc[emoji] ?? 0) + 1;
      return acc;
    },
    {}
  );

  const springTransition =
    visualStyle === 'comic'
      ? { type: 'spring' as const, stiffness: 420, damping: 24 }
      : { duration: 0.2, ease: [0.16, 1, 0.3, 1] as const };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10, scale: visualStyle === 'comic' ? 0.96 : 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={springTransition}
      className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`relative max-w-[86%] sm:max-w-[70%] flex items-end gap-1 sm:gap-1.5 ${
          isOwn ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        <div
          className={`px-3.5 sm:px-4 py-2 sm:py-2.5 text-sm leading-relaxed break-words ${
            isOwn ? 'cl-bubble-out' : 'cl-bubble-in'
          }`}
        >
          {visualStyle === 'hacker' && (
            <div className="text-[11px] opacity-75 font-mono-tabular mb-1">
              {isOwn ? '[tx::e2ee]' : '[rx::verified]'} {formattedTime}
            </div>
          )}

          {attachment && (
            <div className="mb-2">
              {attachmentIsImage ? (
                loadingFile ? (
                  <div className="w-48 max-w-full h-36 sm:w-56 sm:h-40 rounded-[var(--cl-radius-md)] cl-media-box flex items-center justify-center gap-2 text-xs">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Decrypting image...
                  </div>
                ) : attachmentUrl && !attachmentError ? (
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewImage(attachmentUrl, attachment.fileName)
                    }
                    className="block rounded-[var(--cl-radius-md)] overflow-hidden cl-media-box focus-visible:outline-2"
                  >
                    <img
                      src={attachmentUrl}
                      alt={attachment.fileName}
                      onError={() =>
                        setAttachmentError(
                          'Unsupported or corrupted image format.'
                        )
                      }
                      className="max-h-60 sm:max-h-72 max-w-full w-auto object-contain"
                    />
                  </button>
                ) : (
                  <div className="w-60 max-w-full p-3 rounded-[var(--cl-radius-md)] cl-media-box space-y-2 text-xs">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-medium truncate">
                          {attachment.fileName}
                        </div>
                        <div className="opacity-80 mt-0.5 leading-snug">
                          {attachmentError || 'Unable to load encrypted image.'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRetryNonce((n) => n + 1)}
                        className="px-2.5 py-1.5 rounded-[var(--cl-radius-sm)] cl-media-btn inline-flex items-center gap-1.5 font-medium"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry
                      </button>
                      {attachmentUrl && (
                        <button
                          type="button"
                          onClick={() => void handleDownloadFile(false)}
                          className="px-2.5 py-1.5 rounded-[var(--cl-radius-sm)] cl-media-btn inline-flex items-center gap-1.5 font-medium"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Save File
                        </button>
                      )}
                    </div>
                  </div>
                )
              ) : (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDownloadFile(Boolean(attachmentError))}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-[var(--cl-radius-sm)] cl-media-btn text-left w-full min-h-[44px]"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">
                        {attachment.fileName}
                      </div>
                      <div className="text-[11px] opacity-75 tabular-nums">
                        {(attachment.size / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    {loadingFile ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : attachmentError ? (
                      <RotateCcw className="w-4 h-4 shrink-0" />
                    ) : (
                      <Download className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                  {attachmentError && (
                    <div className="text-[11px] opacity-85 flex items-center gap-1.5 px-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{attachmentError}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {message.text && (
            <p className="whitespace-pre-wrap">{message.text}</p>
          )}

          {/* Metadata row inside bubble */}
          <div className="mt-1 flex items-center justify-end gap-2 text-[11px] opacity-75 tabular-nums">
            {secondsLeft !== null && (
              <span className="inline-flex items-center gap-1 font-mono-tabular">
                <Clock className="w-3 h-3" />
                {secondsLeft}s
              </span>
            )}
            {visualStyle !== 'hacker' && <span>{formattedTime}</span>}
            {isOwn && (
              <motion.span
                key={message.status}
                initial={{ scale: 0.8, opacity: 0.5 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.15 }}
                title={message.status}
                className="inline-flex items-center"
              >
                {message.status === 'read' ? (
                  <CheckCheck className="w-3.5 h-3.5" />
                ) : message.status === 'delivered' ? (
                  <CheckCheck className="w-3.5 h-3.5 opacity-75" />
                ) : message.status === 'sending' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
              </motion.span>
            )}
          </div>
        </div>

        {/* Reaction trigger */}
        <div className="relative opacity-65 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
          <button
            type="button"
            onClick={() => setShowPicker((v) => !v)}
            aria-label="Add reaction"
            className="min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)]"
          >
            <SmilePlus className="w-4 h-4" />
          </button>
          <AnimatePresence>
            {showPicker && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 4 }}
                transition={{ duration: 0.14 }}
                className={`absolute bottom-11 sm:bottom-9 z-30 flex items-center gap-1 p-1.5 cl-card ${
                  isOwn ? 'right-0' : 'left-0'
                }`}
              >
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onReact(message.id, emoji);
                      setShowPicker(false);
                    }}
                    className="w-9 h-9 sm:w-8 sm:h-8 rounded-[var(--cl-radius-sm)] hover:bg-[var(--cl-surface-alt)] flex items-center justify-center text-base"
                  >
                    {emoji}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Reactions bar */}
      {Object.keys(groupedReactions).length > 0 && (
        <div className="flex items-center gap-1.5 mt-1 px-1">
          {Object.entries(groupedReactions).map(([emoji, count]) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact(message.id, emoji)}
              className="px-2 py-0.5 text-xs rounded-[var(--cl-radius-sm)] bg-[var(--cl-surface)] border border-[var(--cl-border)] text-[var(--cl-text)] tabular-nums hover:border-[var(--cl-accent)]"
            >
              {emoji} {count > 1 ? count : ''}
            </button>
          ))}
        </div>
      )}
    </motion.div>
  );
}
