import { afterEach, describe, expect, it } from 'vitest';
import {
  initReceiverRatchet,
  initSenderRatchet,
  ratchetDecrypt,
  ratchetEncrypt,
} from '../src/crypto/doubleRatchet';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  b64ToBytes,
  bytesToB64,
  bytesToStr,
  computeSafetyNumber,
  generateEcdsaKeyPair,
  randomBytes,
  signData,
  strToBytes,
  verifySignature,
} from '../src/crypto/primitives';
import {
  createLocalIdentityBundle,
  verifyPeerPreKeyBundle,
  x3dhInitiate,
  x3dhRespond,
} from '../src/crypto/x3dh';
import type { PublicPreKeyBundle, StoredMessage } from '../src/shared/types';
import {
  clearConversationMessages,
  loadAllRatchetSessions,
  loadConversationMessages,
  loadLocalIdentity,
  loadRatchetSession,
  saveDecryptedMessage,
  saveLocalIdentity,
  saveRatchetSession,
  wipeEntireUserVault,
} from '../src/storage/encryptedDb';

function toPublicBundle(
  identity: Awaited<ReturnType<typeof createLocalIdentityBundle>>,
  uniqueKey: string
): PublicPreKeyBundle {
  return {
    uid: identity.uid,
    displayName: identity.displayName,
    handle: identity.handle,
    uniqueKey,
    ikDhPub: JSON.stringify(identity.ikDhPubJwk),
    ikSignPub: JSON.stringify(identity.ikSignPubJwk),
    spkPub: JSON.stringify(identity.spkPubJwk),
    spkSig: identity.spkSigB64,
    spkId: identity.spkId,
  };
}

const vaultUidsToClean: string[] = [];

afterEach(async () => {
  while (vaultUidsToClean.length > 0) {
    const uid = vaultUidsToClean.pop()!;
    await wipeEntireUserVault(uid);
  }
});

describe('AES-GCM & ECDSA primitives', () => {
  it('encrypts and decrypts plaintext with AAD and rejects wrong key, bit-flips, truncation, and AAD mismatch', async () => {
    const key = randomBytes(32);
    const wrongKey = randomBytes(32);
    const aad = strToBytes('conv-1|alice|0');
    const wrongAad = strToBytes('conv-1|alice|1');
    const plaintext = strToBytes('Zero-trust encrypted payload');

    const { ivB64, ciphertextB64 } = await aesGcmEncrypt(key, plaintext, aad);

    const decrypted = await aesGcmDecrypt(key, ivB64, ciphertextB64, aad);
    expect(bytesToStr(decrypted)).toBe('Zero-trust encrypted payload');

    await expect(aesGcmDecrypt(wrongKey, ivB64, ciphertextB64, aad)).rejects.toThrow();
    await expect(aesGcmDecrypt(key, ivB64, ciphertextB64, wrongAad)).rejects.toThrow();

    // Flip a bit inside the ciphertext/auth tag
    const tamperedBytes = b64ToBytes(ciphertextB64);
    tamperedBytes[tamperedBytes.length - 1] ^= 0x01;
    await expect(
      aesGcmDecrypt(key, ivB64, bytesToB64(tamperedBytes), aad)
    ).rejects.toThrow();

    // Truncate GCM authentication tag
    const truncated = tamperedBytes.subarray(0, tamperedBytes.length - 4);
    await expect(
      aesGcmDecrypt(key, ivB64, bytesToB64(truncated), aad)
    ).rejects.toThrow();
  });

  it('signs and verifies ECDSA P-256 payloads and rejects tampering or wrong keys', async () => {
    const aliceKeys = await generateEcdsaKeyPair();
    const bobKeys = await generateEcdsaKeyPair();
    const message = strToBytes('signed-prekey-canonical-jwk');

    const sigB64 = await signData(aliceKeys.privJwk, message);
    expect(await verifySignature(aliceKeys.pubJwk, sigB64, message)).toBe(true);
    expect(await verifySignature(aliceKeys.pubJwk, sigB64, strToBytes('tampered'))).toBe(
      false
    );
    expect(await verifySignature(bobKeys.pubJwk, sigB64, message)).toBe(false);
    expect(await verifySignature(aliceKeys.pubJwk, 'not-valid-base64', message)).toBe(
      false
    );
  });

  it('computes identical symmetric 60-digit safety numbers regardless of argument order', async () => {
    const a = await generateEcdsaKeyPair();
    const b = await generateEcdsaKeyPair();

    const snAB = await computeSafetyNumber(a.pubJwk, b.pubJwk);
    const snBA = await computeSafetyNumber(b.pubJwk, a.pubJwk);

    expect(snAB).toBe(snBA);
    expect(snAB).toMatch(/^(\d{5} ){11}\d{5}$/);
  });
});

describe('X3DH key agreement', () => {
  it('derives identical 32-byte shared secrets with an OPK (4-DH) and without an OPK (3-DH)', async () => {
    const alice = await createLocalIdentityBundle({
      uid: 'alice-uid',
      handle: 'alice',
      displayName: 'Alice',
      opkCount: 2,
    });
    const bob = await createLocalIdentityBundle({
      uid: 'bob-uid',
      handle: 'bob',
      displayName: 'Bob',
      opkCount: 2,
    });

    const bobPublic = toPublicBundle(bob, '123456789');
    expect(await verifyPeerPreKeyBundle(bobPublic)).toBe(true);

    const firstOpk = Object.values(bob.opks)[0];
    const init4 = await x3dhInitiate({
      localIdentity: alice,
      peerBundle: bobPublic,
      peerOpk: { opkId: firstOpk.opkId, pub: JSON.stringify(firstOpk.pubJwk) },
    });
    const resp4 = await x3dhRespond({
      localIdentity: bob,
      x3dhHeader: init4.x3dhHeader,
    });

    expect(init4.sharedSecret.byteLength).toBe(32);
    expect(bytesToB64(init4.sharedSecret)).toBe(bytesToB64(resp4.sharedSecret));

    // 3-DH fallback when OPKs are exhausted
    const init3 = await x3dhInitiate({
      localIdentity: alice,
      peerBundle: bobPublic,
      peerOpk: null,
    });
    const resp3 = await x3dhRespond({
      localIdentity: bob,
      x3dhHeader: init3.x3dhHeader,
    });

    expect(init3.sharedSecret.byteLength).toBe(32);
    expect(bytesToB64(init3.sharedSecret)).toBe(bytesToB64(resp3.sharedSecret));
    expect(bytesToB64(init3.sharedSecret)).not.toBe(bytesToB64(init4.sharedSecret));
  });

  it('rejects tampered signed prekeys during bundle verification and X3DH initiation', async () => {
    const alice = await createLocalIdentityBundle({
      uid: 'alice-uid',
      handle: 'alice',
      displayName: 'Alice',
      opkCount: 1,
    });
    const bob = await createLocalIdentityBundle({
      uid: 'bob-uid',
      handle: 'bob',
      displayName: 'Bob',
      opkCount: 1,
    });
    const mallory = await createLocalIdentityBundle({
      uid: 'mallory-uid',
      handle: 'mallory',
      displayName: 'Mallory',
      opkCount: 1,
    });

    const tamperedBundle: PublicPreKeyBundle = {
      ...toPublicBundle(bob, '987654321'),
      spkPub: JSON.stringify(mallory.spkPubJwk),
    };

    expect(await verifyPeerPreKeyBundle(tamperedBundle)).toBe(false);
    await expect(
      x3dhInitiate({
        localIdentity: alice,
        peerBundle: tamperedBundle,
        peerOpk: null,
      })
    ).rejects.toThrow(/signature verification failed/i);
  });
});

describe('Double Ratchet messaging & security invariants', () => {
  async function createPairedSessions() {
    const alice = await createLocalIdentityBundle({
      uid: 'alice',
      handle: 'alice',
      displayName: 'Alice',
      opkCount: 1,
    });
    const bob = await createLocalIdentityBundle({
      uid: 'bob',
      handle: 'bob',
      displayName: 'Bob',
      opkCount: 1,
    });
    const opk = Object.values(bob.opks)[0];
    const convId = 'alice__bob';

    const init = await x3dhInitiate({
      localIdentity: alice,
      peerBundle: toPublicBundle(bob, '111111111'),
      peerOpk: { opkId: opk.opkId, pub: JSON.stringify(opk.pubJwk) },
    });
    let aliceState = await initSenderRatchet({
      conversationId: convId,
      peerUid: 'bob',
      peerIkSignPub: JSON.stringify(bob.ikSignPubJwk),
      sharedSecret: init.sharedSecret,
      peerSpkPubJwk: init.peerSpkPubJwk,
      x3dhHeader: init.x3dhHeader,
    });

    // First message carries X3DH header so Bob initializes responder ratchet
    const firstMsg = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Hello Bob (msg 0)',
    });
    aliceState = firstMsg.nextState;

    const resp = await x3dhRespond({
      localIdentity: bob,
      x3dhHeader: firstMsg.header.x3dh!,
    });
    let bobState = await initReceiverRatchet({
      conversationId: convId,
      peerUid: 'alice',
      peerIkSignPub: firstMsg.header.x3dh!.ikSignPub,
      sharedSecret: resp.sharedSecret,
      localSpkPubJwk: bob.spkPubJwk,
      localSpkPrivJwk: bob.spkPrivJwk,
    });

    const decFirst = await ratchetDecrypt({
      state: bobState,
      senderId: 'alice',
      header: firstMsg.header,
      ivB64: firstMsg.ivB64,
      ciphertextB64: firstMsg.ciphertextB64,
    });
    bobState = decFirst.nextState;

    expect(decFirst.plaintext).toBe('Hello Bob (msg 0)');
    expect(firstMsg.header.x3dh).toBeDefined();
    expect(aliceState.pendingX3dhHeader).toBeUndefined();

    return { aliceState, bobState, convId };
  }

  it('supports multi-turn bidirectional messaging with DH ratchet key rotation', async () => {
    let { aliceState, bobState } = await createPairedSessions();

    const bobInitialDh = JSON.stringify(bobState.dhSelfPubJwk);

    // Bob replies -> triggers sender DH step on Bob's side
    const b1 = await ratchetEncrypt({
      state: bobState,
      senderId: 'bob',
      plaintext: 'Hi Alice, loud and clear',
    });
    bobState = b1.nextState;
    expect(b1.header.n).toBe(0);
    expect(b1.header.dhPub).not.toBe(bobInitialDh);

    const decB1 = await ratchetDecrypt({
      state: aliceState,
      senderId: 'bob',
      header: b1.header,
      ivB64: b1.ivB64,
      ciphertextB64: b1.ciphertextB64,
    });
    aliceState = decB1.nextState;
    expect(decB1.plaintext).toBe('Hi Alice, loud and clear');

    // Alice replies -> DH ratchet rotated again
    const alicePrevDh = b1.header.dhPub;
    const a2 = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Second turn message',
    });
    aliceState = a2.nextState;
    expect(a2.header.dhPub).not.toBe(alicePrevDh);
    expect(a2.header.n).toBe(0);

    const decA2 = await ratchetDecrypt({
      state: bobState,
      senderId: 'alice',
      header: a2.header,
      ivB64: a2.ivB64,
      ciphertextB64: a2.ciphertextB64,
    });
    expect(decA2.plaintext).toBe('Second turn message');
  });

  it('handles out-of-order messages via skippedMessageKeys and rejects replay attacks', async () => {
    let { aliceState, bobState } = await createPairedSessions();

    const m1 = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Message 1',
    });
    aliceState = m1.nextState;

    const m2 = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Message 2',
    });
    aliceState = m2.nextState;

    const m3 = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Message 3',
    });
    aliceState = m3.nextState;

    // Deliver m3 first (n=3 after initial n=0)
    const dec3 = await ratchetDecrypt({
      state: bobState,
      senderId: 'alice',
      header: m3.header,
      ivB64: m3.ivB64,
      ciphertextB64: m3.ciphertextB64,
    });
    bobState = dec3.nextState;
    expect(dec3.plaintext).toBe('Message 3');
    expect(Object.keys(bobState.skippedMessageKeys)).toHaveLength(2);

    // Deliver m1 out of order
    const dec1 = await ratchetDecrypt({
      state: bobState,
      senderId: 'alice',
      header: m1.header,
      ivB64: m1.ivB64,
      ciphertextB64: m1.ciphertextB64,
    });
    bobState = dec1.nextState;
    expect(dec1.plaintext).toBe('Message 1');
    expect(Object.keys(bobState.skippedMessageKeys)).toHaveLength(1);

    // Replaying m1 must fail because its skipped key was deleted on consumption
    await expect(
      ratchetDecrypt({
        state: bobState,
        senderId: 'alice',
        header: m1.header,
        ivB64: m1.ivB64,
        ciphertextB64: m1.ciphertextB64,
      })
    ).rejects.toThrow();

    // Deliver m2 out of order
    const dec2 = await ratchetDecrypt({
      state: bobState,
      senderId: 'alice',
      header: m2.header,
      ivB64: m2.ivB64,
      ciphertextB64: m2.ciphertextB64,
    });
    bobState = dec2.nextState;
    expect(dec2.plaintext).toBe('Message 2');
    expect(Object.keys(bobState.skippedMessageKeys)).toHaveLength(0);

    // Replaying m3 (already consumed via receiving chain advancement) must fail
    await expect(
      ratchetDecrypt({
        state: bobState,
        senderId: 'alice',
        header: m3.header,
        ivB64: m3.ivB64,
        ciphertextB64: m3.ciphertextB64,
      })
    ).rejects.toThrow();
  });

  it('rejects tampered headers via AAD binding and enforces MAX_SKIP limit (>50)', async () => {
    let { aliceState, bobState } = await createPairedSessions();

    const m1 = await ratchetEncrypt({
      state: aliceState,
      senderId: 'alice',
      plaintext: 'Tamper test',
    });
    aliceState = m1.nextState;

    // Tamper header counter
    await expect(
      ratchetDecrypt({
        state: bobState,
        senderId: 'alice',
        header: { ...m1.header, n: m1.header.n + 1 },
        ivB64: m1.ivB64,
        ciphertextB64: m1.ciphertextB64,
      })
    ).rejects.toThrow();

    // Advance Alice 52 times (> MAX_SKIP=50) without Bob receiving
    let lastPacket = m1;
    for (let i = 0; i < 52; i++) {
      lastPacket = await ratchetEncrypt({
        state: aliceState,
        senderId: 'alice',
        plaintext: `skip-${i}`,
      });
      aliceState = lastPacket.nextState;
    }

    await expect(
      ratchetDecrypt({
        state: bobState,
        senderId: 'alice',
        header: lastPacket.header,
        ivB64: lastPacket.ivB64,
        ciphertextB64: lastPacket.ciphertextB64,
      })
    ).rejects.toThrow(/maximum skipped message keys/i);
  });
});

describe('Encrypted IndexedDB vault persistence', () => {
  it('persists identity, ratchet sessions, and messages across reload, purges expired messages, and wipes cleanly', async () => {
    const uid = `vault-user-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    vaultUidsToClean.push(uid);

    const identity = await createLocalIdentityBundle({
      uid,
      handle: 'tester',
      displayName: 'Tester',
      opkCount: 2,
    });
    const peer = await createLocalIdentityBundle({
      uid: 'peer-uid',
      handle: 'peer',
      displayName: 'Peer',
      opkCount: 1,
    });

    await saveLocalIdentity(uid, identity);
    const loadedIdentity = await loadLocalIdentity(uid);
    expect(loadedIdentity).toEqual(identity);

    const peerOpk = Object.values(peer.opks)[0];
    const init = await x3dhInitiate({
      localIdentity: identity,
      peerBundle: toPublicBundle(peer, '222222222'),
      peerOpk: { opkId: peerOpk.opkId, pub: JSON.stringify(peerOpk.pubJwk) },
    });
    const session = await initSenderRatchet({
      conversationId: `${uid}__peer-uid`,
      peerUid: 'peer-uid',
      peerIkSignPub: JSON.stringify(peer.ikSignPubJwk),
      sharedSecret: init.sharedSecret,
      peerSpkPubJwk: init.peerSpkPubJwk,
      x3dhHeader: init.x3dhHeader,
    });

    await saveRatchetSession(uid, session);
    const loadedSession = await loadRatchetSession(uid, session.conversationId);
    expect(loadedSession).toEqual(session);

    const activeMsg: StoredMessage = {
      id: 'm_active',
      conversationId: session.conversationId,
      senderId: uid,
      recipientId: 'peer-uid',
      kind: 'text',
      text: 'Active secret',
      status: 'sent',
      disappearingSeconds: 0,
      expiresAtMs: 0,
      reactions: {},
      createdAtMs: 1000,
    };
    const expiredMsg: StoredMessage = {
      id: 'm_expired',
      conversationId: session.conversationId,
      senderId: uid,
      recipientId: 'peer-uid',
      kind: 'text',
      text: 'Already expired',
      status: 'sent',
      disappearingSeconds: 5,
      expiresAtMs: Date.now() - 1000,
      reactions: {},
      createdAtMs: 2000,
    };
    const otherConvMsg: StoredMessage = {
      id: 'm_other',
      conversationId: `${uid}__other`,
      senderId: uid,
      recipientId: 'other',
      kind: 'text',
      text: 'Other thread',
      status: 'sent',
      disappearingSeconds: 0,
      expiresAtMs: 0,
      reactions: {},
      createdAtMs: 3000,
    };

    await saveDecryptedMessage(uid, activeMsg);
    await saveDecryptedMessage(uid, expiredMsg);
    await saveDecryptedMessage(uid, otherConvMsg);

    const convMessages = await loadConversationMessages(uid, session.conversationId);
    expect(convMessages).toHaveLength(1);
    expect(convMessages[0].id).toBe('m_active');

    await clearConversationMessages(uid, session.conversationId);
    expect(await loadConversationMessages(uid, session.conversationId)).toHaveLength(0);
    expect(await loadConversationMessages(uid, `${uid}__other`)).toHaveLength(1);

    await wipeEntireUserVault(uid);
    expect(await loadLocalIdentity(uid)).toBeNull();
    expect(await loadAllRatchetSessions(uid)).toHaveLength(0);
  });
});
