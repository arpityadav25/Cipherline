import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  ContactVerificationRecord,
  DoubleRatchetState,
  LocalIdentityBundle,
  StoredMessage,
  ThemePreferences,
} from '../shared/types';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  bytesToStr,
  randomBytes,
  strToBytes,
} from '../crypto/primitives';

interface CipherlineVaultSchema extends DBSchema {
  meta: {
    key: string;
    value: { id: string; keyBytes: Uint8Array };
  };
  identity: {
    key: string;
    value: { uid: string; ivB64: string; ciphertextB64: string };
  };
  sessions: {
    key: string;
    value: { conversationId: string; ivB64: string; ciphertextB64: string; updatedAtMs: number };
  };
  messages: {
    key: string;
    value: {
      id: string;
      conversationId: string;
      createdAtMs: number;
      expiresAtMs: number;
      ivB64: string;
      ciphertextB64: string;
    };
    indexes: { 'by-conversation': string };
  };
  contacts: {
    key: string;
    value: ContactVerificationRecord;
  };
  preferences: {
    key: string;
    value: { id: string; prefs: ThemePreferences };
  };
}

const dbCache = new Map<string, IDBPDatabase<CipherlineVaultSchema>>();

async function getVaultDb(uid: string): Promise<IDBPDatabase<CipherlineVaultSchema>> {
  const existing = dbCache.get(uid);
  if (existing) return existing;

  const db = await openDB<CipherlineVaultSchema>(`cipherline-vault-${uid}`, 1, {
    upgrade(upgradeDb) {
      upgradeDb.createObjectStore('meta', { keyPath: 'id' });
      upgradeDb.createObjectStore('identity', { keyPath: 'uid' });
      upgradeDb.createObjectStore('sessions', { keyPath: 'conversationId' });
      const msgStore = upgradeDb.createObjectStore('messages', { keyPath: 'id' });
      msgStore.createIndex('by-conversation', 'conversationId');
      upgradeDb.createObjectStore('contacts', { keyPath: 'peerUid' });
      upgradeDb.createObjectStore('preferences', { keyPath: 'id' });
    },
  });
  dbCache.set(uid, db);
  return db;
}

async function getOrCreateLocalSealKey(uid: string): Promise<Uint8Array> {
  const db = await getVaultDb(uid);
  const existing = await db.get('meta', 'local-seal-key');
  if (existing) return existing.keyBytes;
  const keyBytes = randomBytes(32);
  await db.put('meta', { id: 'local-seal-key', keyBytes });
  return keyBytes;
}

export async function saveLocalIdentity(
  uid: string,
  bundle: LocalIdentityBundle
): Promise<void> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const { ivB64, ciphertextB64 } = await aesGcmEncrypt(
    sealKey,
    strToBytes(JSON.stringify(bundle))
  );
  await db.put('identity', { uid, ivB64, ciphertextB64 });
}

export async function loadLocalIdentity(
  uid: string
): Promise<LocalIdentityBundle | null> {
  const db = await getVaultDb(uid);
  const record = await db.get('identity', uid);
  if (!record) return null;
  const sealKey = await getOrCreateLocalSealKey(uid);
  const plain = await aesGcmDecrypt(sealKey, record.ivB64, record.ciphertextB64);
  return JSON.parse(bytesToStr(plain)) as LocalIdentityBundle;
}

export async function saveRatchetSession(
  uid: string,
  session: DoubleRatchetState
): Promise<void> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const { ivB64, ciphertextB64 } = await aesGcmEncrypt(
    sealKey,
    strToBytes(JSON.stringify(session))
  );
  await db.put('sessions', {
    conversationId: session.conversationId,
    ivB64,
    ciphertextB64,
    updatedAtMs: session.updatedAtMs,
  });
}

export async function loadRatchetSession(
  uid: string,
  conversationId: string
): Promise<DoubleRatchetState | null> {
  const db = await getVaultDb(uid);
  const record = await db.get('sessions', conversationId);
  if (!record) return null;
  const sealKey = await getOrCreateLocalSealKey(uid);
  const plain = await aesGcmDecrypt(sealKey, record.ivB64, record.ciphertextB64);
  return JSON.parse(bytesToStr(plain)) as DoubleRatchetState;
}

export async function loadAllRatchetSessions(
  uid: string
): Promise<DoubleRatchetState[]> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const records = await db.getAll('sessions');
  const results: DoubleRatchetState[] = [];
  for (const r of records) {
    const plain = await aesGcmDecrypt(sealKey, r.ivB64, r.ciphertextB64);
    results.push(JSON.parse(bytesToStr(plain)) as DoubleRatchetState);
  }
  return results;
}

export async function saveDecryptedMessage(
  uid: string,
  msg: StoredMessage
): Promise<void> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const { ivB64, ciphertextB64 } = await aesGcmEncrypt(
    sealKey,
    strToBytes(JSON.stringify(msg))
  );
  await db.put('messages', {
    id: msg.id,
    conversationId: msg.conversationId,
    createdAtMs: msg.createdAtMs,
    expiresAtMs: msg.expiresAtMs,
    ivB64,
    ciphertextB64,
  });
}

export async function loadConversationMessages(
  uid: string,
  conversationId: string
): Promise<StoredMessage[]> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const records = await db.getAllFromIndex(
    'messages',
    'by-conversation',
    conversationId
  );
  const out: StoredMessage[] = [];
  const now = Date.now();
  for (const r of records) {
    if (r.expiresAtMs > 0 && r.expiresAtMs <= now) {
      await db.delete('messages', r.id);
      continue;
    }
    const plain = await aesGcmDecrypt(sealKey, r.ivB64, r.ciphertextB64);
    out.push(JSON.parse(bytesToStr(plain)) as StoredMessage);
  }
  return out.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function loadAllStoredMessages(uid: string): Promise<StoredMessage[]> {
  const db = await getVaultDb(uid);
  const sealKey = await getOrCreateLocalSealKey(uid);
  const records = await db.getAll('messages');
  const out: StoredMessage[] = [];
  const now = Date.now();
  for (const r of records) {
    if (r.expiresAtMs > 0 && r.expiresAtMs <= now) {
      await db.delete('messages', r.id);
      continue;
    }
    const plain = await aesGcmDecrypt(sealKey, r.ivB64, r.ciphertextB64);
    out.push(JSON.parse(bytesToStr(plain)) as StoredMessage);
  }
  return out.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function deleteStoredMessage(uid: string, messageId: string): Promise<void> {
  const db = await getVaultDb(uid);
  await db.delete('messages', messageId);
}

export async function saveContactVerification(
  uid: string,
  record: ContactVerificationRecord
): Promise<void> {
  const db = await getVaultDb(uid);
  await db.put('contacts', record);
}

export async function loadContactVerification(
  uid: string,
  peerUid: string
): Promise<ContactVerificationRecord | null> {
  const db = await getVaultDb(uid);
  return (await db.get('contacts', peerUid)) ?? null;
}

export async function loadAllContactVerifications(
  uid: string
): Promise<ContactVerificationRecord[]> {
  const db = await getVaultDb(uid);
  return db.getAll('contacts');
}

export async function clearConversationMessages(
  uid: string,
  conversationId: string
): Promise<void> {
  const db = await getVaultDb(uid);
  const records = await db.getAllFromIndex(
    'messages',
    'by-conversation',
    conversationId
  );
  const tx = db.transaction('messages', 'readwrite');
  for (const r of records) {
    await tx.store.delete(r.id);
  }
  await tx.done;
}

export async function deleteContactVerification(
  uid: string,
  peerUid: string
): Promise<void> {
  const db = await getVaultDb(uid);
  await db.delete('contacts', peerUid);
}

export async function wipeEntireUserVault(uid: string): Promise<void> {
  const existing = dbCache.get(uid);
  if (existing) {
    existing.close();
    dbCache.delete(uid);
  }
  await deleteDB(`cipherline-vault-${uid}`);
}

