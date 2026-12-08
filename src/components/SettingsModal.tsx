import { useEffect, useRef, useState } from 'react';
import { reauthenticateWithPopup, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Palette,
  RefreshCw,
  Shield,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { googleAuthProvider } from '../lib/firebase';
import {
  deleteAccountFromBackend,
  ensureUserUniqueKey,
  regenerateUserUniqueKey,
} from '../services/firestoreService';
import { wsClient } from '../services/wsClient';
import { saveLocalIdentity, wipeEntireUserVault } from '../storage/encryptedDb';
import { useAppStore } from '../store/useAppStore';
import { AppearancePanel } from './AppearancePanel';
import { Avatar } from './Avatar';

export type SettingsTab = 'profile' | 'appearance' | 'security';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  user: User;
  onOpenBackup: () => void;
  onSignOut: () => void;
}

export function SettingsModal({
  open,
  initialTab = 'profile',
  onClose,
  user,
  onOpenBackup,
  onSignOut,
}: SettingsModalProps) {
  const { identity, setIdentity, setDirectory, setActiveConversationId } =
    useAppStore();
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Private Unique Key states
  const [copiedKey, setCopiedKey] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [keyNotice, setKeyNotice] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const regenLockRef = useRef(false);

  // Delete Account states
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setConfirmRegenerate(false);
      setConfirmDeleteAccount(false);
      setDeleteConfirmText('');
      setDeleteAccountError(null);
      setKeyError(null);
      setKeyNotice(null);
    }
  }, [open, initialTab]);

  // Self-heal unique key if local vault was created prior to key provisioning
  useEffect(() => {
    if (!open || !identity || identity.uniqueKey) return;
    let active = true;
    void ensureUserUniqueKey(user.uid)
      .then(async (ensuredKey) => {
        if (!active || !ensuredKey) return;
        const latest = useAppStore.getState().identity;
        if (!latest || latest.uniqueKey === ensuredKey) return;
        const updated = { ...latest, uniqueKey: ensuredKey };
        await saveLocalIdentity(user.uid, updated);
        setIdentity(updated);
      })
      .catch((err) => {
        if (active) {
          setKeyError(
            err instanceof Error
              ? err.message
              : 'Unable to load your 9-digit discovery key.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [open, identity, user.uid, setIdentity]);

  const currentKey = identity?.uniqueKey ?? '';

  const handleCopyKey = async () => {
    if (!currentKey) return;
    try {
      await navigator.clipboard.writeText(currentKey);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      setKeyError('Unable to copy automatically — please select the digits.');
    }
  };

  const handleConfirmRegenerate = async () => {
    if (regenLockRef.current || regenerating || !identity) return;
    regenLockRef.current = true;
    setRegenerating(true);
    setKeyError(null);
    setKeyNotice(null);

    try {
      const nextKey = await regenerateUserUniqueKey(user.uid);
      const latest = useAppStore.getState().identity ?? identity;
      const updated = { ...latest, uniqueKey: nextKey };
      await saveLocalIdentity(user.uid, updated);
      setIdentity(updated);
      setConfirmRegenerate(false);
      setKeyNotice(
        'Your discovery key was updated. Your previous key is no longer searchable.'
      );
    } catch (err) {
      setKeyError(
        err instanceof Error
          ? err.message
          : 'Failed to regenerate your Private Unique Key.'
      );
    } finally {
      regenLockRef.current = false;
      setRegenerating(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      return;
    }
    setDeletingAccount(true);
    setDeleteAccountError(null);

    try {
      await deleteAccountFromBackend(user);
      await wipeEntireUserVault(user.uid);

      try {
        await user.delete();
      } catch (authErr) {
        const code = (authErr as { code?: string })?.code;
        if (code === 'auth/requires-recent-login') {
          await reauthenticateWithPopup(user, googleAuthProvider);
          await user.delete();
        } else {
          throw authErr;
        }
      }

      wsClient.disconnect();
      setActiveConversationId(null);
      setDirectory([]);
      setIdentity(null);
      onClose();
    } catch (err) {
      setDeleteAccountError(
        err instanceof Error
          ? err.message
          : 'Unable to complete account deletion. Please sign in again and retry.'
      );
    } finally {
      setDeletingAccount(false);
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
            if (!regenerating && !deletingAccount) onClose();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 cl-scrim backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="cl-card w-full max-w-2xl rounded-b-none sm:rounded-[var(--cl-radius-lg)] max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--cl-border)]">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={identity?.displayName || user.displayName || 'User'}
                  photoUrl={user.photoURL ?? undefined}
                  size="sm"
                />
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-semibold text-[var(--cl-text)] truncate">
                    Customize Profile & Preferences
                  </h2>
                  <p className="text-xs text-[var(--cl-text-muted)] truncate">
                    @{identity?.handle ?? 'member'} · {user.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={regenerating || deletingAccount}
                aria-label="Close settings"
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 sm:gap-2 px-4 sm:px-6 pt-1.5 sm:pt-2 border-b border-[var(--cl-border)] overflow-x-auto">
              <button
                type="button"
                onClick={() => setTab('profile')}
                className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2.5 text-xs font-medium border-b-2 transition-colors min-h-[44px] whitespace-nowrap shrink-0 ${
                  tab === 'profile'
                    ? 'border-[var(--cl-accent)] text-[var(--cl-text)]'
                    : 'border-transparent text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
                }`}
              >
                <UserRound className="w-4 h-4" />
                Profile & Key
              </button>
              <button
                type="button"
                onClick={() => setTab('appearance')}
                className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2.5 text-xs font-medium border-b-2 transition-colors min-h-[44px] whitespace-nowrap shrink-0 ${
                  tab === 'appearance'
                    ? 'border-[var(--cl-accent)] text-[var(--cl-text)]'
                    : 'border-transparent text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
                }`}
              >
                <Palette className="w-4 h-4" />
                Appearance
              </button>
              <button
                type="button"
                onClick={() => setTab('security')}
                className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2.5 text-xs font-medium border-b-2 transition-colors min-h-[44px] whitespace-nowrap shrink-0 ${
                  tab === 'security'
                    ? 'border-[var(--cl-accent)] text-[var(--cl-text)]'
                    : 'border-transparent text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
                }`}
              >
                <Shield className="w-4 h-4" />
                Security
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-6 pb-safe sm:pb-6 overflow-y-auto flex-1">
              {tab === 'profile' && (
                <div className="space-y-5">
                  {/* Profile Identity Summary */}
                  <div className="flex items-center gap-4 p-4 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)]">
                    <Avatar
                      name={identity?.displayName || user.displayName || 'User'}
                      photoUrl={user.photoURL ?? undefined}
                      size="lg"
                      online
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-display text-sm font-semibold text-[var(--cl-text)] truncate">
                        {identity?.displayName || user.displayName}
                      </div>
                      <div className="text-xs text-[var(--cl-text-muted)] font-mono-tabular truncate">
                        @{identity?.handle ?? 'member'}
                      </div>
                      <div className="text-[11px] text-[var(--cl-text-muted)] truncate mt-0.5">
                        {user.email}
                      </div>
                    </div>
                  </div>

                  {/* Private Unique Key Section */}
                  <div className="p-4 sm:p-5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-[var(--cl-text)]">
                          Private Unique Key
                        </h3>
                        <p className="text-xs text-[var(--cl-text-muted)] mt-1 leading-relaxed">
                          Share this 9-digit discovery key so others can find your
                          profile and send a friend request. It is an account-lookup
                          identifier only and is never used for encryption or
                          sign-in.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <div className="flex-1 px-3.5 sm:px-4 py-2.5 sm:py-3 rounded-[var(--cl-radius-sm)] bg-[var(--cl-surface)] border border-[var(--cl-border)] flex items-center justify-between gap-2 min-h-[48px]">
                        {currentKey ? (
                          <span
                            data-testid="private-unique-key"
                            className="font-mono-tabular text-base sm:text-lg font-semibold tracking-[0.14em] sm:tracking-[0.2em] text-[var(--cl-text)] select-all"
                          >
                            {currentKey}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2 text-xs text-[var(--cl-text-muted)]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Provisioning unique key...
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCopyKey()}
                          disabled={!currentKey || regenerating}
                          aria-label="Copy private unique key"
                          className="cl-btn-secondary px-3.5 py-2.5 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[44px] disabled:opacity-50"
                        >
                          {copiedKey ? (
                            <>
                              <Check className="w-4 h-4 text-[var(--cl-success)]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4" />
                              Copy
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setKeyNotice(null);
                            setKeyError(null);
                            setConfirmRegenerate(true);
                          }}
                          disabled={!currentKey || regenerating}
                          aria-label="Regenerate private unique key"
                          className="cl-btn-secondary px-3.5 py-2.5 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[44px] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-4 h-4 ${
                              regenerating ? 'animate-spin' : ''
                            }`}
                          />
                          Refresh
                        </button>
                      </div>
                    </div>

                    {keyNotice && (
                      <div className="px-3 py-2 rounded-[var(--cl-radius-sm)] bg-[var(--cl-accent-soft)] text-xs text-[var(--cl-text)]">
                        {keyNotice}
                      </div>
                    )}

                    {keyError && (
                      <div className="px-3 py-2 rounded-[var(--cl-radius-sm)] border border-[var(--cl-danger)]/40 text-xs text-[var(--cl-danger)]">
                        {keyError}
                      </div>
                    )}

                    {/* Confirmation dialog for key regeneration */}
                    <AnimatePresence>
                      {confirmRegenerate && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.14 }}
                          className="p-4 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface)] border border-[var(--cl-warning)]/60 space-y-3"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle className="w-4 h-4 text-[var(--cl-warning)] shrink-0 mt-0.5" />
                            <div className="space-y-1 text-xs">
                              <div className="font-semibold text-[var(--cl-text)]">
                                Replace your Private Unique Key?
                              </div>
                              <p className="text-[var(--cl-text-muted)] leading-relaxed">
                                Your current key ({currentKey}) will immediately
                                become invalid for discovering your account.
                                Existing friends, conversations, message history,
                                and Double Ratchet encryption sessions will stay
                                intact.
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmRegenerate(false)}
                              disabled={regenerating}
                              className="cl-btn-secondary px-3 py-2 text-xs font-medium min-h-[38px]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleConfirmRegenerate()}
                              disabled={regenerating}
                              className="cl-btn-primary px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 min-h-[38px] disabled:opacity-60"
                            >
                              {regenerating && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              )}
                              {regenerating ? 'Updating...' : 'Generate New Key'}
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              )}

              {tab === 'appearance' && <AppearancePanel />}

              {tab === 'security' && (
                <div className="space-y-5">
                  <div className="p-4 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] space-y-2">
                    <h3 className="font-display text-sm font-semibold text-[var(--cl-text)]">
                      Local Keystore (IndexedDB)
                    </h3>
                    <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                      Your P-256 ECDH & ECDSA identity keys, Signed PreKey (#
                      {identity?.spkId ?? 1}), and Double Ratchet chain states
                      are sealed locally with AES-256-GCM inside your browser.
                    </p>
                    <div className="pt-2 text-xs font-mono-tabular text-[var(--cl-text-muted)]">
                      One-Time PreKeys available:{' '}
                      {identity ? Object.keys(identity.opks).length : 0}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBackup();
                      }}
                      className="cl-btn-primary flex-1 py-2.5 px-4 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[44px]"
                    >
                      <KeyRound className="w-4 h-4" />
                      Manage Argon2id Backups
                    </button>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="cl-btn-secondary py-2.5 px-4 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[44px]"
                    >
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>

                  {/* Permanent Account Deletion */}
                  <div className="p-4 rounded-[var(--cl-radius-md)] border border-[var(--cl-danger)]/40 bg-[var(--cl-surface-alt)] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-[var(--cl-danger)]">
                          Delete Account
                        </h3>
                        <p className="text-xs text-[var(--cl-text-muted)] mt-1 leading-relaxed">
                          Permanently deletes your profile, 9-digit key, prekeys,
                          friendships, encrypted backups, and wipes your browser
                          vault. This cannot be undone.
                        </p>
                      </div>
                    </div>

                    {!confirmDeleteAccount ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccount(true)}
                        className="px-3.5 py-2 rounded-[var(--cl-radius-sm)] border border-[var(--cl-danger)]/50 text-[var(--cl-danger)] hover:bg-[var(--cl-danger)]/10 text-xs font-medium inline-flex items-center gap-1.5 min-h-[40px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Account Permanently
                      </button>
                    ) : (
                      <div className="p-3.5 rounded-[var(--cl-radius-sm)] bg-[var(--cl-surface)] border border-[var(--cl-danger)]/60 space-y-3">
                        <p className="text-xs text-[var(--cl-text)] leading-relaxed">
                          Type <span className="font-mono-tabular font-semibold">DELETE</span> below to
                          permanently erase your Cipherline account and local
                          device keys.
                        </p>
                        <input
                          type="text"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder="Type DELETE to confirm"
                          className="cl-input w-full px-3 py-2 text-base sm:text-xs min-h-[44px] sm:min-h-[40px]"
                        />
                        {deleteAccountError && (
                          <div className="text-xs text-[var(--cl-danger)]">
                            {deleteAccountError}
                          </div>
                        )}
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteAccount(false);
                              setDeleteConfirmText('');
                              setDeleteAccountError(null);
                            }}
                            disabled={deletingAccount}
                            className="cl-btn-secondary px-3 py-2 text-xs font-medium min-h-[38px]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAccount()}
                            disabled={
                              deletingAccount ||
                              deleteConfirmText.trim().toUpperCase() !== 'DELETE'
                            }
                            className="cl-btn-danger px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 min-h-[38px]"
                          >
                            {deletingAccount && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            )}
                            {deletingAccount ? 'Deleting...' : 'Confirm Delete Account'}
                          </button>
                        </div>
                      </div>
                    )}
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
