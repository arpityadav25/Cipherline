import { describe, expect, it } from 'vitest';
import {
  decryptAttachmentBytes,
  encryptAttachmentFile,
  inferAttachmentMimeType,
  isImageAttachment,
} from '../src/crypto/attachments';
import { b64ToBytes, bytesToB64 } from '../src/crypto/primitives';
import type { DecryptedAttachmentPointer } from '../src/shared/types';

// Minimal valid 1x1 PNG header + bytes
const SAMPLE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59,
  0xe7, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('Attachment encryption, decryption & integrity', () => {
  it('encrypts and decrypts a PNG image byte-for-byte with inferred MIME preservation', async () => {
    const file = new File([SAMPLE_PNG_BYTES], 'photo.png', { type: 'image/png' });
    const { encryptedBlob, encryptedBytes, pointerMeta } = await encryptAttachmentFile(file);

    expect(encryptedBlob.type).toBe('application/octet-stream');
    expect(encryptedBytes.byteLength).toBeGreaterThan(SAMPLE_PNG_BYTES.byteLength);
    expect(pointerMeta.mimeType).toBe('image/png');
    expect(pointerMeta.size).toBe(SAMPLE_PNG_BYTES.byteLength);

    const pointer: DecryptedAttachmentPointer = {
      ...pointerMeta,
      attachmentId: 'att_png_1',
      conversationId: 'alice__bob',
    };

    const decryptedBlob = await decryptAttachmentBytes({
      encryptedBytes,
      pointer,
    });
    expect(decryptedBlob.type).toBe('image/png');
    const roundTripped = new Uint8Array(await decryptedBlob.arrayBuffer());
    expect(Array.from(roundTripped)).toEqual(Array.from(SAMPLE_PNG_BYTES));
  });

  it('encrypts and decrypts arbitrary binary payloads byte-for-byte', async () => {
    const raw = new Uint8Array(2048);
    for (let i = 0; i < raw.length; i++) {
      raw[i] = (i * 31) & 0xff;
    }
    const file = new File([raw], 'archive.bin', { type: 'application/octet-stream' });
    const { encryptedBytes, pointerMeta } = await encryptAttachmentFile(file);

    const decryptedBlob = await decryptAttachmentBytes({
      encryptedBytes,
      pointer: { ...pointerMeta, attachmentId: 'att_bin_1' },
    });
    const out = new Uint8Array(await decryptedBlob.arrayBuffer());
    expect(out.byteLength).toBe(raw.byteLength);
    expect(Array.from(out)).toEqual(Array.from(raw));
  });

  it('fails decryption on wrong key, wrong IV, corrupted ciphertext, truncated payload, or empty payload', async () => {
    const file = new File([SAMPLE_PNG_BYTES], 'secret.png', { type: 'image/png' });
    const { encryptedBytes, pointerMeta } = await encryptAttachmentFile(file);
    const pointer: DecryptedAttachmentPointer = {
      ...pointerMeta,
      attachmentId: 'att_err_1',
    };

    // Wrong file key
    const badKey = b64ToBytes(pointer.fileKeyB64);
    badKey[0] ^= 0xff;
    await expect(
      decryptAttachmentBytes({
        encryptedBytes,
        pointer: { ...pointer, fileKeyB64: bytesToB64(badKey) },
      })
    ).rejects.toThrow();

    // Wrong IV
    const badIv = b64ToBytes(pointer.ivB64);
    badIv[0] ^= 0xff;
    await expect(
      decryptAttachmentBytes({
        encryptedBytes,
        pointer: { ...pointer, ivB64: bytesToB64(badIv) },
      })
    ).rejects.toThrow();

    // Corrupted ciphertext byte
    const corrupted = new Uint8Array(encryptedBytes);
    corrupted[Math.floor(corrupted.length / 2)] ^= 0x42;
    await expect(
      decryptAttachmentBytes({
        encryptedBytes: corrupted,
        pointer,
      })
    ).rejects.toThrow();

    // Truncated payload
    await expect(
      decryptAttachmentBytes({
        encryptedBytes: encryptedBytes.subarray(0, encryptedBytes.length - 8),
        pointer,
      })
    ).rejects.toThrow();

    // Empty payload
    await expect(
      decryptAttachmentBytes({
        encryptedBytes: new Uint8Array(0),
        pointer,
      })
    ).rejects.toThrow(/empty/i);
  });

  it('rejects decrypted payload when SHA-256 integrity digest does not match', async () => {
    const file = new File([SAMPLE_PNG_BYTES], 'checked.png', { type: 'image/png' });
    const { encryptedBytes, pointerMeta } = await encryptAttachmentFile(file);
    const wrongHash = b64ToBytes(pointerMeta.sha256B64);
    wrongHash[0] ^= 0x01;

    await expect(
      decryptAttachmentBytes({
        encryptedBytes,
        pointer: {
          ...pointerMeta,
          attachmentId: 'att_hash_mismatch',
          sha256B64: bytesToB64(wrongHash),
        },
      })
    ).rejects.toThrow(/integrity verification failed/i);
  });

  it('infers image MIME types from filename extensions when MIME is missing or generic', () => {
    expect(inferAttachmentMimeType('', 'avatar.webp')).toBe('image/webp');
    expect(inferAttachmentMimeType('application/octet-stream', 'photo.JPEG')).toBe(
      'image/jpeg'
    );
    expect(inferAttachmentMimeType('application/pdf', 'doc.pdf')).toBe('application/pdf');
    expect(isImageAttachment({ mimeType: 'application/octet-stream', fileName: 'pic.png' })).toBe(
      true
    );
    expect(isImageAttachment({ mimeType: 'application/pdf', fileName: 'pic.pdf' })).toBe(
      false
    );
  });
});
