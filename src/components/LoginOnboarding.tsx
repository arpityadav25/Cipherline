import { useState } from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  ArrowRight,
  KeyRound,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { decryptVaultBackup } from '../crypto/backup';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  fetchCloudBackup,
  publishIdentityAndPreKeys,
} from '../services/firestoreService';
import { initializeUserIdentityVault } from '../services/messagingEngine';
import {
  saveContactVerification,
  saveDecryptedMessage,
  saveLocalIdentity,
  saveRatchetSession,
} from '../storage/encryptedDb';
import { useAppStore } from '../store/useAppStore';
import { AppearancePanel } from './AppearancePanel';

interface LoginOnboardingProps {
  user: User | null;
  needsOnboarding: boolean;
  onVaultReady: () => void;
}

export function LoginOnboarding({
  user,
  needsOnboarding,
  onVaultReady,
}: LoginOnboardingProps) {
  const { theme, setIdentity, upsertMessage } = useAppStore();
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showThemeDrawer, setShowThemeDrawer] = useState(false);

  // Onboarding state
  const [displayName, setDisplayName] = useState(
    user?.displayName || user?.email?.split('@')[0] || ''
  );
  const [handle, setHandle] = useState(
    (user?.email?.split('@')[0] || '')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
  );
  const [creatingKeys, setCreatingKeys] = useState(false);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreMode, setRestoreMode] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setOnboardingError(null);
    setCreatingKeys(true);
    try {
      const identity = await initializeUserIdentityVault(
        user,
        handle.trim(),
        displayName.trim()
      );
      setIdentity(identity);
      onVaultReady();
    } catch (err) {
      setOnboardingError(
        err instanceof Error ? err.message : 'Failed to initialize encryption keys.'
      );
    } finally {
      setCreatingKeys(false);
    }
  };

  const handleRestoreCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setOnboardingError(null);
    setCreatingKeys(true);
    try {
      const envelope = await fetchCloudBackup(user.uid);
      if (!envelope) {
        throw new Error('No cloud backup was found for this Google account.');
      }
      const payload = await decryptVaultBackup({
        passphrase: restorePassphrase,
        envelope,
      });
      await saveLocalIdentity(user.uid, payload.identity);
      for (const s of payload.sessions) {
        await saveRatchetSession(user.uid, s);
      }
      for (const m of payload.messages) {
        await saveDecryptedMessage(user.uid, m);
        upsertMessage(m.conversationId, m);
      }
      for (const c of payload.contacts) {
        await saveContactVerification(user.uid, c);
      }
      await publishIdentityAndPreKeys({
        uid: user.uid,
        email: user.email ?? '',
        photoUrl: user.photoURL ?? '',
        identity: payload.identity,
      });
      setIdentity(payload.identity);
      onVaultReady();
    } catch (err) {
      setOnboardingError(
        err instanceof Error
          ? err.message
          : 'Failed to decrypt backup. Check your passphrase.'
      );
    } finally {
      setCreatingKeys(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--cl-bg)] text-[var(--cl-text)]">
      {/* Clean 3-zone header */}
      <header className="pt-safe w-full max-w-6xl mx-auto px-4 sm:px-6 py-3.5 sm:py-5 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="/"
          className="font-display text-lg font-bold tracking-tight text-[var(--cl-text)] whitespace-nowrap shrink-0"
        >
          Cipherline
        </a>
        <div className="hidden sm:flex items-center gap-6 text-xs text-[var(--cl-text-muted)]">
          <span className="whitespace-nowrap">X3DH Key Agreement</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Double Ratchet</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Argon2id Backups</span>
        </div>
        <button
          type="button"
          onClick={() => setShowThemeDrawer((v) => !v)}
          className="cl-btn-secondary px-3.5 py-2 text-xs font-medium inline-flex items-center gap-2 min-h-[44px] sm:min-h-[40px] whitespace-nowrap shrink-0"
        >
          <Palette className="w-4 h-4" />
          <span>Style: {theme.style}</span>
        </button>
      </header>

      <AnimatePresence>
        {showThemeDrawer && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="w-full max-w-3xl mx-auto px-4 sm:px-6 pb-4"
          >
            <div className="cl-card p-4 sm:p-5">
              <AppearancePanel />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-4 sm:py-10 pb-safe">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
          {/* Left editorial introduction */}
          <div className="order-2 lg:order-1 lg:col-span-6 space-y-4 sm:space-y-6">
            <h1 className="font-display text-[clamp(1.75rem,4vw,3.5rem)] font-bold leading-[1.1] tracking-tight text-balance">
              Private conversations, verified in your browser.
            </h1>
            <p className="text-sm sm:text-base text-[var(--cl-text-muted)] leading-relaxed max-w-[54ch]">
              Cipherline establishes forward-secret Double Ratchet sessions
              using Web Crypto ECDH keys stored exclusively in your browser
              vault, paired with real-time presence and Argon2id encrypted cloud
              backups.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-2 border-t border-[var(--cl-border)]">
              <div className="pt-2 sm:pt-3 space-y-1">
                <div className="text-xs font-semibold text-[var(--cl-text)]">
                  Zero-Knowledge Relay
                </div>
                <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                  Ciphertexts and encrypted file blobs stay opaque to servers.
                </p>
              </div>
              <div className="pt-2 sm:pt-3 space-y-1">
                <div className="text-xs font-semibold text-[var(--cl-text)]">
                  Safety Numbers
                </div>
                <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                  60-digit contact fingerprints verify identity keys out of band.
                </p>
              </div>
              <div className="pt-2 sm:pt-3 space-y-1">
                <div className="text-xs font-semibold text-[var(--cl-text)]">
                  Adaptive Interface
                </div>
                <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                  Switch Generic, Comic, or Hacker styles across unified Light
                  and Dark themes.
                </p>
              </div>
            </div>
          </div>

          {/* Right interactive card with animated Login -> Onboarding transition */}
          <div className="order-1 lg:order-2 lg:col-span-6">
            <AnimatePresence mode="wait">
              {!user || !needsOnboarding ? (
                <motion.div
                  key="login-card"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                  className="cl-card p-5 sm:p-8 space-y-5 sm:space-y-6"
                >
                  <div className="space-y-2">
                    <div className="w-11 h-11 rounded-[var(--cl-radius-md)] bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] flex items-center justify-center">
                      <Lock className="w-5 h-5" />
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[var(--cl-text)] pt-1">
                      Sign in to Cipherline
                    </h2>
                    <p className="text-sm text-[var(--cl-text-muted)] leading-relaxed">
                      Authenticate with your Google account to create or unlock
                      your browser encryption vault.
                    </p>
                  </div>

                  {authError && (
                    <div className="p-3 rounded-[var(--cl-radius-md)] border border-[var(--cl-danger)] bg-[var(--cl-surface-alt)] text-xs text-[var(--cl-danger)]">
                      {authError}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={signingIn}
                    className="cl-btn-primary w-full py-3 px-5 text-sm font-medium inline-flex items-center justify-center gap-2.5 min-h-[48px] disabled:opacity-60"
                  >
                    {signingIn ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Connecting to Google...
                      </>
                    ) : (
                      <>
                        <span>Continue with Google</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                    Your private keys are generated locally inside IndexedDB and
                    never leave your device unencrypted.
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key="onboarding-card"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16 }}
                  transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                  className="cl-card p-5 sm:p-8 space-y-5 sm:space-y-6"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h2 className="font-display text-xl font-semibold text-[var(--cl-text)]">
                        {restoreMode
                          ? 'Restore Encrypted Vault'
                          : 'Initialize Your Encryption Keys'}
                      </h2>
                      <p className="text-xs text-[var(--cl-text-muted)]">
                        Signed in as {user.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void signOut(auth)}
                      className="text-xs text-[var(--cl-accent-link)] hover:underline whitespace-nowrap min-h-[36px]"
                    >
                      Switch account
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] rounded-[var(--cl-radius-md)]">
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreMode(false);
                        setOnboardingError(null);
                      }}
                      className={`py-2 px-3 text-xs font-medium rounded-[var(--cl-radius-sm)] min-h-[40px] ${
                        !restoreMode
                          ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] border border-[var(--cl-border)]'
                          : 'text-[var(--cl-text-muted)]'
                      }`}
                    >
                      New Device Setup
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreMode(true);
                        setOnboardingError(null);
                      }}
                      className={`py-2 px-3 text-xs font-medium rounded-[var(--cl-radius-sm)] min-h-[40px] ${
                        restoreMode
                          ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] border border-[var(--cl-border)]'
                          : 'text-[var(--cl-text-muted)]'
                      }`}
                    >
                      Restore Cloud Backup
                    </button>
                  </div>

                  {onboardingError && (
                    <div className="p-3 rounded-[var(--cl-radius-md)] border border-[var(--cl-danger)] bg-[var(--cl-surface-alt)] text-xs text-[var(--cl-danger)]">
                      {onboardingError}
                    </div>
                  )}

                  {!restoreMode ? (
                    <form onSubmit={handleCreateIdentity} className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-[var(--cl-text)]">
                          Display Name
                        </label>
                        <input
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          required
                          minLength={1}
                          maxLength={80}
                          placeholder="Your name"
                          className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm min-h-[44px]"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-[var(--cl-text)]">
                          Public Handle
                        </label>
                        <input
                          type="text"
                          value={handle}
                          onChange={(e) =>
                            setHandle(
                              e.target.value
                                .toLowerCase()
                                .replace(/[^a-z0-9_.-]/g, '')
                            )
                          }
                          required
                          minLength={2}
                          maxLength={40}
                          placeholder="your.handle"
                          className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm font-mono-tabular min-h-[44px]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={creatingKeys}
                        className="cl-btn-primary w-full py-3 px-5 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[48px] disabled:opacity-60"
                      >
                        {creatingKeys ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Generating P-256 Identity & PreKeys...
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            Generate Keys & Enter Workspace
                          </>
                        )}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleRestoreCloud} className="space-y-4">
                      <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                        Enter your Argon2id backup passphrase to restore your
                        identity keys, Double Ratchet sessions, and encrypted
                        history.
                      </p>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-[var(--cl-text)]">
                          Backup Passphrase
                        </label>
                        <input
                          type="password"
                          value={restorePassphrase}
                          onChange={(e) => setRestorePassphrase(e.target.value)}
                          required
                          minLength={8}
                          placeholder="Enter backup passphrase"
                          className="cl-input w-full px-3.5 py-2.5 text-base sm:text-sm min-h-[44px]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={creatingKeys}
                        className="cl-btn-primary w-full py-3 px-5 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[48px] disabled:opacity-60"
                      >
                        {creatingKeys ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            Decrypting Backup...
                          </>
                        ) : (
                          <>
                            <KeyRound className="w-4 h-4" />
                            Decrypt & Restore Vault
                          </>
                        )}
                      </button>
                    </form>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>
    </div>
  );
}
