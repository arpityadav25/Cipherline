import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  b64ToBytes,
  bytesToB64,
  canonicalJwkString,
  concatBytes,
} from '../crypto/primitives';
import {
  OperationType,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import type {
  AppNotificationDoc,
  ConversationDoc,
  EncryptedBackupEnvelope,
  EncryptedMessageDoc,
  FriendRecord,
  FriendRequestDoc,
  LocalIdentityBundle,
  OneTimePreKeyRecord,
  PublicPreKeyBundle,
} from '../shared/types';
import { wsClient } from './wsClient';

const INLINE_BLOB_MAX_BYTES = 550_000;
const CHUNK_RAW_BYTES = 450_000;

export function buildConversationId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('__');
}

export function buildPairId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('__');
}

/**
 * Generates a cryptographically secure, uniformly distributed 9-digit numeric string.
 * Uses rejection sampling so modulo reduction introduces zero bias.
 */
export function generateRandomNineDigitKey(): string {
  const buf = new Uint32Array(1);
  const maxValid = 4_000_000_000; // exact multiple of 1_000_000_000 within 2^32
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxValid) {
      return String(buf[0] % 1_000_000_000).padStart(9, '0');
    }
  }
}

export function isValidNineDigitKey(key: string): boolean {
  return /^[0-9]{9}$/.test(key);
}

/**
 * Ensures the user has a globally unique 9-digit key claimed in /userKeys/{key}
 * and reflected on /usersPublic/{uid}.uniqueKey. Handles collisions automatically.
 */
export async function ensureUserUniqueKey(uid: string): Promise<string> {
  const pubPath = `usersPublic/${uid}`;
  try {
    const pubRef = doc(db, 'usersPublic', uid);
    const pubSnap = await getDoc(pubRef);
    const existingPub = pubSnap.exists()
      ? (pubSnap.data() as PublicPreKeyBundle)
      : null;

    if (existingPub?.uniqueKey && isValidNineDigitKey(existingPub.uniqueKey)) {
      const keySnap = await getDoc(doc(db, 'userKeys', existingPub.uniqueKey));
      if (
        keySnap.exists() &&
        (keySnap.data() as { uid?: string }).uid === uid
      ) {
        return existingPub.uniqueKey;
      }
    }

    const maxAttempts = 12;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidate = generateRandomNineDigitKey();
      try {
        const assigned = await runTransaction(db, async (tx) => {
          const freshPub = await tx.get(pubRef);
          if (!freshPub.exists()) {
            throw new Error('Public profile must exist before claiming a unique key.');
          }
          const freshData = freshPub.data() as PublicPreKeyBundle;
          if (freshData.uniqueKey && isValidNineDigitKey(freshData.uniqueKey)) {
            const existingKeyRef = doc(db, 'userKeys', freshData.uniqueKey);
            const existingKeySnap = await tx.get(existingKeyRef);
            if (
              existingKeySnap.exists() &&
              (existingKeySnap.data() as { uid?: string }).uid === uid
            ) {
              return freshData.uniqueKey;
            }
          }

          const newKeyRef = doc(db, 'userKeys', candidate);
          const newKeySnap = await tx.get(newKeyRef);
          if (newKeySnap.exists()) {
            throw new Error('KEY_COLLISION');
          }

          tx.set(newKeyRef, {
            key: candidate,
            uid,
            createdAt: serverTimestamp(),
          });
          tx.update(pubRef, {
            uniqueKey: candidate,
            updatedAt: serverTimestamp(),
          });
          return candidate;
        });
        return assigned;
      } catch (err) {
        if (err instanceof Error && err.message === 'KEY_COLLISION') {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Unable to allocate a unique 9-digit key after retries.');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, pubPath);
  }
}

/**
 * Atomically regenerates a user's 9-digit unique discovery key.
 * Old key is deleted and new key is claimed in the same Firestore transaction
 * so there is never a window without a valid key and the old key immediately stops resolving.
 */
export async function regenerateUserUniqueKey(uid: string): Promise<string> {
  const pubPath = `usersPublic/${uid}`;
  try {
    const pubRef = doc(db, 'usersPublic', uid);
    const maxAttempts = 12;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidate = generateRandomNineDigitKey();
      try {
        const nextKey = await runTransaction(db, async (tx) => {
          const pubSnap = await tx.get(pubRef);
          if (!pubSnap.exists()) {
            throw new Error('Public profile not found.');
          }
          const pubData = pubSnap.data() as PublicPreKeyBundle;
          const oldKey = pubData.uniqueKey;

          if (oldKey && oldKey === candidate) {
            throw new Error('KEY_COLLISION');
          }

          const newKeyRef = doc(db, 'userKeys', candidate);
          const newKeySnap = await tx.get(newKeyRef);
          if (newKeySnap.exists()) {
            throw new Error('KEY_COLLISION');
          }

          let oldKeyRefToDelete: ReturnType<typeof doc> | null = null;
          if (oldKey && isValidNineDigitKey(oldKey)) {
            const oldRef = doc(db, 'userKeys', oldKey);
            const oldSnap = await tx.get(oldRef);
            if (
              oldSnap.exists() &&
              (oldSnap.data() as { uid?: string }).uid === uid
            ) {
              oldKeyRefToDelete = oldRef;
            }
          }

          tx.set(newKeyRef, {
            key: candidate,
            uid,
            createdAt: serverTimestamp(),
          });
          tx.update(pubRef, {
            uniqueKey: candidate,
            updatedAt: serverTimestamp(),
          });
          if (oldKeyRefToDelete) {
            tx.delete(oldKeyRefToDelete);
          }

          return candidate;
        });
        return nextKey;
      } catch (err) {
        if (err instanceof Error && err.message === 'KEY_COLLISION') {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Unable to regenerate unique key due to repeated collisions.');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, pubPath);
  }
}

export async function lookupUserByUniqueKey(
  rawKey: string
): Promise<PublicPreKeyBundle | null> {
  const key = rawKey.replace(/\s+/g, '');
  if (!isValidNineDigitKey(key)) return null;

  const keyPath = `userKeys/${key}`;
  try {
    const keySnap = await getDoc(doc(db, 'userKeys', key));
    if (!keySnap.exists()) return null;
    const { uid } = keySnap.data() as { uid: string };
    if (!uid) return null;

    const pubBundle = await fetchPublicUserBundle(uid);
    if (!pubBundle || pubBundle.uniqueKey !== key) {
      return null;
    }
    return pubBundle;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, keyPath);
  }
}

export async function publishIdentityAndPreKeys(params: {
  uid: string;
  email: string;
  photoUrl: string;
  identity: LocalIdentityBundle;
}): Promise<string> {
  const { uid, email, photoUrl, identity } = params;

  // 1. Private PII document (strictly owner-only)
  const privPath = `users/${uid}/private/profile`;
  try {
    const existingPriv = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (existingPriv.exists()) {
      await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
        email,
        displayName: identity.displayName,
        photoUrl,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid, 'private', 'profile'), {
        uid,
        email,
        displayName: identity.displayName,
        photoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privPath);
  }

  // 2. Public PreKey Bundle (Zero PII) — preserve existing uniqueKey if present
  const pubPath = `usersPublic/${uid}`;
  let currentUniqueKey = identity.uniqueKey;
  try {
    const existingPub = await getDoc(doc(db, 'usersPublic', uid));
    const existingData = existingPub.exists()
      ? (existingPub.data() as PublicPreKeyBundle)
      : null;

    if (existingData?.uniqueKey && isValidNineDigitKey(existingData.uniqueKey)) {
      currentUniqueKey = existingData.uniqueKey;
    }

    const payload: Record<string, unknown> = {
      uid,
      displayName: identity.displayName,
      handle: identity.handle,
      photoUrl,
      ikDhPub: canonicalJwkString(identity.ikDhPubJwk),
      ikSignPub: canonicalJwkString(identity.ikSignPubJwk),
      spkPub: canonicalJwkString(identity.spkPubJwk),
      spkSig: identity.spkSigB64,
      spkId: identity.spkId,
      updatedAt: serverTimestamp(),
    };
    if (currentUniqueKey && isValidNineDigitKey(currentUniqueKey)) {
      payload.uniqueKey = currentUniqueKey;
    }

    if (existingPub.exists()) {
      await updateDoc(doc(db, 'usersPublic', uid), payload);
    } else {
      await setDoc(doc(db, 'usersPublic', uid), {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, pubPath);
  }

  // 3. Ensure user holds a claimed 9-digit key in /userKeys
  const ensuredKey = await ensureUserUniqueKey(uid);

  // 4. One-Time PreKeys batch (create only missing OPKs)
  const opkEntries = Object.values(identity.opks);
  if (opkEntries.length > 0) {
    const opkPath = `usersPublic/${uid}/opks`;
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, 'usersPublic', uid, 'opks'),
          where('ownerUid', '==', uid),
          limit(25)
        )
      );
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));
      const missingOpks = opkEntries.filter((opk) => !existingIds.has(opk.opkId));

      if (missingOpks.length > 0) {
        const batch = writeBatch(db);
        for (const opk of missingOpks) {
          batch.set(doc(db, 'usersPublic', uid, 'opks', opk.opkId), {
            opkId: opk.opkId,
            ownerUid: uid,
            pub: canonicalJwkString(opk.pubJwk),
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, opkPath);
    }
  }

  return ensuredKey;
}

export async function fetchPublicUserBundle(
  uid: string
): Promise<PublicPreKeyBundle | null> {
  const path = `usersPublic/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'usersPublic', uid));
    return snap.exists() ? (snap.data() as PublicPreKeyBundle) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchUserFriends(uid: string): Promise<FriendRecord[]> {
  const path = `users/${uid}/friends`;
  try {
    const q = query(
      collection(db, 'users', uid, 'friends'),
      where('ownerUid', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FriendRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export type RelationshipStatus =
  | { kind: 'self' }
  | { kind: 'friends' }
  | { kind: 'sent'; request: FriendRequestDoc }
  | { kind: 'received'; request: FriendRequestDoc }
  | { kind: 'rejected'; request: FriendRequestDoc }
  | { kind: 'none' };

export async function getRelationshipStatus(
  currentUid: string,
  peerUid: string
): Promise<RelationshipStatus> {
  if (currentUid === peerUid) return { kind: 'self' };
  const pairId = buildPairId(currentUid, peerUid);
  try {
    const [friendSnap, reqSnap] = await Promise.all([
      getDoc(doc(db, 'users', currentUid, 'friends', peerUid)),
      getDoc(doc(db, 'friendRequests', pairId)),
    ]);
    if (friendSnap.exists()) return { kind: 'friends' };
    if (!reqSnap.exists()) return { kind: 'none' };
    const req = reqSnap.data() as FriendRequestDoc;
    if (req.status === 'accepted') return { kind: 'friends' };
    if (req.status === 'rejected') return { kind: 'rejected', request: req };
    if (req.fromUid === currentUid) return { kind: 'sent', request: req };
    return { kind: 'received', request: req };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `friendRequests/${pairId}`);
  }
}

export async function sendFriendRequest(params: {
  fromUid: string;
  targetPeer: PublicPreKeyBundle;
}): Promise<FriendRequestDoc> {
  const { fromUid, targetPeer } = params;
  if (fromUid === targetPeer.uid) {
    throw new Error('You cannot send a friend request to yourself.');
  }

  const pairId = buildPairId(fromUid, targetPeer.uid);
  const path = `friendRequests/${pairId}`;

  try {
    const created = await runTransaction(db, async (tx) => {
      const friendRef = doc(db, 'users', fromUid, 'friends', targetPeer.uid);
      const reqRef = doc(db, 'friendRequests', pairId);
      const fromPubRef = doc(db, 'usersPublic', fromUid);
      const toPubRef = doc(db, 'usersPublic', targetPeer.uid);

      const [friendSnap, reqSnap, fromPubSnap, toPubSnap] = await Promise.all([
        tx.get(friendRef),
        tx.get(reqRef),
        tx.get(fromPubRef),
        tx.get(toPubRef),
      ]);

      if (friendSnap.exists()) {
        throw new Error('You are already friends with this user.');
      }
      if (reqSnap.exists()) {
        const existing = reqSnap.data() as FriendRequestDoc;
        if (existing.status === 'pending') {
          throw new Error(
            existing.fromUid === fromUid
              ? 'Friend request already sent.'
              : 'This user already sent you a friend request. Check your notifications.'
          );
        }
        if (existing.status === 'accepted') {
          throw new Error('You are already friends with this user.');
        }
        throw new Error('A previous friend request already exists.');
      }

      if (!fromPubSnap.exists() || !toPubSnap.exists()) {
        throw new Error('User profile not found.');
      }

      const fromPub = fromPubSnap.data() as PublicPreKeyBundle;
      const toPub = toPubSnap.data() as PublicPreKeyBundle;
      if (!fromPub.uniqueKey || !toPub.uniqueKey) {
        throw new Error('Both accounts must have active 9-digit keys.');
      }

      const participants = [fromUid, targetPeer.uid].sort() as [string, string];
      const payload: FriendRequestDoc = {
        id: pairId,
        fromUid,
        toUid: targetPeer.uid,
        participants,
        fromName: fromPub.displayName,
        fromPhotoUrl: fromPub.photoUrl ?? '',
        fromUniqueKey: fromPub.uniqueKey,
        toName: toPub.displayName,
        toPhotoUrl: toPub.photoUrl ?? '',
        toUniqueKey: toPub.uniqueKey,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const notifId = `req_${pairId}`;
      const notifRef = doc(db, 'users', targetPeer.uid, 'notifications', notifId);

      tx.set(reqRef, payload);
      tx.set(notifRef, {
        id: notifId,
        ownerUid: targetPeer.uid,
        type: 'friend_request',
        requestId: pairId,
        actorUid: fromUid,
        actorName: fromPub.displayName,
        actorPhotoUrl: fromPub.photoUrl ?? '',
        actorUniqueKey: fromPub.uniqueKey,
        status: 'pending',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return payload;
    });

    wsClient.send({
      type: 'notification:ping',
      recipientId: targetPeer.uid,
      kind: 'friend_request',
    });

    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function respondToFriendRequest(params: {
  currentUid: string;
  requestId: string;
  decision: 'accepted' | 'rejected';
}): Promise<FriendRequestDoc> {
  const { currentUid, requestId, decision } = params;
  const path = `friendRequests/${requestId}`;

  try {
    const updated = await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'friendRequests', requestId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error('Friend request was not found.');
      }
      const reqData = reqSnap.data() as FriendRequestDoc;
      if (reqData.toUid !== currentUid) {
        throw new Error('Only the recipient can respond to this request.');
      }
      if (reqData.status !== 'pending') {
        throw new Error(`This request was already ${reqData.status}.`);
      }

      const [fromPubSnap, toPubSnap, recNotifSnap] = await Promise.all([
        tx.get(doc(db, 'usersPublic', reqData.fromUid)),
        tx.get(doc(db, 'usersPublic', reqData.toUid)),
        tx.get(doc(db, 'users', currentUid, 'notifications', `req_${requestId}`)),
      ]);

      tx.update(reqRef, {
        status: decision,
        updatedAt: serverTimestamp(),
      });

      if (recNotifSnap.exists()) {
        tx.update(recNotifSnap.ref, {
          status: decision,
          read: true,
          updatedAt: serverTimestamp(),
        });
      }

      if (decision === 'accepted') {
        const fromPub = fromPubSnap.exists()
          ? (fromPubSnap.data() as PublicPreKeyBundle)
          : null;
        const toPub = toPubSnap.exists()
          ? (toPubSnap.data() as PublicPreKeyBundle)
          : null;

        tx.set(doc(db, 'users', currentUid, 'friends', reqData.fromUid), {
          uid: reqData.fromUid,
          ownerUid: currentUid,
          displayName: fromPub?.displayName ?? reqData.fromName,
          handle: fromPub?.handle ?? `user_${reqData.fromUid.slice(0, 6)}`,
          photoUrl: fromPub?.photoUrl ?? reqData.fromPhotoUrl ?? '',
          uniqueKey: fromPub?.uniqueKey ?? reqData.fromUniqueKey ?? '',
          requestId,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'users', reqData.fromUid, 'friends', currentUid), {
          uid: currentUid,
          ownerUid: reqData.fromUid,
          displayName: toPub?.displayName ?? reqData.toName,
          handle: toPub?.handle ?? `user_${currentUid.slice(0, 6)}`,
          photoUrl: toPub?.photoUrl ?? reqData.toPhotoUrl ?? '',
          uniqueKey: toPub?.uniqueKey ?? reqData.toUniqueKey ?? '',
          requestId,
          createdAt: serverTimestamp(),
        });

        const accNotifId = `acc_${requestId}`;
        tx.set(doc(db, 'users', reqData.fromUid, 'notifications', accNotifId), {
          id: accNotifId,
          ownerUid: reqData.fromUid,
          type: 'friend_accepted',
          requestId,
          actorUid: currentUid,
          actorName: toPub?.displayName ?? reqData.toName,
          actorPhotoUrl: toPub?.photoUrl ?? reqData.toPhotoUrl ?? '',
          actorUniqueKey: toPub?.uniqueKey ?? reqData.toUniqueKey ?? '',
          status: 'info',
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      return { ...reqData, status: decision };
    });

    if (decision === 'accepted') {
      wsClient.send({
        type: 'notification:ping',
        recipientId: updated.fromUid,
        kind: 'friend_accepted',
      });
    }

    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markNotificationRead(
  uid: string,
  notifId: string
): Promise<void> {
  const path = `users/${uid}/notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notifId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(
  uid: string,
  notifications: AppNotificationDoc[]
): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;
  const path = `users/${uid}/notifications`;
  try {
    const batch = writeBatch(db);
    for (const item of unread) {
      batch.update(doc(db, 'users', uid, 'notifications', item.id), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function dismissNotification(
  uid: string,
  notifId: string
): Promise<void> {
  const path = `users/${uid}/notifications/${notifId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notifications', notifId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function claimPeerOneTimePreKey(
  peerUid: string
): Promise<OneTimePreKeyRecord | null> {
  const path = `usersPublic/${peerUid}/opks`;
  try {
    const q = query(
      collection(db, 'usersPublic', peerUid, 'opks'),
      where('ownerUid', '==', peerUid),
      limit(1)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const docSnap = snap.docs[0];
    const data = docSnap.data() as OneTimePreKeyRecord;
    await deleteDoc(doc(db, 'usersPublic', peerUid, 'opks', docSnap.id));
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function ensureConversation(params: {
  currentUid: string;
  peerUid: string;
}): Promise<ConversationDoc> {
  const conversationId = buildConversationId(params.currentUid, params.peerUid);
  const path = `conversations/${conversationId}`;
  try {
    const ref = doc(db, 'conversations', conversationId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const data = existing.data() as ConversationDoc;
      if (data.hiddenFor?.includes(params.currentUid)) {
        const nextHidden = data.hiddenFor.filter((id) => id !== params.currentUid);
        await updateDoc(ref, {
          hiddenFor: nextHidden,
          updatedAt: serverTimestamp(),
        });
        return { ...data, hiddenFor: nextHidden };
      }
      return data;
    }
    const sorted = [params.currentUid, params.peerUid].sort() as [string, string];
    const newConv = {
      id: conversationId,
      participants: sorted,
      createdBy: params.currentUid,
      disappearingSeconds: 0,
      hiddenFor: [],
      clearedAtMsByUid: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastMessageAt: serverTimestamp(),
    };
    await setDoc(ref, newConv);
    const created = await getDoc(ref);
    return created.data() as ConversationDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteConversationForUser(params: {
  currentUid: string;
  conversationId: string;
}): Promise<void> {
  const path = `conversations/${params.conversationId}`;
  try {
    const ref = doc(db, 'conversations', params.conversationId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data() as ConversationDoc;
    const nextHidden = Array.from(
      new Set([...(data.hiddenFor ?? []), params.currentUid])
    ).slice(0, 2);
    const nextCleared: Record<string, number> = {
      ...(data.clearedAtMsByUid ?? {}),
      [params.currentUid]: Date.now(),
    };
    await updateDoc(ref, {
      hiddenFor: nextHidden,
      clearedAtMsByUid: nextCleared,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeFriendContact(params: {
  currentUid: string;
  peerUid: string;
}): Promise<void> {
  const pairId = buildPairId(params.currentUid, params.peerUid);
  const path = `users/${params.currentUid}/friends/${params.peerUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', params.currentUid, 'friends', params.peerUid));
    batch.delete(doc(db, 'users', params.peerUid, 'friends', params.currentUid));
    const reqRef = doc(db, 'friendRequests', pairId);
    const ownReqNotifRef = doc(
      db,
      'users',
      params.currentUid,
      'notifications',
      `req_${pairId}`
    );
    const ownAccNotifRef = doc(
      db,
      'users',
      params.currentUid,
      'notifications',
      `acc_${pairId}`
    );
    const [reqSnap, ownReqNotifSnap, ownAccNotifSnap] = await Promise.all([
      getDoc(reqRef),
      getDoc(ownReqNotifRef),
      getDoc(ownAccNotifRef),
    ]);
    if (reqSnap.exists()) {
      batch.delete(reqRef);
    }
    if (ownReqNotifSnap.exists()) {
      batch.delete(ownReqNotifRef);
    }
    if (ownAccNotifSnap.exists()) {
      batch.delete(ownAccNotifRef);
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteAccountFromBackend(user: User): Promise<void> {
  const uid = user.uid;
  const path = `usersPublic/${uid}`;
  try {
    const pubSnap = await getDoc(doc(db, 'usersPublic', uid));
    const uniqueKey = pubSnap.exists()
      ? (pubSnap.data() as PublicPreKeyBundle).uniqueKey
      : undefined;

    const [opksSnap, friendsSnap, notifsSnap, reqsSnap, backupsSnap, privSnap] =
      await Promise.all([
        getDocs(
          query(
            collection(db, 'usersPublic', uid, 'opks'),
            where('ownerUid', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', uid, 'friends'),
            where('ownerUid', '==', uid),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', uid, 'notifications'),
            where('ownerUid', '==', uid),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'friendRequests'),
            where('participants', 'array-contains', uid),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', uid, 'backups'),
            where('ownerId', '==', uid),
            limit(20)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', uid, 'private'),
            where('uid', '==', uid),
            limit(20)
          )
        ),
      ]);

    const batch = writeBatch(db);
    for (const d of opksSnap.docs) batch.delete(d.ref);
    for (const d of friendsSnap.docs) {
      batch.delete(d.ref);
      batch.delete(doc(db, 'users', d.id, 'friends', uid));
    }
    for (const d of notifsSnap.docs) batch.delete(d.ref);
    for (const d of reqsSnap.docs) batch.delete(d.ref);
    for (const d of backupsSnap.docs) batch.delete(d.ref);
    for (const d of privSnap.docs) batch.delete(d.ref);

    if (uniqueKey && isValidNineDigitKey(uniqueKey)) {
      batch.delete(doc(db, 'userKeys', uniqueKey));
    }
    if (pubSnap.exists()) {
      batch.delete(pubSnap.ref);
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateConversationDisappearing(
  conversationId: string,
  disappearingSeconds: number
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      disappearingSeconds,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function sendEncryptedMessageDoc(params: {
  conversationId: string;
  messageId: string;
  senderId: string;
  recipientId: string;
  ciphertextB64: string;
  ivB64: string;
  header: EncryptedMessageDoc['header'];
  disappearingSeconds: number;
  expiresAtMs: number;
}): Promise<void> {
  const path = `conversations/${params.conversationId}/messages/${params.messageId}`;
  try {
    const msgRef = doc(
      db,
      'conversations',
      params.conversationId,
      'messages',
      params.messageId
    );
    await setDoc(msgRef, {
      id: params.messageId,
      conversationId: params.conversationId,
      senderId: params.senderId,
      recipientId: params.recipientId,
      ciphertextB64: params.ciphertextB64,
      ivB64: params.ivB64,
      header: params.header,
      status: 'sent',
      disappearingSeconds: params.disappearingSeconds,
      expiresAtMs: params.expiresAtMs,
      reactions: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'conversations', params.conversationId), {
      lastMessageAt: serverTimestamp(),
      hiddenFor: [],
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMessageStatus(params: {
  conversationId: string;
  messageId: string;
  status: 'delivered' | 'read';
}): Promise<void> {
  const path = `conversations/${params.conversationId}/messages/${params.messageId}`;
  try {
    await updateDoc(
      doc(db, 'conversations', params.conversationId, 'messages', params.messageId),
      {
        status: params.status,
        updatedAt: serverTimestamp(),
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMessageReactions(params: {
  conversationId: string;
  messageId: string;
  reactions: Record<string, string>;
}): Promise<void> {
  const path = `conversations/${params.conversationId}/messages/${params.messageId}`;
  try {
    await updateDoc(
      doc(db, 'conversations', params.conversationId, 'messages', params.messageId),
      {
        reactions: params.reactions,
        updatedAt: serverTimestamp(),
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteRemoteMessage(
  conversationId: string,
  messageId: string
): Promise<void> {
  const path = `conversations/${conversationId}/messages/${messageId}`;
  try {
    await deleteDoc(
      doc(db, 'conversations', conversationId, 'messages', messageId)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveCloudBackup(
  uid: string,
  envelope: EncryptedBackupEnvelope
): Promise<void> {
  const path = `users/${uid}/backups/primary`;
  try {
    const ref = doc(db, 'users', uid, 'backups', 'primary');
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        version: envelope.version,
        kdf: envelope.kdf,
        saltB64: envelope.saltB64,
        ivB64: envelope.ivB64,
        ciphertextB64: envelope.ciphertextB64,
        messageCount: envelope.messageCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...envelope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchCloudBackup(
  uid: string
): Promise<EncryptedBackupEnvelope | null> {
  const path = `users/${uid}/backups/primary`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'backups', 'primary'));
    return snap.exists() ? (snap.data() as EncryptedBackupEnvelope) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveEncryptedBlobFallback(params: {
  conversationId: string;
  blobId: string;
  senderId: string;
  encryptedBytes: Uint8Array;
  onProgress?: (fraction: number) => void;
}): Promise<void> {
  const path = `conversations/${params.conversationId}/blobs/${params.blobId}`;
  try {
    const { conversationId, blobId, senderId, encryptedBytes, onProgress } = params;
    const blobRef = doc(db, 'conversations', conversationId, 'blobs', blobId);

    if (encryptedBytes.byteLength <= INLINE_BLOB_MAX_BYTES) {
      await setDoc(blobRef, {
        id: blobId,
        conversationId,
        senderId,
        ciphertextB64: bytesToB64(encryptedBytes),
        chunkCount: 0,
        createdAt: serverTimestamp(),
      });
      onProgress?.(1);
      return;
    }

    const totalChunks = Math.ceil(encryptedBytes.byteLength / CHUNK_RAW_BYTES);
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_RAW_BYTES;
      const end = Math.min(start + CHUNK_RAW_BYTES, encryptedBytes.byteLength);
      const slice = encryptedBytes.subarray(start, end);
      await setDoc(
        doc(db, 'conversations', conversationId, 'blobs', blobId, 'chunks', `c_${i}`),
        {
          index: i,
          blobId,
          conversationId,
          senderId,
          dataB64: bytesToB64(slice),
          createdAt: serverTimestamp(),
        }
      );
      onProgress?.((i + 1) / (totalChunks + 1));
    }

    await setDoc(blobRef, {
      id: blobId,
      conversationId,
      senderId,
      chunkCount: totalChunks,
      createdAt: serverTimestamp(),
    });
    onProgress?.(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchEncryptedBlobFallback(params: {
  conversationId: string;
  blobId: string;
}): Promise<Uint8Array | null> {
  const path = `conversations/${params.conversationId}/blobs/${params.blobId}`;
  try {
    const snap = await getDoc(
      doc(db, 'conversations', params.conversationId, 'blobs', params.blobId)
    );
    if (!snap.exists()) return null;
    const data = snap.data() as {
      ciphertextB64?: string;
      chunkCount?: number;
    };

    if (typeof data.ciphertextB64 === 'string' && data.ciphertextB64.length > 0) {
      return b64ToBytes(data.ciphertextB64);
    }

    if (typeof data.chunkCount === 'number' && data.chunkCount > 0) {
      const chunkSnap = await getDocs(
        collection(
          db,
          'conversations',
          params.conversationId,
          'blobs',
          params.blobId,
          'chunks'
        )
      );
      const chunks = chunkSnap.docs
        .map((d) => d.data() as { index: number; dataB64: string })
        .sort((a, b) => a.index - b.index);
      if (chunks.length < data.chunkCount) {
        return null;
      }
      const decoded = chunks.map((c) => b64ToBytes(c.dataB64));
      return concatBytes(...decoded);
    }

    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}
