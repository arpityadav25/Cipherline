import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptVaultBackup,
  encryptVaultBackup,
  type VaultBackupPayload,
} from '../src/crypto/backup';
import {
  initReceiverRatchet,
  initSenderRatchet,
  ratchetDecrypt,
  ratchetEncrypt,
} from '../src/crypto/doubleRatchet';
import { b64ToBytes, bytesToB64 } from '../src/crypto/primitives';
import {
  createLocalIdentityBundle,
  x3dhInitiate,
  x3dhRespond,
} from '../src/crypto/x3dh';
import type {
  ContactVerificationRecord,
  EncryptedBackupEnvelope,
  PublicPreKeyBundle,
  StoredMessage,
} from '../src/shared/types';
import {
  loadAllContactVerifications,
  loadConversationMessages,
  loadLocalIdentity,
  loadRatchetSession,
  saveContactVerification,
  saveDecryptedMessage,
  saveLocalIdentity,
  saveRatchetSession,
  wipeEntireUserVault,
} from '../src/storage/encryptedDb';

const vaultUidsToClean: string[] = [];

afterEach(async () => {
  while (vaultUidsToClean.length > 0) {
    const uid = vaultUidsToClean.pop()!;
    await wipeEntireUserVault(uid);
  }
});

describe('Argon2id encrypted backups & vault restoration', () => {
  it(
    'encrypts and decrypts complete vault backup preserving identity, sessions, messages, and contacts',
    async () => {
      const alice = await createLocalIdentityBundle({
        uid: 'alice-backup',
        handle: 'alice',
        displayName: 'Alice',
        opkCount: 2,
      });
      const bob = await createLocalIdentityBundle({
        uid: 'bob-backup',
        handle: 'bob',
        displayName: 'Bob',
        opkCount: 1,
      });

      const bobPub: PublicPreKeyBundle = {
        uid: bob.uid,
        displayName: bob.displayName,
        handle: bob.handle,
        uniqueKey: '555666777',
        ikDhPub: JSON.stringify(bob.ikDhPubJwk),
        ikSignPub: JSON.stringify(bob.ikSignPubJwk),
        spkPub: JSON.stringify(bob.spkPubJwk),
        spkSig: bob.spkSigB64,
        spkId: bob.spkId,
      };
      const bobOpk = Object.values(bob.opks)[0];
      const init = await x3dhInitiate({
        localIdentity: alice,
        peerBundle: bobPub,
        peerOpk: { opkId: bobOpk.opkId, pub: JSON.stringify(bobOpk.pubJwk) },
      });
      const session = await initSenderRatchet({
        conversationId: 'alice-backup__bob-backup',
        peerUid: bob.uid,
        peerIkSignPub: JSON.stringify(bob.ikSignPubJwk),
        sharedSecret: init.sharedSecret,
        peerSpkPubJwk: init.peerSpkPubJwk,
        x3dhHeader: init.x3dhHeader,
      });

      const messages: StoredMessage[] = [
        {
          id: 'msg_1',
          conversationId: session.conversationId,
          senderId: alice.uid,
          recipientId: bob.uid,
          kind: 'text',
          text: 'Persisted encrypted history item',
          status: 'read',
          disappearingSeconds: 0,
          expiresAtMs: 0,
          reactions: { [bob.uid]: '👍' },
          createdAtMs: 1_700_000_000_000,
        },
      ];

      const contacts: ContactVerificationRecord[] = [
        {
          peerUid: bob.uid,
          safetyNumber: '12345 67890 12345 67890 12345 67890 12345 67890 12345 67890 12345 67890',
          verified: true,
          verifiedAtMs: 1_700_000_000_000,
          peerIkSignPub: JSON.stringify(bob.ikSignPubJwk),
          nickname: 'Bobby',
          pinned: true,
        },
      ];

      const payload: VaultBackupPayload = {
        version: 1,
        exportedAtMs: Date.now(),
        identity: alice,
        sessions: [session],
        messages,
        contacts,
      };

      const envelope = await encryptVaultBackup({
        ownerId: alice.uid,
        passphrase: 'correct horse battery staple',
        payload,
      });

      expect(envelope.version).toBe(1);
      expect(envelope.kdf).toBe('argon2id');
      expect(envelope.ownerId).toBe(alice.uid);
      expect(envelope.messageCount).toBe(1);

      // Simulate JSON persistence round-trip as stored in Firestore/download file
      const parsedEnvelope = JSON.parse(
        JSON.stringify(envelope)
      ) as EncryptedBackupEnvelope;

      const restored = await decryptVaultBackup({
        passphrase: 'correct horse battery staple',
        envelope: parsedEnvelope,
      });

      expect(restored).toEqual(payload);
    },
    15000
  );

  it(
    'restores wiped IndexedDB vault and continues bidirectional ratcheting seamlessly',
    async () => {
      const uid = `restore-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      vaultUidsToClean.push(uid);

      const alice = await createLocalIdentityBundle({
        uid,
        handle: 'alice',
        displayName: 'Alice',
        opkCount: 1,
      });
      const bob = await createLocalIdentityBundle({
        uid: 'bob-peer',
        handle: 'bob',
        displayName: 'Bob',
        opkCount: 1,
      });
      const bobOpk = Object.values(bob.opks)[0];
      const convId = [uid, bob.uid].sort().join('__');

      const init = await x3dhInitiate({
        localIdentity: alice,
        peerBundle: {
          uid: bob.uid,
          displayName: bob.displayName,
          handle: bob.handle,
          uniqueKey: '333444555',
          ikDhPub: JSON.stringify(bob.ikDhPubJwk),
          ikSignPub: JSON.stringify(bob.ikSignPubJwk),
          spkPub: JSON.stringify(bob.spkPubJwk),
          spkSig: bob.spkSigB64,
          spkId: bob.spkId,
        },
        peerOpk: { opkId: bobOpk.opkId, pub: JSON.stringify(bobOpk.pubJwk) },
      });

      let aliceSession = await initSenderRatchet({
        conversationId: convId,
        peerUid: bob.uid,
        peerIkSignPub: JSON.stringify(bob.ikSignPubJwk),
        sharedSecret: init.sharedSecret,
        peerSpkPubJwk: init.peerSpkPubJwk,
        x3dhHeader: init.x3dhHeader,
      });

      const first = await ratchetEncrypt({
        state: aliceSession,
        senderId: uid,
        plaintext: 'Before backup wipe',
      });
      aliceSession = first.nextState;

      const resp = await x3dhRespond({
        localIdentity: bob,
        x3dhHeader: first.header.x3dh!,
      });
      let bobSession = await initReceiverRatchet({
        conversationId: convId,
        peerUid: uid,
        peerIkSignPub: first.header.x3dh!.ikSignPub,
        sharedSecret: resp.sharedSecret,
        localSpkPubJwk: bob.spkPubJwk,
        localSpkPrivJwk: bob.spkPrivJwk,
      });
      bobSession = (
        await ratchetDecrypt({
          state: bobSession,
          senderId: uid,
          header: first.header,
          ivB64: first.ivB64,
          ciphertextB64: first.ciphertextB64,
        })
      ).nextState;

      const msgRecord: StoredMessage = {
        id: 'm1',
        conversationId: convId,
        senderId: uid,
        recipientId: bob.uid,
        kind: 'text',
        text: 'Before backup wipe',
        status: 'delivered',
        disappearingSeconds: 0,
        expiresAtMs: 0,
        reactions: {},
        createdAtMs: 5000,
      };
      const contactRecord: ContactVerificationRecord = {
        peerUid: bob.uid,
        safetyNumber: '00000 11111 22222 33333 44444 55555 66666 77777 88888 99999 00000 11111',
        verified: true,
        peerIkSignPub: JSON.stringify(bob.ikSignPubJwk),
      };

      await saveLocalIdentity(uid, alice);
      await saveRatchetSession(uid, aliceSession);
      await saveDecryptedMessage(uid, msgRecord);
      await saveContactVerification(uid, contactRecord);

      const envelope = await encryptVaultBackup({
        ownerId: uid,
        passphrase: 'strong-backup-passphrase',
        payload: {
          version: 1,
          exportedAtMs: Date.now(),
          identity: alice,
          sessions: [aliceSession],
          messages: [msgRecord],
          contacts: [contactRecord],
        },
      });

      // Wipe local device vault completely
      await wipeEntireUserVault(uid);
      expect(await loadLocalIdentity(uid)).toBeNull();

      // Restore from encrypted backup
      const restored = await decryptVaultBackup({
        passphrase: 'strong-backup-passphrase',
        envelope,
      });
      await saveLocalIdentity(uid, restored.identity);
      for (const s of restored.sessions) await saveRatchetSession(uid, s);
      for (const m of restored.messages) await saveDecryptedMessage(uid, m);
      for (const c of restored.contacts) await saveContactVerification(uid, c);

      expect(await loadLocalIdentity(uid)).toEqual(alice);
      expect(await loadConversationMessages(uid, convId)).toEqual([msgRecord]);
      expect(await loadAllContactVerifications(uid)).toEqual([contactRecord]);

      const restoredSession = await loadRatchetSession(uid, convId);
      expect(restoredSession).not.toBeNull();

      // Bob sends a post-restore reply and Alice decrypts using restored ratchet state
      const bobReply = await ratchetEncrypt({
        state: bobSession,
        senderId: bob.uid,
        plaintext: 'After vault restore!',
      });
      const aliceDec = await ratchetDecrypt({
        state: restoredSession!,
        senderId: bob.uid,
        header: bobReply.header,
        ivB64: bobReply.ivB64,
        ciphertextB64: bobReply.ciphertextB64,
      });
      expect(aliceDec.plaintext).toBe('After vault restore!');
    },
    15000
  );

  it(
    'rejects short passphrases, wrong passphrases, and corrupted backup envelopes',
    async () => {
      const identity = await createLocalIdentityBundle({
        uid: 'err-backup-user',
        handle: 'erruser',
        displayName: 'Err User',
        opkCount: 1,
      });
      const payload: VaultBackupPayload = {
        version: 1,
        exportedAtMs: Date.now(),
        identity,
        sessions: [],
        messages: [],
        contacts: [],
      };

      await expect(
        encryptVaultBackup({
          ownerId: identity.uid,
          passphrase: 'short',
          payload,
        })
      ).rejects.toThrow(/at least 8 characters/i);

      const envelope = await encryptVaultBackup({
        ownerId: identity.uid,
        passphrase: 'valid-passphrase-123',
        payload,
      });

      await expect(
        decryptVaultBackup({
          passphrase: 'wrong-passphrase-123',
          envelope,
        })
      ).rejects.toThrow();

      // Corrupt ciphertext
      const badCipher = b64ToBytes(envelope.ciphertextB64);
      badCipher[0] ^= 0xff;
      await expect(
        decryptVaultBackup({
          passphrase: 'valid-passphrase-123',
          envelope: { ...envelope, ciphertextB64: bytesToB64(badCipher) },
        })
      ).rejects.toThrow();

      // Wrong salt
      const badSalt = b64ToBytes(envelope.saltB64);
      badSalt[0] ^= 0x01;
      await expect(
        decryptVaultBackup({
          passphrase: 'valid-passphrase-123',
          envelope: { ...envelope, saltB64: bytesToB64(badSalt) },
        })
      ).rejects.toThrow();

      // Wrong IV
      const badIv = b64ToBytes(envelope.ivB64);
      badIv[0] ^= 0x01;
      await expect(
        decryptVaultBackup({
          passphrase: 'valid-passphrase-123',
          envelope: { ...envelope, ivB64: bytesToB64(badIv) },
        })
      ).rejects.toThrow();

      // Truncated ciphertext
      await expect(
        decryptVaultBackup({
          passphrase: 'valid-passphrase-123',
          envelope: {
            ...envelope,
            ciphertextB64: bytesToB64(badCipher.subarray(0, 8)),
          },
        })
      ).rejects.toThrow();
    },
    20000
  );
});
