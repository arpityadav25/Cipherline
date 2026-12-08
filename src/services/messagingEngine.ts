import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import {
  decryptAttachmentBytes,
  encryptAttachmentFile,
} from '../crypto/attachments';
import {
  initReceiverRatchet,
  initSenderRatchet,
  ratchetDecrypt,
  ratchetEncrypt,
} from '../crypto/doubleRatchet';
import { computeSafetyNumber, randomBytes, randomId } from '../crypto/primitives';
import {
  createLocalIdentityBundle,
  x3dhInitiate,
  x3dhRespond,
} from '../crypto/x3dh';
import {
  loadContactVerification,
  loadConversationMessages,
  loadLocalIdentity,
  loadRatchetSession,
  saveContactVerification,
  saveDecryptedMessage,
  saveLocalIdentity,
  saveRatchetSession,
} from '../storage/encryptedDb';
import type {
  DecryptedAttachmentPointer,
  DoubleRatchetState,
  EncryptedMessageDoc,
  LocalIdentityBundle,
  PlaintextMessagePayload,
  StoredMessage,
} from '../shared/types';
import {
  buildConversationId,
  claimPeerOneTimePreKey,
  ensureConversation,
  fetchEncryptedBlobFallback,
  fetchPublicUserBundle,
  publishIdentityAndPreKeys,
  saveEncryptedBlobFallback,
  sendEncryptedMessageDoc,
  updateMessageStatus,
} from './firestoreService';
import { wsClient } from './wsClient';

const decryptedObjectUrlCache = new Map<string, string>();

function makeClientAttachmentId(): string {
  const bytes = randomBytes(12);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `att_${hex}`;
}

function uploadEncryptedBlobViaXhr(params: {
  token: string;
  attachmentId: string;
  encryptedBlob: Blob;
  onProgress?: (fraction: number) => void;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/attachments');
    xhr.setRequestHeader('Authorization', `Bearer ${params.token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('x-attachment-id', params.attachmentId);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        params.onProgress?.(Math.min(1, ev.loaded / ev.total));
      }
    };

    xhr.onload = () => {
      resolve(xhr.status >= 200 && xhr.status < 300);
    };
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    xhr.send(params.encryptedBlob);
  });
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (
    ts &&
    typeof ts === 'object' &&
    'seconds' in ts &&
    typeof (ts as { seconds: number }).seconds === 'number'
  ) {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return Date.now();
}

export async function initializeUserIdentityVault(
  user: User,
  customHandle?: string,
  customDisplayName?: string
): Promise<LocalIdentityBundle> {
  const existing = await loadLocalIdentity(user.uid);
  if (existing) {
    const uniqueKey = await publishIdentityAndPreKeys({
      uid: user.uid,
      email: user.email ?? '',
      photoUrl: user.photoURL ?? '',
      identity: existing,
    });
    if (existing.uniqueKey !== uniqueKey) {
      const updated = { ...existing, uniqueKey };
      await saveLocalIdentity(user.uid, updated);
      return updated;
    }
    return existing;
  }

  const baseHandle = (
    customHandle ||
    user.email?.split('@')[0] ||
    user.uid.slice(0, 8)
  )
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 32);

  const identity = await createLocalIdentityBundle({
    uid: user.uid,
    handle: baseHandle.length >= 2 ? baseHandle : `user_${user.uid.slice(0, 6)}`,
    displayName: (customDisplayName || user.displayName || baseHandle).slice(0, 80),
  });

  await saveLocalIdentity(user.uid, identity);
  const uniqueKey = await publishIdentityAndPreKeys({
    uid: user.uid,
    email: user.email ?? '',
    photoUrl: user.photoURL ?? '',
    identity,
  });

  const hydrated = { ...identity, uniqueKey };
  await saveLocalIdentity(user.uid, hydrated);
  return hydrated;
}

async function getOrEstablishSenderSession(params: {
  localIdentity: LocalIdentityBundle;
  conversationId: string;
  peerUid: string;
}): Promise<DoubleRatchetState> {
  const existing = await loadRatchetSession(
    params.localIdentity.uid,
    params.conversationId
  );
  if (existing) return existing;

  const peerBundle = await fetchPublicUserBundle(params.peerUid);
  if (!peerBundle) {
    throw new Error('Recipient has not published an encryption key bundle yet.');
  }

  const peerOpk = await claimPeerOneTimePreKey(params.peerUid);
  const { sharedSecret, x3dhHeader, peerSpkPubJwk, peerIkSignPubJwk } =
    await x3dhInitiate({
      localIdentity: params.localIdentity,
      peerBundle,
      peerOpk,
    });

  const safetyNumber = await computeSafetyNumber(
    params.localIdentity.ikSignPubJwk,
    peerIkSignPubJwk
  );
  const existingContact = await loadContactVerification(
    params.localIdentity.uid,
    params.peerUid
  );
  if (!existingContact || existingContact.peerIkSignPub !== peerBundle.ikSignPub) {
    await saveContactVerification(params.localIdentity.uid, {
      peerUid: params.peerUid,
      safetyNumber,
      verified: false,
      peerIkSignPub: peerBundle.ikSignPub,
      nickname: existingContact?.nickname,
      pinned: existingContact?.pinned,
      blocked: existingContact?.blocked,
    });
  }

  const ratchetState = await initSenderRatchet({
    conversationId: params.conversationId,
    peerUid: params.peerUid,
    peerIkSignPub: peerBundle.ikSignPub,
    sharedSecret,
    peerSpkPubJwk,
    x3dhHeader,
  });

  await saveRatchetSession(params.localIdentity.uid, ratchetState);
  return ratchetState;
}

export async function sendEncryptedChatMessage(params: {
  user: User;
  localIdentity: LocalIdentityBundle;
  peerUid: string;
  text: string;
  disappearingSeconds: number;
  attachmentFile?: File | null;
  onProgress?: (
    percent: number,
    stage: 'encrypting' | 'uploading' | 'sending'
  ) => void;
}): Promise<StoredMessage> {
  const conversationId = buildConversationId(params.user.uid, params.peerUid);
  await ensureConversation({
    currentUid: params.user.uid,
    peerUid: params.peerUid,
  });

  let attachmentPointer: DecryptedAttachmentPointer | undefined;
  if (params.attachmentFile) {
    params.onProgress?.(5, 'encrypting');
    const token = await params.user.getIdToken();
    const { encryptedBlob, encryptedBytes, pointerMeta } =
      await encryptAttachmentFile(params.attachmentFile);

    if (encryptedBytes.byteLength === 0) {
      throw new Error('Encrypted attachment is empty.');
    }

    const attachmentId = makeClientAttachmentId();
    params.onProgress?.(12, 'uploading');

    const serverUploadOk = await uploadEncryptedBlobViaXhr({
      token,
      attachmentId,
      encryptedBlob,
      onProgress: (frac) => {
        params.onProgress?.(Math.round(12 + frac * 43), 'uploading');
      },
    });

    let firestoreSaveOk = false;
    let firestoreError: string | null = null;
    try {
      await saveEncryptedBlobFallback({
        conversationId,
        blobId: attachmentId,
        senderId: params.user.uid,
        encryptedBytes,
        onProgress: (frac) => {
          params.onProgress?.(Math.round(55 + frac * 37), 'uploading');
        },
      });
      firestoreSaveOk = true;
    } catch (err) {
      firestoreError =
        err instanceof Error ? err.message : 'Persistent encrypted storage failed.';
    }

    if (!serverUploadOk && !firestoreSaveOk) {
      throw new Error(firestoreError || 'Failed to upload encrypted attachment.');
    }

    attachmentPointer = {
      ...pointerMeta,
      attachmentId,
      conversationId,
    };
  }

  params.onProgress?.(94, 'sending');
  const nowMs = Date.now();
  const payload: PlaintextMessagePayload = {
    kind: attachmentPointer ? 'attachment' : 'text',
    text: params.text,
    ...(attachmentPointer ? { attachment: attachmentPointer } : {}),
    sentAtMs: nowMs,
  };

  const session = await getOrEstablishSenderSession({
    localIdentity: params.localIdentity,
    conversationId,
    peerUid: params.peerUid,
  });

  const { nextState, header, ivB64, ciphertextB64 } = await ratchetEncrypt({
    state: session,
    senderId: params.user.uid,
    plaintext: JSON.stringify(payload),
  });

  await saveRatchetSession(params.user.uid, nextState);

  const messageId = randomId('msg');
  const expiresAtMs =
    params.disappearingSeconds > 0
      ? nowMs + params.disappearingSeconds * 1000
      : 0;

  const localStored: StoredMessage = {
    id: messageId,
    conversationId,
    senderId: params.user.uid,
    recipientId: params.peerUid,
    kind: payload.kind,
    text: payload.text,
    attachment: payload.attachment,
    status: 'sent',
    disappearingSeconds: params.disappearingSeconds,
    expiresAtMs,
    reactions: {},
    createdAtMs: nowMs,
    verifiedSignature: true,
  };

  // Persist sender's own decrypted message in encrypted IndexedDB vault
  await saveDecryptedMessage(params.user.uid, localStored);

  await sendEncryptedMessageDoc({
    conversationId,
    messageId,
    senderId: params.user.uid,
    recipientId: params.peerUid,
    ciphertextB64,
    ivB64,
    header,
    disappearingSeconds: params.disappearingSeconds,
    expiresAtMs,
  });

  wsClient.send({
    type: 'message:notify',
    conversationId,
    recipientId: params.peerUid,
    messageId,
  });

  params.onProgress?.(100, 'sending');
  return localStored;
}

export async function processIncomingEncryptedMessage(params: {
  localIdentity: LocalIdentityBundle;
  doc: EncryptedMessageDoc;
  isActiveConversation: boolean;
}): Promise<StoredMessage> {
  const { localIdentity, doc } = params;
  const uid = localIdentity.uid;

  // Check if already decrypted and cached locally in IndexedDB
  const cachedList = await loadConversationMessages(uid, doc.conversationId);
  const alreadyCached = cachedList.find((m) => m.id === doc.id);
  if (alreadyCached) {
    // Sync status / reactions updates without re-ratcheting!
    const updated: StoredMessage = {
      ...alreadyCached,
      status: doc.status,
      reactions: doc.reactions ?? alreadyCached.reactions,
    };
    if (
      updated.status !== alreadyCached.status ||
      JSON.stringify(updated.reactions) !== JSON.stringify(alreadyCached.reactions)
    ) {
      await saveDecryptedMessage(uid, updated);
    }
    return updated;
  }

  // If I am the sender (e.g., new browser session without cache), we cannot decrypt outbound ratchet ciphertext without backup
  if (doc.senderId === uid) {
    return {
      id: doc.id,
      conversationId: doc.conversationId,
      senderId: doc.senderId,
      recipientId: doc.recipientId,
      kind: 'text',
      text: 'Encrypted on another session — restore an Argon2id backup to view sent history.',
      status: doc.status,
      disappearingSeconds: doc.disappearingSeconds,
      expiresAtMs: doc.expiresAtMs,
      reactions: doc.reactions ?? {},
      createdAtMs: toMillis(doc.createdAt),
      decryptionError: 'Sent from another device or cleared vault',
    };
  }

  try {
    let session = await loadRatchetSession(uid, doc.conversationId);

    if (!session) {
      if (!doc.header.x3dh) {
        throw new Error('Missing X3DH handshake header for initial message.');
      }
      const { sharedSecret, peerIkSignPubJwk } = await x3dhRespond({
        localIdentity,
        x3dhHeader: doc.header.x3dh,
      });

      const safetyNumber = await computeSafetyNumber(
        localIdentity.ikSignPubJwk,
        peerIkSignPubJwk
      );
      const existingContact = await loadContactVerification(uid, doc.senderId);
      await saveContactVerification(uid, {
        peerUid: doc.senderId,
        safetyNumber,
        verified: Boolean(
          existingContact?.verified &&
            existingContact.peerIkSignPub === doc.header.x3dh.ikSignPub
        ),
        verifiedAtMs:
          existingContact?.peerIkSignPub === doc.header.x3dh.ikSignPub
            ? existingContact.verifiedAtMs
            : undefined,
        peerIkSignPub: doc.header.x3dh.ikSignPub,
        nickname: existingContact?.nickname,
        pinned: existingContact?.pinned,
        blocked: existingContact?.blocked,
      });

      session = await initReceiverRatchet({
        conversationId: doc.conversationId,
        peerUid: doc.senderId,
        peerIkSignPub: doc.header.x3dh.ikSignPub,
        sharedSecret,
        localSpkPubJwk: localIdentity.spkPubJwk,
        localSpkPrivJwk: localIdentity.spkPrivJwk,
      });
    }

    const { nextState, plaintext } = await ratchetDecrypt({
      state: session,
      senderId: doc.senderId,
      header: doc.header,
      ivB64: doc.ivB64,
      ciphertextB64: doc.ciphertextB64,
    });

    await saveRatchetSession(uid, nextState);

    const parsed = JSON.parse(plaintext) as PlaintextMessagePayload;
    const nextStatus = params.isActiveConversation ? 'read' : 'delivered';

    if (doc.status !== nextStatus && doc.status !== 'read') {
      void updateMessageStatus({
        conversationId: doc.conversationId,
        messageId: doc.id,
        status: nextStatus,
      });
      wsClient.send({
        type: 'receipt:update',
        conversationId: doc.conversationId,
        recipientId: doc.senderId,
        messageId: doc.id,
        status: nextStatus,
      });
    }

    const stored: StoredMessage = {
      id: doc.id,
      conversationId: doc.conversationId,
      senderId: doc.senderId,
      recipientId: doc.recipientId,
      kind: parsed.kind,
      text: parsed.text,
      attachment: parsed.attachment,
      status: doc.status === 'read' ? 'read' : nextStatus,
      disappearingSeconds: doc.disappearingSeconds,
      expiresAtMs: doc.expiresAtMs,
      reactions: doc.reactions ?? {},
      createdAtMs: parsed.sentAtMs || toMillis(doc.createdAt),
      verifiedSignature: true,
    };

    await saveDecryptedMessage(uid, stored);
    return stored;
  } catch (err) {
    return {
      id: doc.id,
      conversationId: doc.conversationId,
      senderId: doc.senderId,
      recipientId: doc.recipientId,
      kind: 'text',
      text: 'Unable to decrypt message with current session key.',
      status: doc.status,
      disappearingSeconds: doc.disappearingSeconds,
      expiresAtMs: doc.expiresAtMs,
      reactions: doc.reactions ?? {},
      createdAtMs: toMillis(doc.createdAt),
      decryptionError: err instanceof Error ? err.message : 'Decryption failed',
    };
  }
}

export async function downloadAndDecryptAttachment(params: {
  user: User;
  pointer: DecryptedAttachmentPointer;
  conversationId?: string;
  forceRetry?: boolean;
}): Promise<string> {
  const cacheKey = `${params.pointer.attachmentId}:${params.pointer.sha256B64}`;
  if (params.forceRetry) {
    const prev = decryptedObjectUrlCache.get(cacheKey);
    if (prev) {
      URL.revokeObjectURL(prev);
      decryptedObjectUrlCache.delete(cacheKey);
    }
  } else {
    const cached = decryptedObjectUrlCache.get(cacheKey);
    if (cached) return cached;
  }

  let plainBlob: Blob | null = null;
  let serverError: string | null = null;
  let decryptError: string | null = null;

  // 1. Primary path: low-latency Express attachment cache
  try {
    const token = await params.user.getIdToken();
    const res = await fetch(`/api/attachments/${params.pointer.attachmentId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.ok) {
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > 0) {
        try {
          const candidate = await decryptAttachmentBytes({
            encryptedBytes: buf,
            pointer: params.pointer,
          });
          if (candidate.size > 0) {
            plainBlob = candidate;
          }
        } catch (err) {
          decryptError =
            err instanceof Error ? err.message : 'Attachment decryption failed.';
        }
      } else {
        serverError = 'Empty server payload';
      }
    } else {
      serverError = `HTTP ${res.status}`;
    }
  } catch (err) {
    serverError = err instanceof Error ? err.message : 'Network error';
  }

  // 2. Persistent encrypted path: Firestore inline or chunked blob store
  const targetConvId = params.pointer.conversationId || params.conversationId;
  if (!plainBlob && targetConvId) {
    try {
      const fallbackBytes = await fetchEncryptedBlobFallback({
        conversationId: targetConvId,
        blobId: params.pointer.attachmentId,
      });
      if (fallbackBytes && fallbackBytes.byteLength > 0) {
        const candidate = await decryptAttachmentBytes({
          encryptedBytes: fallbackBytes,
          pointer: params.pointer,
        });
        if (candidate.size > 0) {
          plainBlob = candidate;
          decryptError = null;
        }
      }
    } catch (err) {
      decryptError =
        err instanceof Error ? err.message : 'Persistent decryption failed.';
    }
  }

  if (!plainBlob) {
    throw new Error(
      decryptError ||
        (serverError
          ? `Failed to retrieve encrypted attachment (${serverError}).`
          : 'Encrypted attachment could not be retrieved.')
    );
  }

  const objectUrl = URL.createObjectURL(plainBlob);
  decryptedObjectUrlCache.set(cacheKey, objectUrl);
  return objectUrl;
}

