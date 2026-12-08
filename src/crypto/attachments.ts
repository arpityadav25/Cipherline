import type { DecryptedAttachmentPointer } from '../shared/types';
import {
  b64ToBytes,
  bytesToB64,
  randomBytes,
  sha256Bytes,
  toBuffer,
} from './primitives';

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

export function inferAttachmentMimeType(
  mimeType: string | undefined,
  fileName: string
): string {
  const clean = (mimeType || '').trim().toLowerCase();
  if (clean && clean !== 'application/octet-stream') {
    return clean;
  }
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return EXT_TO_MIME[ext] || clean || 'application/octet-stream';
}

export function isImageAttachment(
  pointer: Pick<DecryptedAttachmentPointer, 'mimeType' | 'fileName'>
): boolean {
  const inferred = inferAttachmentMimeType(pointer.mimeType, pointer.fileName);
  return inferred.startsWith('image/');
}

export async function encryptAttachmentFile(file: File): Promise<{
  encryptedBlob: Blob;
  encryptedBytes: Uint8Array;
  pointerMeta: Omit<DecryptedAttachmentPointer, 'attachmentId'>;
}> {
  const fileKey = randomBytes(32);
  const iv = randomBytes(12);
  const plainBytes = new Uint8Array(await file.arrayBuffer());
  const digest = await sha256Bytes(plainBytes);
  const mimeType = inferAttachmentMimeType(file.type, file.name);

  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(fileKey),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBuffer(iv) },
    key,
    toBuffer(plainBytes)
  );

  const encryptedBytes = new Uint8Array(encrypted);

  return {
    encryptedBlob: new Blob([encryptedBytes], { type: 'application/octet-stream' }),
    encryptedBytes,
    pointerMeta: {
      fileName: file.name,
      mimeType,
      size: file.size,
      fileKeyB64: bytesToB64(fileKey),
      ivB64: bytesToB64(iv),
      sha256B64: bytesToB64(digest),
    },
  };
}

export async function decryptAttachmentBytes(params: {
  encryptedBytes: Uint8Array;
  pointer: DecryptedAttachmentPointer;
}): Promise<Blob> {
  if (params.encryptedBytes.byteLength === 0) {
    throw new Error('Encrypted attachment payload is empty.');
  }

  const fileKey = b64ToBytes(params.pointer.fileKeyB64);
  const iv = b64ToBytes(params.pointer.ivB64);

  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(fileKey),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );

  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBuffer(iv) },
    key,
    toBuffer(params.encryptedBytes)
  );

  const plainBytes = new Uint8Array(plainBuffer);
  const digest = await sha256Bytes(plainBytes);
  if (bytesToB64(digest) !== params.pointer.sha256B64) {
    throw new Error('Encrypted attachment integrity verification failed.');
  }

  const mimeType = inferAttachmentMimeType(
    params.pointer.mimeType,
    params.pointer.fileName
  );
  return new Blob([plainBytes], { type: mimeType });
}
