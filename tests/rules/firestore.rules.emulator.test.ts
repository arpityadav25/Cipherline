import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const PROJECT_ID = 'demo-cipherline';
const RULES_PATH = path.resolve(import.meta.dirname, '../../firestore.rules');

let testEnv: RulesTestEnvironment;

function dbFor(ctx: RulesTestContext): Firestore {
  return ctx.firestore() as unknown as Firestore;
}

function aliceCtx(): RulesTestContext {
  return testEnv.authenticatedContext('alice', {
    email: 'alice@example.com',
    email_verified: true,
  });
}

function bobCtx(): RulesTestContext {
  return testEnv.authenticatedContext('bob', {
    email: 'bob@example.com',
    email_verified: true,
  });
}

function charlieCtx(): RulesTestContext {
  return testEnv.authenticatedContext('charlie', {
    email: 'charlie@example.com',
    email_verified: true,
  });
}

function unverifiedAliceCtx(): RulesTestContext {
  return testEnv.authenticatedContext('alice', {
    email: 'alice@example.com',
    email_verified: false,
  });
}

function validUserPublicPayload(uid: string, uniqueKey?: string) {
  return {
    uid,
    displayName: `User ${uid}`,
    handle: `handle_${uid}`,
    photoUrl: '',
    ...(uniqueKey ? { uniqueKey } : {}),
    ikDhPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'ikdh_x_0123456789' }),
    ikSignPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'iksig_x_0123456789' }),
    spkPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'spk_x_0123456789' }),
    spkSig: 'base64_signature_value_1234567890',
    spkId: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

describe('Cipherline Firestore Security Rules (Emulator Suite)', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it('denies unauthenticated and unverified-email access to user key directories and private data', async () => {
    const anonDb = dbFor(testEnv.unauthenticatedContext());
    const unverifiedDb = dbFor(unverifiedAliceCtx());

    await assertFails(getDoc(doc(anonDb, 'usersPublic/alice')));
    await assertFails(
      setDoc(doc(unverifiedDb, 'usersPublic/alice'), validUserPublicPayload('alice'))
    );
    await assertFails(
      setDoc(doc(unverifiedDb, 'userKeys/123456789'), {
        key: '123456789',
        uid: 'alice',
        createdAt: serverTimestamp(),
      })
    );
  });

  it('enforces usersPublic get vs list:false, blocks shadow fields, and isolates cross-user writes', async () => {
    const aliceDb = dbFor(aliceCtx());
    const bobDb = dbFor(bobCtx());

    // Reject shadow field injection (DD-01)
    await assertFails(
      setDoc(doc(aliceDb, 'usersPublic/alice'), {
        ...validUserPublicPayload('alice'),
        isAdmin: true,
      })
    );

    // Reject oversized doc ID (DD-08)
    await assertFails(
      setDoc(doc(aliceDb, `usersPublic/${'a'.repeat(200)}`), validUserPublicPayload('alice'))
    );

    // Owner create succeeds
    await assertSucceeds(
      setDoc(doc(aliceDb, 'usersPublic/alice'), validUserPublicPayload('alice', '012345678'))
    );

    // Verified peer can get exact profile, but collection-wide list is denied
    await assertSucceeds(getDoc(doc(bobDb, 'usersPublic/alice')));
    await assertFails(getDocs(collection(bobDb, 'usersPublic')));

    // Cross-user update and delete denied
    await assertFails(
      updateDoc(doc(bobDb, 'usersPublic/alice'), {
        displayName: 'Hacked Alice',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(deleteDoc(doc(bobDb, 'usersPublic/alice')));
  });

  it('enforces userKeys exact lookup, forbids listing/updating, and prevents UID spoofing', async () => {
    const aliceDb = dbFor(aliceCtx());
    const bobDb = dbFor(bobCtx());

    await assertSucceeds(
      setDoc(doc(aliceDb, 'userKeys/001234567'), {
        key: '001234567',
        uid: 'alice',
        createdAt: serverTimestamp(),
      })
    );

    // UID spoofing denied
    await assertFails(
      setDoc(doc(bobDb, 'userKeys/999888777'), {
        key: '999888777',
        uid: 'alice',
        createdAt: serverTimestamp(),
      })
    );

    // Non-9-digit key denied
    await assertFails(
      setDoc(doc(aliceDb, 'userKeys/12345'), {
        key: '12345',
        uid: 'alice',
        createdAt: serverTimestamp(),
      })
    );

    // Verified peer can get exact key, cannot list /userKeys
    await assertSucceeds(getDoc(doc(bobDb, 'userKeys/001234567')));
    await assertFails(getDocs(collection(bobDb, 'userKeys')));

    // Immutable once created; cannot update or be deleted by another user
    await assertFails(
      updateDoc(doc(aliceDb, 'userKeys/001234567'), { uid: 'bob' })
    );
    await assertFails(deleteDoc(doc(bobDb, 'userKeys/001234567')));
    await assertSucceeds(deleteDoc(doc(aliceDb, 'userKeys/001234567')));
  });

  it('isolates private PII profiles and Argon2id encrypted backups strictly to owner', async () => {
    const aliceDb = dbFor(aliceCtx());
    const bobDb = dbFor(bobCtx());

    await assertSucceeds(
      setDoc(doc(aliceDb, 'users/alice/private/profile'), {
        uid: 'alice',
        email: 'alice@example.com',
        displayName: 'Alice',
        photoUrl: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(doc(aliceDb, 'users/alice/backups/primary'), {
        ownerId: 'alice',
        version: 1,
        kdf: 'argon2id',
        saltB64: 'aaaaaaaaaaaaaaaaaaaaaa==',
        ivB64: 'bbbbbbbbbbbbbbbb',
        ciphertextB64: 'cccccccccccccccccccccccccccc',
        messageCount: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cross-user PII & backup reads/writes/deletes denied (DD-03, DD-11)
    await assertFails(getDoc(doc(bobDb, 'users/alice/private/profile')));
    await assertFails(getDoc(doc(bobDb, 'users/alice/backups/primary')));
    await assertFails(deleteDoc(doc(bobDb, 'users/alice/backups/primary')));

    // Owner reads succeed
    await assertSucceeds(getDoc(doc(aliceDb, 'users/alice/private/profile')));
    await assertSucceeds(getDoc(doc(aliceDb, 'users/alice/backups/primary')));
  });

  it('enforces atomic friend request state machine and prevents unauthorized acceptance', async () => {
    const aliceDb = dbFor(aliceCtx());
    const bobDb = dbFor(bobCtx());
    const charlieDb = dbFor(charlieCtx());

    await assertSucceeds(
      setDoc(doc(aliceDb, 'usersPublic/alice'), validUserPublicPayload('alice', '111222333'))
    );
    await assertSucceeds(
      setDoc(doc(bobDb, 'usersPublic/bob'), validUserPublicPayload('bob', '444555666'))
    );

    // Alice sends friend request + notification atomically
    await assertSucceeds(
      runTransaction(aliceDb, async (tx) => {
        tx.set(doc(aliceDb, 'friendRequests/alice__bob'), {
          id: 'alice__bob',
          fromUid: 'alice',
          toUid: 'bob',
          participants: ['alice', 'bob'],
          fromName: 'User alice',
          fromPhotoUrl: '',
          fromUniqueKey: '111222333',
          toName: 'User bob',
          toPhotoUrl: '',
          toUniqueKey: '444555666',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(aliceDb, 'users/bob/notifications/req_alice__bob'), {
          id: 'req_alice__bob',
          ownerUid: 'bob',
          type: 'friend_request',
          requestId: 'alice__bob',
          actorUid: 'alice',
          actorName: 'User alice',
          actorPhotoUrl: '',
          actorUniqueKey: '111222333',
          status: 'pending',
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );

    // Third party cannot read or accept; sender cannot self-accept
    await assertFails(getDoc(doc(charlieDb, 'friendRequests/alice__bob')));
    await assertFails(
      updateDoc(doc(charlieDb, 'friendRequests/alice__bob'), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(aliceDb, 'friendRequests/alice__bob'), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      })
    );

    // Bob accepts atomically creating mutual friend records + friend_accepted notification
    await assertSucceeds(
      runTransaction(bobDb, async (tx) => {
        tx.update(doc(bobDb, 'friendRequests/alice__bob'), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
        tx.update(doc(bobDb, 'users/bob/notifications/req_alice__bob'), {
          status: 'accepted',
          read: true,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(bobDb, 'users/bob/friends/alice'), {
          uid: 'alice',
          ownerUid: 'bob',
          displayName: 'User alice',
          handle: 'handle_alice',
          photoUrl: '',
          uniqueKey: '111222333',
          requestId: 'alice__bob',
          createdAt: serverTimestamp(),
        });
        tx.set(doc(bobDb, 'users/alice/friends/bob'), {
          uid: 'bob',
          ownerUid: 'alice',
          displayName: 'User bob',
          handle: 'handle_bob',
          photoUrl: '',
          uniqueKey: '444555666',
          requestId: 'alice__bob',
          createdAt: serverTimestamp(),
        });
        tx.set(doc(bobDb, 'users/alice/notifications/acc_alice__bob'), {
          id: 'acc_alice__bob',
          ownerUid: 'alice',
          type: 'friend_accepted',
          requestId: 'alice__bob',
          actorUid: 'bob',
          actorName: 'User bob',
          actorPhotoUrl: '',
          actorUniqueKey: '444555666',
          status: 'info',
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );
  });

  it('gates conversations, messages, and encrypted blobs to participants and preserves ciphertext immutability', async () => {
    const aliceDb = dbFor(aliceCtx());
    const bobDb = dbFor(bobCtx());
    const charlieDb = dbFor(charlieCtx());

    await assertSucceeds(
      setDoc(doc(aliceDb, 'usersPublic/alice'), validUserPublicPayload('alice'))
    );
    await assertSucceeds(
      setDoc(doc(bobDb, 'usersPublic/bob'), validUserPublicPayload('bob'))
    );

    // Duplicate participant conversation rejected (DD-07)
    await assertFails(
      setDoc(doc(aliceDb, 'conversations/alice__alice'), {
        id: 'alice__alice',
        participants: ['alice', 'alice'],
        createdBy: 'alice',
        disappearingSeconds: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastMessageAt: serverTimestamp(),
      })
    );

    // Valid conversation created by Alice
    await assertSucceeds(
      setDoc(doc(aliceDb, 'conversations/alice__bob'), {
        id: 'alice__bob',
        participants: ['alice', 'bob'],
        createdBy: 'alice',
        disappearingSeconds: 0,
        hiddenFor: [],
        clearedAtMsByUid: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastMessageAt: serverTimestamp(),
      })
    );

    // Non-participant read & unscoped list denied (DD-06, DD-12)
    await assertFails(getDoc(doc(charlieDb, 'conversations/alice__bob')));
    await assertFails(getDocs(collection(charlieDb, 'conversations')));
    await assertSucceeds(
      getDocs(
        query(
          collection(bobDb, 'conversations'),
          where('participants', 'array-contains', 'bob')
        )
      )
    );

    const validMsg = {
      id: 'msg_1',
      conversationId: 'alice__bob',
      senderId: 'alice',
      recipientId: 'bob',
      ciphertextB64: 'ciphertext_base64_payload_1234567890',
      ivB64: 'iv_base64_payload_1234',
      header: {
        dhPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'dhpub_x_1234567890' }),
        pn: 0,
        n: 0,
      },
      status: 'sent',
      disappearingSeconds: 0,
      expiresAtMs: 0,
      reactions: {},
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Orphan message denied (DD-05)
    await assertFails(
      setDoc(doc(aliceDb, 'conversations/nonexistent/messages/msg_1'), {
        ...validMsg,
        conversationId: 'nonexistent',
      })
    );

    // SenderId spoofing denied (DD-04)
    await assertFails(
      setDoc(doc(bobDb, 'conversations/alice__bob/messages/msg_spoof'), {
        ...validMsg,
        id: 'msg_spoof',
      })
    );

    // Backdated client timestamp denied (DD-09)
    await assertFails(
      setDoc(doc(aliceDb, 'conversations/alice__bob/messages/msg_backdate'), {
        ...validMsg,
        id: 'msg_backdate',
        createdAt: Timestamp.fromDate(new Date('2020-01-01T00:00:00Z')),
      })
    );

    // Legitimate message send succeeds
    await assertSucceeds(
      setDoc(doc(aliceDb, 'conversations/alice__bob/messages/msg_1'), validMsg)
    );

    // Ciphertext tampering during receipt update denied (DD-10); valid receipt succeeds
    await assertFails(
      updateDoc(doc(bobDb, 'conversations/alice__bob/messages/msg_1'), {
        status: 'read',
        ciphertextB64: 'tampered_ciphertext_value',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(bobDb, 'conversations/alice__bob/messages/msg_1'), {
        status: 'read',
        updatedAt: serverTimestamp(),
      })
    );

    // Encrypted blob access restricted to conversation participants
    await assertSucceeds(
      setDoc(doc(aliceDb, 'conversations/alice__bob/blobs/blob_1'), {
        id: 'blob_1',
        conversationId: 'alice__bob',
        senderId: 'alice',
        ciphertextB64: 'encrypted_blob_bytes_b64',
        chunkCount: 0,
        createdAt: serverTimestamp(),
      })
    );
    await assertSucceeds(getDoc(doc(bobDb, 'conversations/alice__bob/blobs/blob_1')));
    await assertFails(getDoc(doc(charlieDb, 'conversations/alice__bob/blobs/blob_1')));

    // Document existing baseline behavior on OPK deletion:
    // firestore.rules line 345 allows delete if (request.auth.uid == uid || existing().ownerUid == uid),
    // which permits another verified user to delete a claimed OPK during X3DH key consumption.
    await assertSucceeds(
      setDoc(doc(bobDb, 'usersPublic/bob/opks/opk_1'), {
        opkId: 'opk_1',
        ownerUid: 'bob',
        pub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'opk_x_0123456789' }),
        createdAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(aliceDb, 'usersPublic/bob/opks/opk_1')));
    expect(true).toBe(true);
  });
});
