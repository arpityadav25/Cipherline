import { argon2id } from 'hash-wasm';
import type {
  ContactVerificationRecord,
  DoubleRatchetState,
  EncryptedBackupEnvelope,
  LocalIdentityBundle,
  StoredMessage,
} from '../shared/types';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  b64ToBytes,
  bytesToB64,
  bytesToStr,
  randomBytes,
  strToBytes,
} from './primitives';

export interface VaultBackupPayload {
  version: number;
  exportedAtMs: number;
  identity: LocalIdentityBundle;
  sessions: DoubleRatchetState[];
  messages: StoredMessage[];
  contacts: ContactVerificationRecord[];
}

const BACKUP_AAD = 'Cipherline-Argon2id-Backup-v1';

async function deriveArgon2idKey(
  passphrase: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  const hashBytes = await argon2id({
    password: passphrase,
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 65536, // 64 MiB
    hashLength: 32,
    outputType: 'binary',
  });
  return hashBytes;
}

export async function encryptVaultBackup(params: {
  ownerId: string;
  passphrase: string;
  payload: VaultBackupPayload;
}): Promise<EncryptedBackupEnvelope> {
  if (params.passphrase.trim().length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters.');
  }
  const salt = randomBytes(16);
  const key = await deriveArgon2idKey(params.passphrase, salt);
  const serialized = strToBytes(JSON.stringify(params.payload));
  const { ivB64, ciphertextB64 } = await aesGcmEncrypt(
    key,
    serialized,
    strToBytes(BACKUP_AAD)
  );

  return {
    ownerId: params.ownerId,
    version: 1,
    kdf: 'argon2id',
    saltB64: bytesToB64(salt),
    ivB64,
    ciphertextB64,
    messageCount: params.payload.messages.length,
  };
}

export async function decryptVaultBackup(params: {
  passphrase: string;
  envelope: EncryptedBackupEnvelope;
}): Promise<VaultBackupPayload> {
  const salt = b64ToBytes(params.envelope.saltB64);
  const key = await deriveArgon2idKey(params.passphrase, salt);
  const plainBytes = await aesGcmDecrypt(
    key,
    params.envelope.ivB64,
    params.envelope.ciphertextB64,
    strToBytes(BACKUP_AAD)
  );
  return JSON.parse(bytesToStr(plainBytes)) as VaultBackupPayload;
}
