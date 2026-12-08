import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Ban,
  Check,
  Clock,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pin,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { inferAttachmentMimeType } from '../crypto/attachments';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import {
  buildConversationId,
  deleteConversationForUser,
  deleteRemoteMessage,
  ensureConversation,
  fetchPublicUserBundle,
  getRelationshipStatus,
  isValidNineDigitKey,
  lookupUserByUniqueKey,
  removeFriendContact,
  respondToFriendRequest,
  sendFriendRequest,
  updateConversationDisappearing,
  updateMessageReactions,
  updateMessageStatus,
  type RelationshipStatus,
} from '../services/firestoreService';
import {
  processIncomingEncryptedMessage,
  sendEncryptedChatMessage,
} from '../services/messagingEngine';
import { wsClient } from '../services/wsClient';
import type {
  AppNotificationDoc,
  ContactVerificationRecord,
  ConversationDoc,
  EncryptedMessageDoc,
  FriendRecord,
  PublicPreKeyBundle,
  StoredMessage,
} from '../shared/types';
import {
  clearConversationMessages,
  deleteContactVerification,
  deleteStoredMessage,
  loadAllContactVerifications,
  loadContactVerification,
  loadConversationMessages,
  saveContactVerification,
  saveDecryptedMessage,
} from '../storage/encryptedDb';
import { useAppStore } from '../store/useAppStore';
import { Avatar } from './Avatar';
import { BackupModal } from './BackupModal';
import { ContactDetailsModal } from './ContactDetailsModal';
import { ImageLightbox } from './ImageLightbox';
import { MessageBubble } from './MessageBubble';
import { NotificationBell } from './NotificationBell';
import { SafetyNumberModal } from './SafetyNumberModal';
import { SettingsModal, type SettingsTab } from './SettingsModal';

const DISAPPEARING_OPTIONS = [
  { label: 'Off', seconds: 0 },
  { label: '10s', seconds: 10 },
  { label: '30s', seconds: 30 },
  { label: '5m', seconds: 300 },
  { label: '1h', seconds: 3600 },
];

interface ChatWorkspaceProps {
  user: User;
}

function formatDateSeparator(ms: number): string {
  const date = new Date(ms);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  });
}

function timestampToMs(ts: unknown): number {
  if (
    ts &&
    typeof ts === 'object' &&
    'seconds' in ts &&
    typeof (ts as { seconds?: unknown }).seconds === 'number'
  ) {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function ChatWorkspace({ user }: ChatWorkspaceProps) {
  const {
    theme,
    identity,
    directory,
    setDirectory,
    activeConversationId,
    setActiveConversationId,
    messagesByConv,
    setConversationMessages,
    upsertMessage,
    removeMessage,
    onlineUids,
    typingByConv,
    sidebarOpen,
    setSidebarOpen,
  } = useAppStore();

  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotificationDoc[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [notificationsError, setNotificationsError] = useState<string | null>(
    null
  );
  const [contactsMap, setContactsMap] = useState<
    Record<string, ContactVerificationRecord>
  >({});
  const [sidebarTab, setSidebarTab] = useState<'chats' | 'contacts'>('chats');
  const [searchQuery, setSearchQuery] = useState('');

  // 9-digit key lookup state
  const [keyLookupLoading, setKeyLookupLoading] = useState(false);
  const [keyLookupResult, setKeyLookupResult] =
    useState<PublicPreKeyBundle | null>(null);
  const [keyRelationship, setKeyRelationship] =
    useState<RelationshipStatus | null>(null);
  const [keyLookupDone, setKeyLookupDone] = useState(false);
  const [keyLookupError, setKeyLookupError] = useState<string | null>(null);
  const [keyActionBusy, setKeyActionBusy] = useState(false);

  // Modals
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [showBackup, setShowBackup] = useState(false);
  const [showSafety, setShowSafety] = useState(false);
  const [contactModalPeer, setContactModalPeer] =
    useState<PublicPreKeyBundle | null>(null);
  const [convToDelete, setConvToDelete] = useState<{
    conversationId: string;
    peerName: string;
  } | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);
  const [peerVerified, setPeerVerified] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(
    null
  );

  // Composer state
  const [draft, setDraft] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState<string | null>(
    null
  );
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    percent: number;
    stage: 'encrypting' | 'uploading' | 'sending';
  } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [showTimerMenu, setShowTimerMenu] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);

  const mergeDirectoryBundles = useCallback(
    (bundles: PublicPreKeyBundle[]) => {
      if (bundles.length === 0) return;
      const current = useAppStore.getState().directory;
      const byUid = new Map<string, PublicPreKeyBundle>(
        current.map((u) => [u.uid, u])
      );
      for (const b of bundles) {
        if (b.uid !== user.uid) {
          byUid.set(b.uid, b);
        }
      }
      setDirectory(Array.from(byUid.values()));
    },
    [setDirectory, user.uid]
  );

  // Load saved contact preferences (nicknames, pins, blocks, verifications)
  useEffect(() => {
    let active = true;
    void loadAllContactVerifications(user.uid).then((records) => {
      if (!active) return;
      const next: Record<string, ContactVerificationRecord> = {};
      for (const r of records) {
        next[r.peerUid] = r;
      }
      setContactsMap(next);
    });
    return () => {
      active = false;
    };
  }, [user.uid, activeConversationId]);

  // Create/revoke staged image preview URL for composer
  useEffect(() => {
    if (!attachedFile) {
      setAttachedPreviewUrl(null);
      return;
    }
    const mime = inferAttachmentMimeType(attachedFile.type, attachedFile.name);
    if (!mime.startsWith('image/')) {
      setAttachedPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(attachedFile);
    setAttachedPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [attachedFile]);

  // 1. Subscribe to accepted friends ONLY (Contacts privacy model) and hydrate their PublicPreKeyBundles
  useEffect(() => {
    let active = true;
    const q = query(
      collection(db, 'users', user.uid, 'friends'),
      where('ownerUid', '==', user.uid),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FriendRecord);
        setFriends(list);
        void Promise.all(
          list.map((f) => fetchPublicUserBundle(f.uid).catch(() => null))
        ).then((bundles) => {
          if (!active) return;
          const valid = bundles.filter(
            (b): b is PublicPreKeyBundle => Boolean(b)
          );
          mergeDirectoryBundles(valid);
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/friends`);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [user.uid, mergeDirectoryBundles]);

  // 1b. Subscribe to real-time notifications (newest first)
  useEffect(() => {
    setNotificationsLoading(true);
    setNotificationsError(null);
    const q = query(
      collection(db, 'users', user.uid, 'notifications'),
      where('ownerUid', '==', user.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as AppNotificationDoc)
          .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));
        setNotifications(items);
        setNotificationsLoading(false);
        setNotificationsError(null);
      },
      (err) => {
        setNotificationsLoading(false);
        setNotificationsError('Unable to load notifications right now.');
        handleFirestoreError(
          err,
          OperationType.LIST,
          `users/${user.uid}/notifications`
        );
      }
    );
    return unsub;
  }, [user.uid]);

  // 2. Subscribe to user's conversations (hydrating any peer bundle needed for labels)
  useEffect(() => {
    let active = true;
    const q = query(
      collection(db, 'conversations'),
      where('participants', 'array-contains', user.uid),
      limit(40)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ConversationDoc)
          .sort((a, b) => timestampToMs(b.lastMessageAt) - timestampToMs(a.lastMessageAt));
        setConversations(list);

        const knownUids = new Set(
          useAppStore.getState().directory.map((u) => u.uid)
        );
        const missingPeerUids = list
          .map((c) => c.participants.find((p) => p !== user.uid))
          .filter(
            (uid): uid is string =>
              typeof uid === 'string' && uid.length > 0 && !knownUids.has(uid)
          );

        if (missingPeerUids.length > 0) {
          void Promise.all(
            Array.from(new Set(missingPeerUids)).map((uid) =>
              fetchPublicUserBundle(uid).catch(() => null)
            )
          ).then((bundles) => {
            if (!active) return;
            mergeDirectoryBundles(
              bundles.filter((b): b is PublicPreKeyBundle => Boolean(b))
            );
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [user.uid, mergeDirectoryBundles]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const clearedAtMs = activeConversation?.clearedAtMsByUid?.[user.uid] ?? 0;

  // 3. Load cached IndexedDB messages + live Firestore messages for active conversation
  useEffect(() => {
    if (!activeConversationId || !identity) return;
    let cancelled = false;

    void loadConversationMessages(user.uid, activeConversationId).then(
      (cached) => {
        if (!cancelled) {
          const visible =
            clearedAtMs > 0
              ? cached.filter((m) => m.createdAtMs > clearedAtMs)
              : cached;
          setConversationMessages(activeConversationId, visible);
        }
      }
    );

    const q = query(
      collection(db, 'conversations', activeConversationId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100)
    );

    const unsub = onSnapshot(
      q,
      async (snap) => {
        for (const docSnap of snap.docs) {
          const remoteDoc = docSnap.data() as EncryptedMessageDoc;
          const remoteCreatedMs = timestampToMs(remoteDoc.createdAt);
          if (
            clearedAtMs > 0 &&
            remoteCreatedMs > 0 &&
            remoteCreatedMs <= clearedAtMs
          ) {
            continue;
          }
          if (remoteDoc.expiresAtMs > 0 && remoteDoc.expiresAtMs <= Date.now()) {
            void deleteRemoteMessage(activeConversationId, remoteDoc.id);
            void deleteStoredMessage(user.uid, remoteDoc.id);
            removeMessage(activeConversationId, remoteDoc.id);
            continue;
          }
          const processed = await processIncomingEncryptedMessage({
            localIdentity: identity,
            doc: remoteDoc,
            isActiveConversation: true,
          });
          if (!cancelled) {
            upsertMessage(activeConversationId, processed);
          }
        }
      },
      (err) => {
        handleFirestoreError(
          err,
          OperationType.LIST,
          `conversations/${activeConversationId}/messages`
        );
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [
    activeConversationId,
    clearedAtMs,
    identity,
    user.uid,
    setConversationMessages,
    upsertMessage,
    removeMessage,
  ]);

  // 4. Periodic disappearing message sweeper
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!activeConversationId) return;
      const list = messagesByConv[activeConversationId] ?? [];
      const now = Date.now();
      for (const msg of list) {
        if (msg.expiresAtMs > 0 && msg.expiresAtMs <= now) {
          removeMessage(activeConversationId, msg.id);
          void deleteStoredMessage(user.uid, msg.id);
          void deleteRemoteMessage(activeConversationId, msg.id);
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeConversationId, messagesByConv, removeMessage, user.uid]);

  // 5. 9-digit Private Unique Key lookup whenever user enters 9 digits in sidebar search
  const compactSearchKey = searchQuery.replace(/\s+/g, '');
  const isExactNineDigitSearch = isValidNineDigitKey(compactSearchKey);

  useEffect(() => {
    if (!isExactNineDigitSearch) {
      setKeyLookupLoading(false);
      setKeyLookupResult(null);
      setKeyRelationship(null);
      setKeyLookupDone(false);
      setKeyLookupError(null);
      return;
    }

    let active = true;
    setKeyLookupLoading(true);
    setKeyLookupDone(false);
    setKeyLookupError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const found = await lookupUserByUniqueKey(compactSearchKey);
          if (!active) return;
          setKeyLookupResult(found);
          if (found) {
            mergeDirectoryBundles([found]);
            const rel = await getRelationshipStatus(user.uid, found.uid);
            if (active) setKeyRelationship(rel);
          } else {
            setKeyRelationship(null);
          }
          if (active) setKeyLookupDone(true);
        } catch (err) {
          if (active) {
            setKeyLookupError(
              err instanceof Error
                ? err.message
                : 'Unable to look up that 9-digit key.'
            );
            setKeyLookupDone(true);
          }
        } finally {
          if (active) setKeyLookupLoading(false);
        }
      })();
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [compactSearchKey, isExactNineDigitSearch, user.uid, mergeDirectoryBundles]);

  // Keep 9-digit key search relationship button synchronized in real time when friendship changes
  useEffect(() => {
    if (!keyLookupResult) return;
    if (friends.some((f) => f.uid === keyLookupResult.uid)) {
      setKeyRelationship({ kind: 'friends' });
    }
  }, [friends, keyLookupResult]);

  const activePeer = useMemo(() => {
    if (!activeConversationId) return null;
    const parts = activeConversationId.split('__');
    const peerUid = parts.find((p) => p !== user.uid) ?? null;
    if (!peerUid) return null;
    return directory.find((u) => u.uid === peerUid) ?? null;
  }, [activeConversationId, directory, user.uid]);

  // Ensure peer bundle is fetched directly if missing from directory
  useEffect(() => {
    if (!activeConversationId || activePeer) return;
    const parts = activeConversationId.split('__');
    const peerUid = parts.find((p) => p !== user.uid);
    if (!peerUid) return;
    let active = true;
    void fetchPublicUserBundle(peerUid).then((bundle) => {
      if (active && bundle) {
        mergeDirectoryBundles([bundle]);
      }
    });
    return () => {
      active = false;
    };
  }, [activeConversationId, activePeer, user.uid, mergeDirectoryBundles]);

  // Check contact safety number verification state
  useEffect(() => {
    if (!activePeer) {
      setPeerVerified(false);
      return;
    }
    void loadContactVerification(user.uid, activePeer.uid).then((rec) => {
      setPeerVerified(
        Boolean(rec?.verified && rec.peerIkSignPub === activePeer.ikSignPub)
      );
    });
  }, [activePeer, user.uid]);

  const activeMessages = activeConversationId
    ? messagesByConv[activeConversationId] ?? []
    : [];

  const peerIsTyping =
    activeConversationId && activePeer
      ? Boolean(typingByConv[activeConversationId]?.[activePeer.uid])
      : false;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, peerIsTyping]);

  // Mark incoming unread messages as read when conversation is focused
  useEffect(() => {
    if (!activeConversationId || !activePeer) return;
    for (const msg of activeMessages) {
      if (msg.recipientId === user.uid && msg.status !== 'read') {
        void updateMessageStatus({
          conversationId: activeConversationId,
          messageId: msg.id,
          status: 'read',
        });
        void saveDecryptedMessage(user.uid, { ...msg, status: 'read' });
        upsertMessage(activeConversationId, { ...msg, status: 'read' });
        wsClient.send({
          type: 'receipt:update',
          conversationId: activeConversationId,
          recipientId: msg.senderId,
          messageId: msg.id,
          status: 'read',
        });
      }
    }
  }, [activeConversationId, activeMessages, activePeer, user.uid, upsertMessage]);

  const activePeerRecord = activePeer ? contactsMap[activePeer.uid] : undefined;
  const activePeerBlocked = Boolean(activePeerRecord?.blocked);
  const friendUids = useMemo(() => new Set(friends.map((f) => f.uid)), [friends]);

  const getContactLabel = useCallback(
    (peer: PublicPreKeyBundle | null | undefined, fallback = 'Encrypted Contact') => {
      if (!peer) return fallback;
      return contactsMap[peer.uid]?.nickname || peer.displayName;
    },
    [contactsMap]
  );

  const handleContactUpdated = (record: ContactVerificationRecord) => {
    setContactsMap((prev) => ({
      ...prev,
      [record.peerUid]: record,
    }));
    if (activePeer && activePeer.uid === record.peerUid) {
      setPeerVerified(
        Boolean(record.verified && record.peerIkSignPub === activePeer.ikSignPub)
      );
    }
  };

  const handleUnblockActivePeer = async () => {
    if (!activePeer) return;
    const existing = await loadContactVerification(user.uid, activePeer.uid);
    const updated: ContactVerificationRecord = {
      peerUid: activePeer.uid,
      safetyNumber: existing?.safetyNumber ?? '',
      verified: Boolean(
        existing?.verified && existing.peerIkSignPub === activePeer.ikSignPub
      ),
      verifiedAtMs: existing?.verifiedAtMs,
      peerIkSignPub: existing?.peerIkSignPub ?? activePeer.ikSignPub,
      nickname: existing?.nickname,
      pinned: existing?.pinned,
      blocked: false,
    };
    await saveContactVerification(user.uid, updated);
    handleContactUpdated(updated);
  };

  const startConversationWith = useCallback(
    async (peer: PublicPreKeyBundle) => {
      setSendError(null);
      setSidebarTab('chats');
      mergeDirectoryBundles([peer]);
      try {
        const conv = await ensureConversation({
          currentUid: user.uid,
          peerUid: peer.uid,
        });
        setActiveConversationId(conv.id);
      } catch (err) {
        setSendError(
          err instanceof Error
            ? err.message
            : 'Unable to open encrypted conversation.'
        );
      }
    },
    [mergeDirectoryBundles, setActiveConversationId, user.uid]
  );

  const handleStartChatWithUid = useCallback(
    async (peerUid: string) => {
      const cached = directory.find((u) => u.uid === peerUid);
      if (cached) {
        await startConversationWith(cached);
        return;
      }
      const bundle = await fetchPublicUserBundle(peerUid);
      if (!bundle) {
        throw new Error('This user account is no longer available.');
      }
      await startConversationWith(bundle);
    },
    [directory, startConversationWith]
  );

  const handleSendFriendRequest = async (peer: PublicPreKeyBundle) => {
    if (keyActionBusy) return;
    setKeyActionBusy(true);
    setKeyLookupError(null);
    try {
      const req = await sendFriendRequest({
        fromUid: user.uid,
        targetPeer: peer,
      });
      setKeyRelationship({ kind: 'sent', request: req });
    } catch (err) {
      setKeyLookupError(
        err instanceof Error ? err.message : 'Unable to send friend request.'
      );
    } finally {
      setKeyActionBusy(false);
    }
  };

  const handleAcceptFromSearch = async (requestId: string, peer: PublicPreKeyBundle) => {
    if (keyActionBusy) return;
    setKeyActionBusy(true);
    setKeyLookupError(null);
    try {
      await respondToFriendRequest({
        currentUid: user.uid,
        requestId,
        decision: 'accepted',
      });
      setKeyRelationship({ kind: 'friends' });
      mergeDirectoryBundles([peer]);
    } catch (err) {
      setKeyLookupError(
        err instanceof Error ? err.message : 'Unable to accept friend request.'
      );
    } finally {
      setKeyActionBusy(false);
    }
  };

  const handleConfirmDeleteConversation = async () => {
    if (!convToDelete || deletingConv) return;
    setDeletingConv(true);
    try {
      const targetId = convToDelete.conversationId;
      await deleteConversationForUser({
        currentUid: user.uid,
        conversationId: targetId,
      });
      await clearConversationMessages(user.uid, targetId);
      setConversationMessages(targetId, []);
      if (activeConversationId === targetId) {
        setActiveConversationId(null);
      }
      setConvToDelete(null);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Failed to delete conversation.'
      );
    } finally {
      setDeletingConv(false);
    }
  };

  const handleRemoveContact = async (peer: PublicPreKeyBundle) => {
    await removeFriendContact({
      currentUid: user.uid,
      peerUid: peer.uid,
    });
    await deleteContactVerification(user.uid, peer.uid);
    setContactsMap((prev) => {
      const next = { ...prev };
      delete next[peer.uid];
      return next;
    });
    if (keyLookupResult?.uid === peer.uid) {
      setKeyRelationship({ kind: 'none' });
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeConversationId || !activePeer || activePeerBlocked) return;
    wsClient.send({
      type: 'typing:start',
      conversationId: activeConversationId,
      recipientId: activePeer.uid,
    });
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      wsClient.send({
        type: 'typing:stop',
        conversationId: activeConversationId,
        recipientId: activePeer.uid,
      });
    }, 1800);
  };

  const handleStageFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setSendError('Attachments must be 10 MB or smaller.');
      return;
    }
    setSendError(null);
    setAttachedFile(file);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identity || !activePeer || activePeerBlocked) return;
    const text = draft.trim();
    if (!text && !attachedFile) return;

    setSending(true);
    setUploadProgress(
      attachedFile ? { percent: 2, stage: 'encrypting' } : null
    );
    setSendError(null);
    const fileToSend = attachedFile;
    setDraft('');
    setAttachedFile(null);

    wsClient.send({
      type: 'typing:stop',
      conversationId: buildConversationId(user.uid, activePeer.uid),
      recipientId: activePeer.uid,
    });

    try {
      const sent = await sendEncryptedChatMessage({
        user,
        localIdentity: identity,
        peerUid: activePeer.uid,
        text,
        disappearingSeconds: activeConversation?.disappearingSeconds ?? 0,
        attachmentFile: fileToSend,
        onProgress: (percent, stage) => {
          setUploadProgress({ percent, stage });
        },
      });
      upsertMessage(sent.conversationId, sent);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Failed to send encrypted message.'
      );
      setDraft(text);
      if (fileToSend) setAttachedFile(fileToSend);
    } finally {
      setSending(false);
      setUploadProgress(null);
    }
  };

  const handleReact = async (messageId: string, emoji: string) => {
    if (!activeConversationId) return;
    const msg = activeMessages.find((m) => m.id === messageId);
    if (!msg) return;
    const nextReactions = { ...msg.reactions };
    if (nextReactions[user.uid] === emoji) {
      delete nextReactions[user.uid];
    } else {
      nextReactions[user.uid] = emoji;
    }
    const updated: StoredMessage = { ...msg, reactions: nextReactions };
    upsertMessage(activeConversationId, updated);
    await saveDecryptedMessage(user.uid, updated);
    await updateMessageReactions({
      conversationId: activeConversationId,
      messageId,
      reactions: nextReactions,
    });
  };

  const handleSetDisappearing = async (seconds: number) => {
    if (!activeConversationId) return;
    setShowTimerMenu(false);
    await updateConversationDisappearing(activeConversationId, seconds);
  };

  const visibleConversations = useMemo(() => {
    return conversations.filter(
      (conv) => !(conv.hiddenFor ?? []).includes(user.uid)
    );
  }, [conversations, user.uid]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleConversations
      .filter((conv) => {
        const peerUid = conv.participants.find((p) => p !== user.uid);
        const peer = directory.find((u) => u.uid === peerUid);
        const nickname = peerUid ? contactsMap[peerUid]?.nickname : undefined;
        if (!q || isExactNineDigitSearch) return true;
        return (
          nickname?.toLowerCase().includes(q) ||
          peer?.displayName.toLowerCase().includes(q) ||
          peer?.handle.toLowerCase().includes(q) ||
          peer?.uniqueKey?.includes(q)
        );
      })
      .sort((a, b) => {
        const aPeer = a.participants.find((p) => p !== user.uid) ?? '';
        const bPeer = b.participants.find((p) => p !== user.uid) ?? '';
        const aPinned = contactsMap[aPeer]?.pinned ? 1 : 0;
        const bPinned = contactsMap[bPeer]?.pinned ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return timestampToMs(b.lastMessageAt) - timestampToMs(a.lastMessageAt);
      });
  }, [
    visibleConversations,
    contactsMap,
    directory,
    searchQuery,
    isExactNineDigitSearch,
    user.uid,
  ]);

  // Accepted friends ONLY in Contacts tab
  const acceptedFriendBundles = useMemo(() => {
    return friends.map((f): PublicPreKeyBundle => {
      const hydrated = directory.find((u) => u.uid === f.uid);
      if (hydrated) return hydrated;
      return {
        uid: f.uid,
        displayName: f.displayName,
        handle: f.handle,
        photoUrl: f.photoUrl,
        uniqueKey: f.uniqueKey,
        ikDhPub: '',
        ikSignPub: '',
        spkPub: '',
        spkSig: '',
        spkId: 1,
      };
    });
  }, [friends, directory]);

  const filteredFriends = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return acceptedFriendBundles
      .filter((u) => {
        if (!q || isExactNineDigitSearch) return true;
        const nickname = contactsMap[u.uid]?.nickname;
        return (
          nickname?.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q) ||
          u.handle.toLowerCase().includes(q) ||
          u.uniqueKey?.includes(q)
        );
      })
      .sort((a, b) => {
        const aPinned = contactsMap[a.uid]?.pinned ? 1 : 0;
        const bPinned = contactsMap[b.uid]?.pinned ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        const aName = contactsMap[a.uid]?.nickname || a.displayName;
        const bName = contactsMap[b.uid]?.nickname || b.displayName;
        return aName.localeCompare(bName);
      });
  }, [acceptedFriendBundles, contactsMap, searchQuery, isExactNineDigitSearch]);

  const activeTimerLabel =
    DISAPPEARING_OPTIONS.find(
      (o) => o.seconds === (activeConversation?.disappearingSeconds ?? 0)
    )?.label ?? 'Off';

  const openSettingsTo = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setShowSettings(true);
  };

  const isPartialNumericSearch =
    compactSearchKey.length > 0 &&
    compactSearchKey.length < 9 &&
    /^[0-9]+$/.test(compactSearchKey);

  return (
    <div className="h-[100dvh] w-full flex overflow-hidden bg-[var(--cl-bg)] text-[var(--cl-text)]">
      {/* Sidebar (Thread List & Friends) */}
      <AnimatePresence initial={false}>
        {(sidebarOpen || !activeConversationId) && (
          <motion.aside
            initial={{ x: -24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -24, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`${
              activeConversationId ? 'hidden md:flex' : 'flex'
            } relative z-30 w-full md:w-[330px] lg:w-[350px] shrink-0 flex-col border-r border-[var(--cl-border)] bg-[var(--cl-surface)]`}
          >
            {/* Sidebar Header */}
            <div className="pt-safe px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[var(--cl-border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-[var(--cl-accent-link)] shrink-0" />
                <span className="font-display text-base font-bold tracking-tight truncate">
                  Cipherline
                </span>
              </div>
              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <NotificationBell
                  currentUid={user.uid}
                  notifications={notifications}
                  loading={notificationsLoading}
                  error={notificationsError}
                  onStartChatWithUid={handleStartChatWithUid}
                />
                <button
                  type="button"
                  onClick={() => setShowBackup(true)}
                  title="Encrypted backups"
                  aria-label="Encrypted backups"
                  className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)]"
                >
                  <KeyRound className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => openSettingsTo('profile')}
                  title="Profile, key, and settings"
                  aria-label="Profile, key, and settings"
                  className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)]"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Chats / Contacts Switcher + 9-Digit Key Discovery Search */}
            <div className="p-2.5 sm:p-3 border-b border-[var(--cl-border)] space-y-2">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)]">
                <button
                  type="button"
                  onClick={() => setSidebarTab('chats')}
                  className={`py-1.5 px-2.5 rounded-[var(--cl-radius-sm)] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors min-h-[40px] sm:min-h-[34px] ${
                    sidebarTab === 'chats'
                      ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] shadow-xs'
                      : 'text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Chats</span>
                  {visibleConversations.length > 0 && (
                    <span className="text-[11px] opacity-70 tabular-nums">
                      ({visibleConversations.length})
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab('contacts')}
                  className={`py-1.5 px-2.5 rounded-[var(--cl-radius-sm)] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors min-h-[40px] sm:min-h-[34px] ${
                    sidebarTab === 'contacts'
                      ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] shadow-xs'
                      : 'text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Contacts</span>
                  {friends.length > 0 && (
                    <span className="text-[11px] opacity-70 tabular-nums">
                      ({friends.length})
                    </span>
                  )}
                </button>
              </div>

              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[var(--cl-text-muted)] absolute left-3 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search or enter 9-digit key..."
                  className="cl-input w-full pl-9 pr-3 py-2 text-base sm:text-xs min-h-[44px] sm:min-h-[38px]"
                />
              </div>

              {/* 9-Digit Discovery Card */}
              {isExactNineDigitSearch && (
                <div className="p-3 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] space-y-2.5">
                  <div className="text-[11px] font-medium text-[var(--cl-text-muted)] uppercase tracking-wider">
                    9-Digit Key Lookup
                  </div>

                  {keyLookupLoading ? (
                    <div className="flex items-center gap-2 text-xs text-[var(--cl-text-muted)] py-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Searching key {compactSearchKey}...
                    </div>
                  ) : keyLookupError ? (
                    <div className="text-xs text-[var(--cl-danger)]">
                      {keyLookupError}
                    </div>
                  ) : keyLookupResult ? (
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={keyLookupResult.displayName}
                          photoUrl={keyLookupResult.photoUrl}
                          size="sm"
                          online={onlineUids.has(keyLookupResult.uid)}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--cl-text)] truncate">
                            {keyLookupResult.displayName}
                          </div>
                          <div className="text-[11px] text-[var(--cl-text-muted)] font-mono-tabular truncate">
                            Key: {keyLookupResult.uniqueKey}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {keyRelationship?.kind === 'self' ? (
                          <span className="text-[11px] text-[var(--cl-text-muted)] px-2 py-1">
                            Your key
                          </span>
                        ) : keyRelationship?.kind === 'friends' ? (
                          <button
                            type="button"
                            onClick={() => void startConversationWith(keyLookupResult)}
                            className="cl-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1 min-h-[34px]"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Chat
                          </button>
                        ) : keyRelationship?.kind === 'sent' ? (
                          <span className="text-[11px] font-medium text-[var(--cl-text-muted)] px-2.5 py-1.5 rounded-[var(--cl-radius-sm)] border border-[var(--cl-border)] inline-block">
                            Request Sent
                          </span>
                        ) : keyRelationship?.kind === 'received' ? (
                          <button
                            type="button"
                            disabled={keyActionBusy}
                            onClick={() =>
                              void handleAcceptFromSearch(
                                keyRelationship.request.id,
                                keyLookupResult
                              )
                            }
                            className="cl-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1 min-h-[34px] disabled:opacity-60"
                          >
                            {keyActionBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            Accept
                          </button>
                        ) : keyRelationship?.kind === 'rejected' ? (
                          <span className="text-[11px] text-[var(--cl-text-muted)] px-2">
                            Declined
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={keyActionBusy}
                            onClick={() =>
                              void handleSendFriendRequest(keyLookupResult)
                            }
                            className="cl-btn-primary px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5 min-h-[34px] disabled:opacity-60"
                          >
                            {keyActionBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <UserPlus className="w-3.5 h-3.5" />
                            )}
                            Add Friend
                          </button>
                        )}
                      </div>
                    </div>
                  ) : keyLookupDone ? (
                    <div className="flex items-start gap-2 text-xs text-[var(--cl-text-muted)] py-1">
                      <UserX className="w-4 h-4 shrink-0 mt-0.5 text-[var(--cl-danger)]" />
                      <div>
                        <div className="font-semibold text-[var(--cl-text)]">
                          User Not Found
                        </div>
                        <div className="text-[11px] mt-0.5">
                          No active account matches key {compactSearchKey}.
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {isPartialNumericSearch && (
                <div className="px-2 text-[11px] text-[var(--cl-text-muted)]">
                  Enter all 9 digits of a Private Unique Key to look up a user.
                </div>
              )}
            </div>

            {/* Thread List or Accepted Contacts List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {sidebarTab === 'contacts' ? (
                <div className="space-y-1">
                  {filteredFriends.length === 0 ? (
                    <div className="px-3 py-10 text-center text-xs text-[var(--cl-text-muted)] space-y-2.5">
                      <p className="font-medium text-[var(--cl-text)]">
                        {friends.length === 0
                          ? 'No friends added yet'
                          : 'No contacts match your search'}
                      </p>
                      <p className="leading-relaxed">
                        {friends.length === 0
                          ? 'Enter someone’s 9-digit Private Unique Key above to send a friend request, or check your notification bell for incoming requests.'
                          : 'Try another name, @handle, or enter a 9-digit Private Unique Key.'}
                      </p>
                      {identity?.uniqueKey && (
                        <button
                          type="button"
                          onClick={() => openSettingsTo('profile')}
                          className="cl-btn-secondary px-3 py-2 text-xs font-medium min-h-[38px]"
                        >
                          View My 9-Digit Key
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredFriends.map((peer) => {
                      const rec = contactsMap[peer.uid];
                      const displayLabel = getContactLabel(peer);
                      const isVerified = Boolean(
                        rec?.verified && rec.peerIkSignPub === peer.ikSignPub
                      );
                      return (
                        <div
                          key={peer.uid}
                          className="flex items-center gap-1.5 p-1.5 rounded-[var(--cl-radius-md)] hover:bg-[var(--cl-surface-alt)] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => void startConversationWith(peer)}
                            className="flex-1 min-w-0 flex items-center gap-3 p-1 text-left min-h-[48px]"
                          >
                            <Avatar
                              name={displayLabel}
                              photoUrl={peer.photoUrl}
                              online={onlineUids.has(peer.uid)}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium text-[var(--cl-text)] truncate">
                                  {displayLabel}
                                </span>
                                {rec?.pinned && (
                                  <Pin className="w-3 h-3 text-[var(--cl-accent-link)] shrink-0" />
                                )}
                                {isVerified && (
                                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--cl-success)] shrink-0" />
                                )}
                                {rec?.blocked && (
                                  <Ban className="w-3.5 h-3.5 text-[var(--cl-danger)] shrink-0" />
                                )}
                              </div>
                              <div className="text-xs text-[var(--cl-text-muted)] truncate font-mono-tabular">
                                @{peer.handle}
                                {peer.uniqueKey ? ` · ${peer.uniqueKey}` : ''}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setContactModalPeer(peer)}
                            title="Manage contact"
                            aria-label={`Manage ${displayLabel}`}
                            className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface)] shrink-0"
                          >
                            <SlidersHorizontal className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="px-4 py-12 text-center space-y-3">
                  <div className="w-11 h-11 mx-auto rounded-[var(--cl-radius-md)] bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-[var(--cl-text)]">
                      No conversations yet
                    </p>
                    <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                      Add a friend with their 9-digit key or open Contacts to
                      start an end-to-end encrypted chat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSidebarTab('contacts')}
                    className="cl-btn-primary px-4 py-2 text-xs font-medium min-h-[40px]"
                  >
                    Open Contacts
                  </button>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const peerUid = conv.participants.find((p) => p !== user.uid);
                  const peer = directory.find((u) => u.uid === peerUid);
                  const rec = peerUid ? contactsMap[peerUid] : undefined;
                  const displayLabel = getContactLabel(peer);
                  const isActive = conv.id === activeConversationId;
                  const threadMsgs = messagesByConv[conv.id] ?? [];
                  const lastMsg = threadMsgs[threadMsgs.length - 1];
                  const isPeerTyping = peerUid
                    ? Boolean(typingByConv[conv.id]?.[peerUid])
                    : false;

                  return (
                    <div
                      key={conv.id}
                      className={`group relative w-full flex items-center gap-1 rounded-[var(--cl-radius-md)] transition-colors ${
                        isActive
                          ? 'bg-[var(--cl-accent-soft)]'
                          : 'hover:bg-[var(--cl-surface-alt)]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="active-conv-bar"
                          className="absolute left-0 top-2 bottom-2 w-1 rounded-full bg-[var(--cl-accent)]"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveConversationId(conv.id)}
                        className="flex-1 min-w-0 flex items-center gap-3 p-2.5 text-left min-h-[60px]"
                      >
                        <Avatar
                          name={displayLabel}
                          photoUrl={peer?.photoUrl}
                          online={peerUid ? onlineUids.has(peerUid) : false}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <span className="text-sm font-semibold text-[var(--cl-text)] truncate">
                                {displayLabel}
                              </span>
                              {rec?.pinned && (
                                <Pin className="w-3 h-3 text-[var(--cl-accent-link)] shrink-0" />
                              )}
                              {rec?.blocked && (
                                <Ban className="w-3 h-3 text-[var(--cl-danger)] shrink-0" />
                              )}
                            </span>
                            {lastMsg && (
                              <span className="text-[11px] text-[var(--cl-text-muted)] tabular-nums shrink-0">
                                {new Date(lastMsg.createdAtMs).toLocaleTimeString(
                                  [],
                                  { hour: '2-digit', minute: '2-digit' }
                                )}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--cl-text-muted)] truncate mt-0.5">
                            {rec?.blocked
                              ? 'Contact blocked'
                              : isPeerTyping
                              ? 'Typing...'
                              : lastMsg
                              ? lastMsg.text ||
                                (lastMsg.attachment
                                  ? `Encrypted: ${lastMsg.attachment.fileName}`
                                  : 'Encrypted message')
                              : `@${peer?.handle ?? 'contact'} · Ready to message`}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConvToDelete({
                            conversationId: conv.id,
                            peerName: displayLabel,
                          });
                        }}
                        title="Delete conversation"
                        aria-label={`Delete conversation with ${displayLabel}`}
                        className="opacity-75 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity mr-1 sm:mr-1.5 min-h-[44px] min-w-[44px] md:min-h-[34px] md:min-w-[34px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-danger)] hover:bg-[var(--cl-surface)] shrink-0"
                      >
                        <Trash2 className="w-4 h-4 md:w-3.5 md:h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Profile Footer */}
            <div className="px-3 sm:px-4 py-2.5 sm:py-3 pb-safe sm:pb-3 border-t border-[var(--cl-border)] flex items-center justify-between gap-3 bg-[var(--cl-surface)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  name={identity?.displayName || user.displayName || 'Me'}
                  photoUrl={user.photoURL ?? undefined}
                  size="sm"
                  online
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--cl-text)] truncate">
                    {identity?.displayName || user.displayName}
                  </div>
                  <div className="text-[11px] text-[var(--cl-text-muted)] truncate font-mono-tabular">
                    {identity?.uniqueKey
                      ? `Key: ${identity.uniqueKey}`
                      : `@${identity?.handle}`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openSettingsTo('profile')}
                className="text-xs font-medium text-[var(--cl-accent-link)] hover:underline whitespace-nowrap min-h-[44px] sm:min-h-[36px] px-2 sm:px-1"
              >
                Customize
              </button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Main Conversation Canvas */}
      <main
        className={`${
          !activeConversationId ? 'hidden md:flex' : 'flex'
        } flex-1 flex-col min-w-0 bg-[var(--cl-bg)]`}
      >
        {activeConversationId && activePeer ? (
          <>
            {/* Conversation Top Bar */}
            <header className="pt-safe h-14 sm:h-16 px-2 sm:px-4 border-b border-[var(--cl-border)] bg-[var(--cl-surface)] flex items-center justify-between gap-1.5 sm:gap-3 shrink-0">
              <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConversationId(null)}
                  aria-label="Back to conversations"
                  className="md:hidden min-h-[44px] min-w-[40px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(!sidebarOpen)}
                  aria-label="Toggle sidebar"
                  className="hidden md:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)]"
                >
                  {sidebarOpen ? (
                    <PanelLeftClose className="w-4 h-4" />
                  ) : (
                    <PanelLeftOpen className="w-4 h-4" />
                  )}
                </button>
                <div className="hidden min-[380px]:inline-flex shrink-0">
                  <Avatar
                    name={getContactLabel(activePeer)}
                    photoUrl={activePeer.photoUrl}
                    size="sm"
                    online={onlineUids.has(activePeer.uid)}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <h1 className="font-display text-sm font-semibold text-[var(--cl-text)] truncate">
                      {getContactLabel(activePeer)}
                    </h1>
                    {peerVerified && (
                      <ShieldCheck
                        className="w-4 h-4 text-[var(--cl-success)] shrink-0"
                        aria-label="Safety number verified"
                      />
                    )}
                    {activePeerBlocked && (
                      <span className="text-[11px] font-medium text-[var(--cl-danger)]">
                        Blocked
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--cl-text-muted)] truncate">
                    {onlineUids.has(activePeer.uid) ? 'Online' : 'Offline'} · @
                    {activePeer.handle}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {/* Disappearing message timer */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowTimerMenu((v) => !v)}
                    title="Disappearing message timer"
                    className="cl-btn-secondary px-2 sm:px-2.5 py-2 text-[11px] sm:text-xs font-medium inline-flex items-center gap-1 sm:gap-1.5 min-h-[42px] sm:min-h-[38px] whitespace-nowrap"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{activeTimerLabel}</span>
                  </button>
                  <AnimatePresence>
                    {showTimerMenu && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 4 }}
                        transition={{ duration: 0.14 }}
                        className="absolute right-0 mt-2 w-40 cl-card p-1.5 z-40 space-y-0.5"
                      >
                        <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--cl-text-muted)]">
                          Disappearing timer
                        </div>
                        {DISAPPEARING_OPTIONS.map((opt) => (
                          <button
                            key={opt.seconds}
                            type="button"
                            onClick={() => void handleSetDisappearing(opt.seconds)}
                            className={`w-full text-left px-2.5 py-2 text-xs rounded-[var(--cl-radius-sm)] min-h-[40px] sm:min-h-[36px] ${
                              (activeConversation?.disappearingSeconds ?? 0) ===
                              opt.seconds
                                ? 'bg-[var(--cl-accent-soft)] text-[var(--cl-text)] font-medium'
                                : 'text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <button
                  type="button"
                  onClick={() => setShowSafety(true)}
                  title="Verify 60-digit safety number"
                  aria-label="Verify safety number"
                  className="cl-btn-secondary px-2 sm:px-2.5 py-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[42px] min-w-[38px] sm:min-h-[38px] whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Safety</span>
                </button>

                <button
                  type="button"
                  onClick={() => setContactModalPeer(activePeer)}
                  title="Contact details, nickname, pin, block, or remove"
                  aria-label="Contact details"
                  className="cl-btn-secondary px-2 sm:px-2.5 py-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 min-h-[42px] min-w-[38px] sm:min-h-[38px] whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Contact</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setConvToDelete({
                      conversationId: activeConversationId,
                      peerName: getContactLabel(activePeer),
                    })
                  }
                  title="Delete conversation"
                  aria-label="Delete conversation"
                  className="cl-btn-secondary px-2 sm:px-2.5 py-2 text-xs font-medium inline-flex items-center justify-center min-h-[42px] min-w-[38px] sm:min-h-[38px] sm:min-w-[38px] text-[var(--cl-text-muted)] hover:text-[var(--cl-danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </header>

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-3 sm:py-5 space-y-2.5 sm:space-y-3">
              <div className="max-w-3xl mx-auto space-y-3">
                <div className="text-center py-3">
                  <p className="text-xs text-[var(--cl-text-muted)] max-w-md mx-auto leading-relaxed">
                    Messages in this thread are encrypted on your device with
                    X3DH and the Double Ratchet protocol before leaving your
                    browser.
                  </p>
                </div>

                <AnimatePresence initial={false}>
                  {activeMessages.map((msg, idx) => {
                    const prev = idx > 0 ? activeMessages[idx - 1] : null;
                    const showDate =
                      !prev ||
                      new Date(prev.createdAtMs).toDateString() !==
                        new Date(msg.createdAtMs).toDateString();
                    return (
                      <div key={msg.id} className="space-y-3">
                        {showDate && (
                          <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            className="flex items-center justify-center py-2"
                          >
                            <span className="text-xs font-medium text-[var(--cl-text-muted)]">
                              {formatDateSeparator(msg.createdAtMs)}
                            </span>
                          </motion.div>
                        )}
                        <MessageBubble
                          message={msg}
                          isOwn={msg.senderId === user.uid}
                          user={user}
                          onReact={(id, emoji) => void handleReact(id, emoji)}
                          onPreviewImage={(src, name) =>
                            setLightbox({ src, name })
                          }
                        />
                      </div>
                    );
                  })}
                </AnimatePresence>

                {/* Real-time WebSocket 3-dot Typing Indicator */}
                <AnimatePresence>
                  {peerIsTyping && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      transition={{ duration: 0.16 }}
                      className="flex items-start"
                    >
                      <div className="cl-bubble-in px-4 py-3 inline-flex items-center gap-1.5">
                        {[0, 1, 2].map((dot) => (
                          <motion.span
                            key={dot}
                            animate={{ y: [0, -4, 0], opacity: [0.45, 1, 0.45] }}
                            transition={{
                              duration: 0.9,
                              repeat: Infinity,
                              delay: dot * 0.15,
                            }}
                            className="w-1.5 h-1.5 rounded-full bg-current"
                          />
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* Composer */}
            <footer className="px-2.5 sm:px-6 pt-2.5 sm:py-3.5 pb-safe sm:pb-3.5 border-t border-[var(--cl-border)] bg-[var(--cl-surface)] shrink-0">
              <div className="max-w-3xl mx-auto space-y-2">
                {activePeerBlocked ? (
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] text-xs">
                    <span className="inline-flex items-center gap-2 text-[var(--cl-text-muted)]">
                      <Ban className="w-4 h-4 text-[var(--cl-danger)] shrink-0" />
                      You blocked {getContactLabel(activePeer)}. Unblock to send
                      messages.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleUnblockActivePeer()}
                      className="cl-btn-secondary px-3 py-1.5 text-xs font-medium shrink-0"
                    >
                      Unblock
                    </button>
                  </div>
                ) : (
                  <>
                    {sendError && (
                      <div className="text-xs text-[var(--cl-danger)] flex items-center justify-between">
                        <span>{sendError}</span>
                        <button
                          type="button"
                          onClick={() => setSendError(null)}
                          className="underline"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    {uploadProgress && (
                      <div className="px-3 py-2 rounded-[var(--cl-radius-sm)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-[var(--cl-text-muted)]">
                          <span>
                            {uploadProgress.stage === 'encrypting'
                              ? 'Encrypting attachment with AES-256-GCM...'
                              : uploadProgress.stage === 'uploading'
                              ? 'Uploading encrypted payload...'
                              : 'Sending encrypted message...'}
                          </span>
                          <span className="font-mono-tabular">
                            {uploadProgress.percent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[var(--cl-border)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--cl-accent)] transition-all duration-150"
                            style={{ width: `${uploadProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {attachedFile && (
                      <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--cl-radius-sm)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] text-xs">
                        <div className="flex items-center gap-3 min-w-0">
                          {attachedPreviewUrl && (
                            <img
                              src={attachedPreviewUrl}
                              alt={attachedFile.name}
                              className="w-11 h-11 rounded-[var(--cl-radius-sm)] object-cover border border-[var(--cl-border)] shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium truncate">
                              {attachedFile.name}
                            </div>
                            <div className="text-[11px] text-[var(--cl-text-muted)] tabular-nums">
                              {(attachedFile.size / 1024).toFixed(1)} KB · Ready
                              to encrypt
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAttachedFile(null)}
                          aria-label="Remove attachment"
                          className="text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] p-1 shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={handleSendMessage}
                      className="flex items-center gap-1.5 sm:gap-2"
                    >
                      <label
                        title="Send encrypted image (max 10 MB)"
                        aria-label="Send encrypted image"
                        className="cl-btn-secondary min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <ImagePlus className="w-4 h-4" />
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            handleStageFile(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <label
                        title="Attach encrypted file (max 10 MB)"
                        aria-label="Attach encrypted file"
                        className="cl-btn-secondary min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <Paperclip className="w-4 h-4" />
                        <input
                          type="file"
                          className="hidden"
                          onChange={(e) => {
                            handleStageFile(e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <input
                        type="text"
                        value={draft}
                        onChange={(e) => handleDraftChange(e.target.value)}
                        onPaste={(e) => {
                          const pastedFile = e.clipboardData?.files?.[0];
                          if (pastedFile) {
                            e.preventDefault();
                            handleStageFile(pastedFile);
                          }
                        }}
                        placeholder={`Message ${getContactLabel(activePeer)}...`}
                        className="cl-input flex-1 min-w-0 px-3 sm:px-4 py-2 text-base sm:text-sm min-h-[44px]"
                      />

                      <button
                        type="submit"
                        disabled={sending || (!draft.trim() && !attachedFile)}
                        aria-label="Send encrypted message"
                        className="cl-btn-primary px-3 sm:px-4 py-2.5 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] shrink-0 disabled:opacity-50"
                      >
                        {sending ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        <span className="hidden sm:inline">Send</span>
                      </button>
                    </form>
                  </>
                )}
              </div>
            </footer>
          </>
        ) : (
          /* Desktop Empty State */
          <div className="flex-1 flex flex-col">
            <header className="h-16 px-5 border-b border-[var(--cl-border)] bg-[var(--cl-surface)] flex items-center justify-between">
              <div className="text-xs text-[var(--cl-text-muted)]">
                Select a thread or add a friend using their 9-digit key
              </div>
              <button
                type="button"
                onClick={() => openSettingsTo('appearance')}
                className="cl-btn-secondary px-3 py-2 text-xs font-medium min-h-[40px]"
              >
                Appearance: {theme.style}
              </button>
            </header>
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="max-w-md text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-[var(--cl-radius-lg)] bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] flex items-center justify-center">
                  <Lock className="w-6 h-6" />
                </div>
                <h2 className="font-display text-xl font-semibold text-[var(--cl-text)]">
                  End-to-End Encrypted Messaging
                </h2>
                <p className="text-sm text-[var(--cl-text-muted)] leading-relaxed">
                  Choose an accepted friend or enter a 9-digit Private Unique Key
                  in the sidebar to connect, exchange encrypted photos, and
                  verify safety numbers.
                </p>
                <div className="flex items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setSidebarTab('contacts')}
                    className="cl-btn-primary px-4 py-2.5 text-xs font-medium min-h-[44px]"
                  >
                    Browse Contacts
                  </button>
                  <button
                    type="button"
                    onClick={() => openSettingsTo('profile')}
                    className="cl-btn-secondary px-4 py-2.5 text-xs font-medium min-h-[44px]"
                  >
                    My 9-Digit Key
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      <SettingsModal
        open={showSettings}
        initialTab={settingsTab}
        onClose={() => setShowSettings(false)}
        user={user}
        onOpenBackup={() => setShowBackup(true)}
        onSignOut={() => void signOut(auth)}
      />

      <BackupModal
        open={showBackup}
        onClose={() => setShowBackup(false)}
        user={user}
      />

      {identity && activePeer && (
        <SafetyNumberModal
          open={showSafety}
          onClose={() => setShowSafety(false)}
          localIdentity={identity}
          peer={activePeer}
          onVerifiedChange={(verified) => {
            setPeerVerified(verified);
            void loadContactVerification(user.uid, activePeer.uid).then((rec) => {
              if (rec) handleContactUpdated(rec);
            });
          }}
        />
      )}

      {identity && contactModalPeer && (
        <ContactDetailsModal
          open={Boolean(contactModalPeer)}
          onClose={() => setContactModalPeer(null)}
          localIdentity={identity}
          peer={contactModalPeer}
          online={onlineUids.has(contactModalPeer.uid)}
          isFriend={friendUids.has(contactModalPeer.uid)}
          onOpenSafetyNumber={() => {
            void startConversationWith(contactModalPeer).then(() =>
              setShowSafety(true)
            );
          }}
          onContactUpdated={handleContactUpdated}
          onRemoveContact={handleRemoveContact}
        />
      )}

      {/* Delete Conversation Confirmation Modal */}
      <AnimatePresence>
        {convToDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!deletingConv) setConvToDelete(null);
            }}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 cl-scrim backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="cl-card w-full max-w-md rounded-b-none sm:rounded-[var(--cl-radius-lg)] p-5 sm:p-6 pb-safe sm:pb-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[var(--cl-text)]">
                    Delete Conversation?
                  </h2>
                  <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
                    This removes your conversation with{' '}
                    <span className="font-medium text-[var(--cl-text)]">
                      {convToDelete.peerName}
                    </span>{' '}
                    from your thread list and clears decrypted messages stored on
                    this device. It does not delete their account or their copy
                    of the conversation.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConvToDelete(null)}
                  disabled={deletingConv}
                  aria-label="Cancel conversation deletion"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConvToDelete(null)}
                  disabled={deletingConv}
                  className="cl-btn-secondary px-3.5 py-2 text-xs font-medium min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDeleteConversation()}
                  disabled={deletingConv}
                  className="cl-btn-danger px-4 py-2 text-xs font-medium inline-flex items-center gap-1.5 min-h-[40px]"
                >
                  {deletingConv && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {deletingConv ? 'Deleting...' : 'Delete Conversation'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ImageLightbox
        src={lightbox?.src ?? null}
        fileName={lightbox?.name ?? ''}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
