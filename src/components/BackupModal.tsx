import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  KeyRound,
  Loader2,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { decryptVaultBackup, encryptVaultBackup } from '../crypto/backup';
import {
  fetchCloudBackup,
  publishIdentityAndPreKeys,
  saveCloudBackup,
} from '../services/firestoreService';
import type { EncryptedBackupEnvelope } from '../shared/types';
import {
  loadAllContactVerifications,
  loadAllRatchetSessions,
  loadAllStoredMessages,
  loadLocalIdentity,
  saveContactVerification,
  saveDecryptedMessage,
  saveLocalIdentity,
  saveRatchetSession,
} from '../storage/encryptedDb';
import { useAppStore } from '../store/useAppStore';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  user: User;
  onRestored?: () => void;
}

export function BackupModal({
  open,
  onClose,
  user,
  onRestored,
}: BackupModalProps) {
  const { setIdentity, upsertMessage } = useAppStore();
  const [tab, setTab] = useState<'create' | 'restore'>('create');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastEnvelope, setLastEnvelope] =
    useState<EncryptedBackupEnvelope | null>(null);

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    if (passphrase.length < 8) {
      setErrorMsg('Passphrase must be at least 8 characters.');
      return;
    }
    if (passphrase !== confirmPass) {
      setErrorMsg('Passphrases do not match.');
      return;
    }

    setBusy(true);
    try {
      const identity = await loadLocalIdentity(user.uid);
      if (!identity) {
        throw new Error('Local encryption identity not found.');
      }
      const [sessions, messages, contacts] = await Promise.all([
        loadAllRatchetSessions(user.uid),
        loadAllStoredMessages(user.uid),
        loadAllContactVerifications(user.uid),
      ]);

      const envelope = await encryptVaultBackup({
        ownerId: user.uid,
        passphrase,
        payload: {
          version: 1,
          exportedAtMs: Date.now(),
          identity,
          sessions,
          messages,
          contacts,
        },
      });

      await saveCloudBackup(user.uid, envelope);
      setLastEnvelope(envelope);
      setStatusMsg(
        `Encrypted backup saved (${messages.length} messages, ${sessions.length} ratchet sessions) using Argon2id + AES-256-GCM.`
      );
      setPassphrase('');
      setConfirmPass('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to create encrypted backup.'
      );
    } finally {
      setBusy(false);
    }
  };

  const downloadBackupFile = () => {
    if (!lastEnvelope) return;
    const blob = new Blob([JSON.stringify(lastEnvelope, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cipherline-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const restoreFromEnvelope = async (envelope: EncryptedBackupEnvelope) => {
    const payload = await decryptVaultBackup({ passphrase, envelope });
    if (payload.identity.uid !== user.uid) {
      throw new Error('This backup belongs to a different account.');
    }
    await saveLocalIdentity(user.uid, payload.identity);
    for (const session of payload.sessions) {
      await saveRatchetSession(user.uid, session);
    }
    for (const msg of payload.messages) {
      await saveDecryptedMessage(user.uid, msg);
      upsertMessage(msg.conversationId, msg);
    }
    for (const contact of payload.contacts) {
      await saveContactVerification(user.uid, contact);
    }
    await publishIdentityAndPreKeys({
      uid: user.uid,
      email: user.email ?? '',
      photoUrl: user.photoURL ?? '',
      identity: payload.identity,
    });
    setIdentity(payload.identity);
    setStatusMsg(
      `Restored identity, ${payload.sessions.length} ratchet sessions, and ${payload.messages.length} messages.`
    );
    setPassphrase('');
    onRestored?.();
  };

  const handleCloudRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (passphrase.length < 8) {
      setErrorMsg('Enter your backup passphrase.');
      return;
    }
    setBusy(true);
    try {
      const envelope = await fetchCloudBackup(user.uid);
      if (!envelope) {
        throw new Error('No cloud backup found for this account.');
      }
      await restoreFromEnvelope(envelope);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Decryption failed. Verify your passphrase.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleFileRestore = async (file: File) => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (passphrase.length < 8) {
      setErrorMsg('Enter your backup passphrase before selecting a file.');
      return;
    }
    setBusy(true);
    try {
      const raw = await file.text();
      const envelope = JSON.parse(raw) as EncryptedBackupEnvelope;
      await restoreFromEnvelope(envelope);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to decrypt backup file. Verify passphrase.'
      );
    } finally {
      setBusy(false);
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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 cl-scrim backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="cl-card w-full max-w-lg rounded-b-none sm:rounded-[var(--cl-radius-lg)] p-4 sm:p-6 pb-safe sm:pb-6 space-y-4 sm:space-y-5 max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[var(--cl-radius-md)] bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-[var(--cl-text)]">
                    Encrypted Vault Backup
                  </h2>
                  <p className="text-xs text-[var(--cl-text-muted)]">
                    Argon2id key derivation (64 MiB) + AES-256-GCM
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close backup modal"
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] rounded-[var(--cl-radius-md)]">
              <button
                type="button"
                onClick={() => {
                  setTab('create');
                  setErrorMsg(null);
                  setStatusMsg(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-[var(--cl-radius-sm)] min-h-[40px] ${
                  tab === 'create'
                    ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] border border-[var(--cl-border)]'
                    : 'text-[var(--cl-text-muted)]'
                }`}
              >
                Create Backup
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('restore');
                  setErrorMsg(null);
                  setStatusMsg(null);
                }}
                className={`py-2 px-3 text-xs font-medium rounded-[var(--cl-radius-sm)] min-h-[40px] ${
                  tab === 'restore'
                    ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] border border-[var(--cl-border)]'
                    : 'text-[var(--cl-text-muted)]'
                }`}
              >
                Restore Vault
              </button>
            </div>

            {statusMsg && (
              <div className="p-3.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-success)] text-xs text-[var(--cl-text)] flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--cl-success)] shrink-0 mt-0.5" />
                <div className="space-y-2 flex-1">
                  <p>{statusMsg}</p>
                  {lastEnvelope && (
                    <button
                      type="button"
                      onClick={downloadBackupFile}
                      className="cl-btn-secondary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Offline File (.json)
                    </button>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-danger)] text-xs text-[var(--cl-danger)] flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {tab === 'create' ? (
              <form onSubmit={handleCreateBackup} className="space-y-4">
                <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                  Your passphrase never leaves this browser. Only the Argon2id
                  salt and AES-GCM ciphertext are stored in your account.
                </p>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--cl-text)]">
                    Backup Passphrase (min. 8 characters)
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter strong passphrase"
                    required
                    minLength={8}
                    className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm min-h-[44px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--cl-text)]">
                    Confirm Passphrase
                  </label>
                  <input
                    type="password"
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                    placeholder="Re-enter passphrase"
                    required
                    minLength={8}
                    className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm min-h-[44px]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="cl-btn-primary w-full py-2.5 px-4 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-60"
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Deriving Argon2id Key & Encrypting...
                    </>
                  ) : (
                    <>
                      <CloudUpload className="w-4 h-4" />
                      Encrypt & Save Cloud Backup
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleCloudRestore} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--cl-text)]">
                    Backup Passphrase
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter your backup passphrase"
                    required
                    minLength={8}
                    className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm min-h-[44px]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="submit"
                    disabled={busy}
                    className="cl-btn-primary py-2.5 px-4 text-xs font-medium inline-flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-60"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    Restore from Cloud
                  </button>
                  <label className="cl-btn-secondary py-2.5 px-4 text-xs font-medium inline-flex items-center justify-center gap-2 min-h-[44px] cursor-pointer">
                    <Upload className="w-4 h-4" />
                    Import Backup File
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      disabled={busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFileRestore(file);
                      }}
                    />
                  </label>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
