import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginOnboarding } from './components/LoginOnboarding';
import { auth } from './lib/firebase';
import { publishIdentityAndPreKeys } from './services/firestoreService';
import { wsClient } from './services/wsClient';
import { loadLocalIdentity, saveLocalIdentity } from './storage/encryptedDb';
import { useAppStore } from './store/useAppStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

function CipherlineRoot() {
  const {
    identity,
    setIdentity,
    setDirectory,
    setActiveConversationId,
    syncSystemTheme,
  } = useAppStore();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [vaultChecked, setVaultChecked] = useState(false);

  // Sync system light/dark preference
  useEffect(() => {
    syncSystemTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => syncSystemTheme();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [syncSystemTheme]);

  // Firebase Auth readiness gate + IndexedDB vault check + WebSocket lifecycle
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setIdentity(null);
        setDirectory([]);
        setActiveConversationId(null);
        setVaultChecked(true);
        wsClient.disconnect();
        return;
      }

      setVaultChecked(false);
      try {
        const local = await loadLocalIdentity(nextUser.uid);
        if (local) {
          setIdentity(local);
          void publishIdentityAndPreKeys({
            uid: nextUser.uid,
            email: nextUser.email ?? '',
            photoUrl: nextUser.photoURL ?? '',
            identity: local,
          })
            .then(async (ensuredKey) => {
              if (ensuredKey && local.uniqueKey !== ensuredKey) {
                const synced = { ...local, uniqueKey: ensuredKey };
                await saveLocalIdentity(nextUser.uid, synced);
                setIdentity(synced);
              }
            })
            .catch(() => {
              // errors logged in handleFirestoreError
            });
        } else {
          setIdentity(null);
        }
      } finally {
        setVaultChecked(true);
      }

      wsClient.connect(() => nextUser.getIdToken());
    });

    return () => {
      unsub();
      wsClient.disconnect();
    };
  }, [setIdentity, setDirectory, setActiveConversationId]);

  if (!authReady || (user && !vaultChecked)) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center px-4 bg-[var(--cl-bg)] text-[var(--cl-text)]">
        <div className="flex items-center gap-3 text-sm text-[var(--cl-text-muted)]">
          <Loader2 className="w-5 h-5 animate-spin text-[var(--cl-accent-link)]" />
          <span>Unlocking Cipherline Vault...</span>
        </div>
      </div>
    );
  }

  const readyForWorkspace = Boolean(user && identity);

  return (
    <Routes>
      <Route
        path="/"
        element={
          readyForWorkspace && user ? (
            <ChatWorkspace user={user} />
          ) : (
            <LoginOnboarding
              user={user}
              needsOnboarding={Boolean(user && !identity)}
              onVaultReady={() => {
                // state updated via Zustand identity setter
              }}
            />
          )
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <BrowserRouter>
            <CipherlineRoot />
          </BrowserRouter>
        </MotionConfig>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
