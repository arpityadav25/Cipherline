const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function strToBytes(str: string): Uint8Array {
  return encoder.encode(str);
}

export function bytesToStr(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

export function randomId(prefix = 'id'): string {
  const bytes = randomBytes(12);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export async function generateEcdhKeyPair(): Promise<{
  pubJwk: JsonWebKey;
  privJwk: JsonWebKey;
}> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { pubJwk, privJwk };
}

export async function generateEcdsaKeyPair(): Promise<{
  pubJwk: JsonWebKey;
  privJwk: JsonWebKey;
}> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { pubJwk, privJwk };
}

export async function signData(privJwk: JsonWebKey, data: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    'jwk',
    privJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    toBuffer(data)
  );
  return bytesToB64(new Uint8Array(sig));
}

export async function verifySignature(
  pubJwk: JsonWebKey,
  sigB64: string,
  data: Uint8Array
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      pubJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      toBuffer(b64ToBytes(sigB64)),
      toBuffer(data)
    );
  } catch {
    return false;
  }
}

export async function ecdhDeriveBits(
  privJwk: JsonWebKey,
  pubJwk: JsonWebKey
): Promise<Uint8Array> {
  const privKey = await crypto.subtle.importKey(
    'jwk',
    privJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    pubJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pubKey },
    privKey,
    256
  );
  return new Uint8Array(bits);
}

export async function hkdfDerive(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  byteLength: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toBuffer(ikm),
    'HKDF',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toBuffer(salt),
      info: toBuffer(strToBytes(info)),
    },
    keyMaterial,
    byteLength * 8
  );
  return new Uint8Array(bits);
}

export async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, toBuffer(data));
  return new Uint8Array(sig);
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const hash = await crypto.subtle.digest('SHA-256', toBuffer(data));
  return new Uint8Array(hash);
}

export async function aesGcmEncrypt(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  aad?: Uint8Array
): Promise<{ ivB64: string; ciphertextB64: string }> {
  const iv = randomBytes(12);
  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(keyBytes),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const params: AesGcmParams = aad
    ? { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(aad) }
    : { name: 'AES-GCM', iv: toBuffer(iv) };
  const encrypted = await crypto.subtle.encrypt(params, key, toBuffer(plaintext));
  return {
    ivB64: bytesToB64(iv),
    ciphertextB64: bytesToB64(new Uint8Array(encrypted)),
  };
}

export async function aesGcmDecrypt(
  keyBytes: Uint8Array,
  ivB64: string,
  ciphertextB64: string,
  aad?: Uint8Array
): Promise<Uint8Array> {
  const iv = b64ToBytes(ivB64);
  const ciphertext = b64ToBytes(ciphertextB64);
  const key = await crypto.subtle.importKey(
    'raw',
    toBuffer(keyBytes),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const params: AesGcmParams = aad
    ? { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(aad) }
    : { name: 'AES-GCM', iv: toBuffer(iv) };
  const decrypted = await crypto.subtle.decrypt(params, key, toBuffer(ciphertext));
  return new Uint8Array(decrypted);
}

export function canonicalJwkString(jwk: JsonWebKey): string {
  return JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
}

export async function computeSafetyNumber(
  localSignPub: JsonWebKey,
  remoteSignPub: JsonWebKey
): Promise<string> {
  const a = canonicalJwkString(localSignPub);
  const b = canonicalJwkString(remoteSignPub);
  const ordered = [a, b].sort().join('|');
  let digest = await sha256Bytes(strToBytes(ordered));
  // Key-stretching iterations for 60-digit Signal-style safety number
  for (let i = 0; i < 64; i++) {
    digest = await sha256Bytes(concatBytes(digest, strToBytes(ordered)));
  }
  const second = await sha256Bytes(concatBytes(digest, strToBytes('safety-v1')));
  const combined = concatBytes(digest, second);
  let digits = '';
  for (let i = 0; i < 30; i++) {
    const val = ((combined[i * 2] << 8) | combined[i * 2 + 1]) % 100;
    digits += val.toString().padStart(2, '0');
  }
  const groups: string[] = [];
  for (let i = 0; i < 60; i += 5) {
    groups.push(digits.slice(i, i + 5));
  }
  return groups.join(' ');
}
