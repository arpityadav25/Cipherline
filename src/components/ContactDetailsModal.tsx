import { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Loader2,
  Pin,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserRound,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  ContactVerificationRecord,
  LocalIdentityBundle,
  PublicPreKeyBundle,
} from '../shared/types';
import {
  loadContactVerification,
  saveContactVerification,
} from '../storage/encryptedDb';
import { Avatar } from './Avatar';

interface ContactDetailsModalProps {
  open: boolean;
  onClose: () => void;
  localIdentity: LocalIdentityBundle;
  peer: PublicPreKeyBundle;
  online: boolean;
  isFriend?: boolean;
  onOpenSafetyNumber: () => void;
  onContactUpdated: (record: ContactVerificationRecord) => void;
  onRemoveContact?: (peer: PublicPreKeyBundle) => Promise<void>;
}

export function ContactDetailsModal({
  open,
  onClose,
  localIdentity,
  peer,
  online,
  isFriend = true,
  onOpenSafetyNumber,
  onContactUpdated,
  onRemoveContact,
}: ContactDetailsModalProps) {
  const [record, setRecord] = useState<ContactVerificationRecord | null>(null);
  const [nickname, setNickname] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setConfirmRemove(false);
    setRemoveError(null);
    void loadContactVerification(localIdentity.uid, peer.uid).then((existing) => {
      if (!active) return;
      const base: ContactVerificationRecord = existing ?? {
        peerUid: peer.uid,
        safetyNumber: '',
        verified: false,
        peerIkSignPub: peer.ikSignPub,
      };
      setRecord(base);
      setNickname(base.nickname ?? '');
      setSavedNotice(false);
    });
    return () => {
      active = false;
    };
  }, [open, localIdentity.uid, peer]);

  const persistUpdate = async (patch: Partial<ContactVerificationRecord>) => {
    const next: ContactVerificationRecord = {
      peerUid: peer.uid,
      safetyNumber: record?.safetyNumber ?? '',
      verified:
        Boolean(record?.verified && record.peerIkSignPub === peer.ikSignPub),
      verifiedAtMs: record?.verifiedAtMs,
      peerIkSignPub: peer.ikSignPub,
      nickname: record?.nickname,
      pinned: record?.pinned ?? false,
      blocked: record?.blocked ?? false,
      ...patch,
    };
    await saveContactVerification(localIdentity.uid, next);
    setRecord(next);
    onContactUpdated(next);
  };

  const handleSaveNickname = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistUpdate({ nickname: nickname.trim() || undefined });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleConfirmRemoveContact = async () => {
    if (!onRemoveContact || removing) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await onRemoveContact(peer);
      onClose();
    } catch (err) {
      setRemoveError(
        err instanceof Error ? err.message : 'Unable to remove contact.'
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => {
            if (!removing) onClose();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 cl-scrim backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="cl-card w-full max-w-md rounded-b-none sm:rounded-[var(--cl-radius-lg)] max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto p-4 sm:p-6 pb-safe sm:pb-6 space-y-4 sm:space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={record?.nickname || peer.displayName}
                  photoUrl={peer.photoUrl}
                  size="lg"
                  online={online}
                />
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-[var(--cl-text)] truncate">
                    {record?.nickname || peer.displayName}
                  </h2>
                  <p className="text-xs text-[var(--cl-text-muted)] font-mono-tabular truncate">
                    @{peer.handle} · {online ? 'Online' : 'Offline'}
                  </p>
                  {peer.uniqueKey && (
                    <p className="text-[11px] text-[var(--cl-text-muted)] font-mono-tabular truncate">
                      Key: {peer.uniqueKey}
                    </p>
                  )}
                  {record?.nickname && (
                    <p className="text-[11px] text-[var(--cl-text-muted)] truncate">
                      Profile name: {peer.displayName}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={removing}
                aria-label="Close contact details"
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Private Nickname Form */}
            <form onSubmit={handleSaveNickname} className="space-y-2">
              <label className="block text-xs font-medium text-[var(--cl-text)]">
                Private Contact Nickname
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 flex items-center">
                  <UserRound className="w-4 h-4 text-[var(--cl-text-muted)] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder={peer.displayName}
                    maxLength={60}
                    className="cl-input w-full pl-9 pr-3 py-2 text-base sm:text-sm min-h-[44px] sm:min-h-[42px]"
                  />
                </div>
                <button
                  type="submit"
                  className="cl-btn-primary px-3.5 py-2 text-xs font-medium min-h-[44px] sm:min-h-[42px] inline-flex items-center gap-1.5 shrink-0"
                >
                  {savedNotice ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Saved
                    </>
                  ) : (
                    'Save'
                  )}
                </button>
              </div>
              <p className="text-[11px] text-[var(--cl-text-muted)]">
                Stored only in your encrypted browser vault.
              </p>
            </form>

            {/* Quick Contact Actions */}
            <div className="space-y-2 pt-2 border-t border-[var(--cl-border)]">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSafetyNumber();
                }}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] hover:bg-[var(--cl-accent-soft)] transition-colors text-left min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2.5 text-xs font-medium text-[var(--cl-text)]">
                  {record?.verified ? (
                    <ShieldCheck className="w-4 h-4 text-[var(--cl-success)]" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-[var(--cl-warning)]" />
                  )}
                  Safety Number Verification
                </span>
                <span className="text-xs text-[var(--cl-text-muted)]">
                  {record?.verified ? 'Verified' : 'Verify'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void persistUpdate({ pinned: !record?.pinned })}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] hover:bg-[var(--cl-accent-soft)] transition-colors text-left min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2.5 text-xs font-medium text-[var(--cl-text)]">
                  <Pin className="w-4 h-4 text-[var(--cl-accent-link)]" />
                  {record?.pinned ? 'Unpin Conversation' : 'Pin to Top'}
                </span>
                <span className="text-xs text-[var(--cl-text-muted)]">
                  {record?.pinned ? 'Pinned' : 'Off'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void persistUpdate({ blocked: !record?.blocked })}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] hover:bg-[var(--cl-accent-soft)] transition-colors text-left min-h-[44px]"
              >
                <span
                  className={`inline-flex items-center gap-2.5 text-xs font-medium ${
                    record?.blocked ? 'text-[var(--cl-text)]' : 'text-[var(--cl-danger)]'
                  }`}
                >
                  <Ban className="w-4 h-4" />
                  {record?.blocked ? 'Unblock Contact' : 'Block Contact'}
                </span>
                <span className="text-xs text-[var(--cl-text-muted)]">
                  {record?.blocked ? 'Blocked' : 'Active'}
                </span>
              </button>

              {isFriend && onRemoveContact && !confirmRemove && (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] hover:bg-[var(--cl-danger)]/10 transition-colors text-left min-h-[44px]"
                >
                  <span className="inline-flex items-center gap-2.5 text-xs font-medium text-[var(--cl-danger)]">
                    <UserMinus className="w-4 h-4" />
                    Remove Contact
                  </span>
                  <span className="text-xs text-[var(--cl-text-muted)]">
                    Unfriend
                  </span>
                </button>
              )}

              {isFriend && onRemoveContact && confirmRemove && (
                <div className="p-3.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface)] border border-[var(--cl-danger)]/50 space-y-2.5">
                  <div className="text-xs font-semibold text-[var(--cl-text)]">
                    Remove {record?.nickname || peer.displayName} from contacts?
                  </div>
                  <p className="text-[11px] text-[var(--cl-text-muted)] leading-relaxed">
                    Removes the friend connection between both accounts. Neither
                    account is deleted, and you can reconnect later using a
                    9-digit key.
                  </p>
                  {removeError && (
                    <div className="text-xs text-[var(--cl-danger)]">
                      {removeError}
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      disabled={removing}
                      className="cl-btn-secondary px-3 py-1.5 text-xs font-medium min-h-[36px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConfirmRemoveContact()}
                      disabled={removing}
                      className="cl-btn-danger px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 min-h-[36px]"
                    >
                      {removing && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      {removing ? 'Removing...' : 'Confirm Remove'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
