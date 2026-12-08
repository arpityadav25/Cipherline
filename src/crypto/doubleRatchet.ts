import type {
  DoubleRatchetState,
  RatchetHeader,
  X3dhHandshakeHeader,
} from '../shared/types';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  b64ToBytes,
  bytesToB64,
  bytesToStr,
  canonicalJwkString,
  ecdhDeriveBits,
  generateEcdhKeyPair,
  hkdfDerive,
  hmacSha256,
  strToBytes,
} from './primitives';

const MAX_SKIP = 50;
const RK_INFO = 'Cipherline-DoubleRatchet-RK-v1';

async function kdfRootKey(
  rootKey: Uint8Array,
  dhOutput: Uint8Array
): Promise<{ nextRootKey: Uint8Array; chainKey: Uint8Array }> {
  const derived = await hkdfDerive(dhOutput, rootKey, RK_INFO, 64);
  return {
    nextRootKey: derived.subarray(0, 32),
    chainKey: derived.subarray(32, 64),
  };
}

async function kdfChainKey(
  chainKey: Uint8Array
): Promise<{ nextChainKey: Uint8Array; messageKey: Uint8Array }> {
  const messageKey = await hmacSha256(chainKey, new Uint8Array([0x01]));
  const nextChainKey = await hmacSha256(chainKey, new Uint8Array([0x02]));
  return { nextChainKey, messageKey };
}

function buildAad(
  conversationId: string,
  senderId: string,
  header: RatchetHeader
): Uint8Array {
  return strToBytes(
    JSON.stringify({
      conversationId,
      senderId,
      dhPub: header.dhPub,
      pn: header.pn,
      n: header.n,
    })
  );
}

function skippedKeyId(dhPubJwk: JsonWebKey, n: number): string {
  return `${canonicalJwkString(dhPubJwk)}:${n}`;
}

export async function initSenderRatchet(params: {
  conversationId: string;
  peerUid: string;
  peerIkSignPub: string;
  sharedSecret: Uint8Array;
  peerSpkPubJwk: JsonWebKey;
  x3dhHeader: X3dhHandshakeHeader;
}): Promise<DoubleRatchetState> {
  const dhSelf = await generateEcdhKeyPair();
  const dhOut = await ecdhDeriveBits(dhSelf.privJwk, params.peerSpkPubJwk);
  const { nextRootKey, chainKey } = await kdfRootKey(params.sharedSecret, dhOut);

  return {
    conversationId: params.conversationId,
    peerUid: params.peerUid,
    peerIkSignPub: params.peerIkSignPub,
    rootKeyB64: bytesToB64(nextRootKey),
    sendingChainKeyB64: bytesToB64(chainKey),
    receivingChainKeyB64: null,
    dhSelfPubJwk: dhSelf.pubJwk,
    dhSelfPrivJwk: dhSelf.privJwk,
    dhRemotePubJwk: params.peerSpkPubJwk,
    sendCount: 0,
    recvCount: 0,
    prevSendCount: 0,
    skippedMessageKeys: {},
    pendingX3dhHeader: params.x3dhHeader,
    updatedAtMs: Date.now(),
  };
}

export async function initReceiverRatchet(params: {
  conversationId: string;
  peerUid: string;
  peerIkSignPub: string;
  sharedSecret: Uint8Array;
  localSpkPubJwk: JsonWebKey;
  localSpkPrivJwk: JsonWebKey;
}): Promise<DoubleRatchetState> {
  return {
    conversationId: params.conversationId,
    peerUid: params.peerUid,
    peerIkSignPub: params.peerIkSignPub,
    rootKeyB64: bytesToB64(params.sharedSecret),
    sendingChainKeyB64: null,
    receivingChainKeyB64: null,
    dhSelfPubJwk: params.localSpkPubJwk,
    dhSelfPrivJwk: params.localSpkPrivJwk,
    dhRemotePubJwk: null,
    sendCount: 0,
    recvCount: 0,
    prevSendCount: 0,
    skippedMessageKeys: {},
    updatedAtMs: Date.now(),
  };
}

export async function ratchetEncrypt(params: {
  state: DoubleRatchetState;
  senderId: string;
  plaintext: string;
}): Promise<{
  nextState: DoubleRatchetState;
  header: RatchetHeader;
  ivB64: string;
  ciphertextB64: string;
}> {
  const nextState: DoubleRatchetState = {
    ...params.state,
    skippedMessageKeys: { ...params.state.skippedMessageKeys },
  };

  // If responder hasn't initialized sending chain yet, perform DH step
  if (!nextState.sendingChainKeyB64) {
    if (!nextState.dhRemotePubJwk) {
      throw new Error('Cannot encrypt without remote ratchet public key.');
    }
    const freshDh = await generateEcdhKeyPair();
    nextState.prevSendCount = nextState.sendCount;
    nextState.sendCount = 0;
    nextState.dhSelfPubJwk = freshDh.pubJwk;
    nextState.dhSelfPrivJwk = freshDh.privJwk;
    const dhOut = await ecdhDeriveBits(freshDh.privJwk, nextState.dhRemotePubJwk);
    const { nextRootKey, chainKey } = await kdfRootKey(
      b64ToBytes(nextState.rootKeyB64),
      dhOut
    );
    nextState.rootKeyB64 = bytesToB64(nextRootKey);
    nextState.sendingChainKeyB64 = bytesToB64(chainKey);
  }

  const { nextChainKey, messageKey } = await kdfChainKey(
    b64ToBytes(nextState.sendingChainKeyB64!)
  );
  nextState.sendingChainKeyB64 = bytesToB64(nextChainKey);

  const header: RatchetHeader = {
    dhPub: canonicalJwkString(nextState.dhSelfPubJwk),
    pn: nextState.prevSendCount,
    n: nextState.sendCount,
    ...(nextState.pendingX3dhHeader ? { x3dh: nextState.pendingX3dhHeader } : {}),
  };

  nextState.sendCount += 1;
  // Clear pending X3DH handshake header once consumed by first outgoing message
  delete nextState.pendingX3dhHeader;
  nextState.updatedAtMs = Date.now();

  const aad = buildAad(nextState.conversationId, params.senderId, header);
  const { ivB64, ciphertextB64 } = await aesGcmEncrypt(
    messageKey,
    strToBytes(params.plaintext),
    aad
  );

  return { nextState, header, ivB64, ciphertextB64 };
}

async function skipMessageKeys(
  state: DoubleRatchetState,
  until: number
): Promise<void> {
  if (!state.receivingChainKeyB64 || !state.dhRemotePubJwk) return;
  if (state.recvCount + MAX_SKIP < until) {
    throw new Error('Exceeded maximum skipped message keys window.');
  }
  let chainKey = b64ToBytes(state.receivingChainKeyB64);
  while (state.recvCount < until) {
    const step = await kdfChainKey(chainKey);
    chainKey = step.nextChainKey;
    const keyId = skippedKeyId(state.dhRemotePubJwk, state.recvCount);
    state.skippedMessageKeys[keyId] = bytesToB64(step.messageKey);
    state.recvCount += 1;
  }
  state.receivingChainKeyB64 = bytesToB64(chainKey);
}

export async function ratchetDecrypt(params: {
  state: DoubleRatchetState;
  senderId: string;
  header: RatchetHeader;
  ivB64: string;
  ciphertextB64: string;
}): Promise<{
  nextState: DoubleRatchetState;
  plaintext: string;
}> {
  const nextState: DoubleRatchetState = {
    ...params.state,
    skippedMessageKeys: { ...params.state.skippedMessageKeys },
  };

  const remoteDhJwk = JSON.parse(params.header.dhPub) as JsonWebKey;
  const aad = buildAad(nextState.conversationId, params.senderId, params.header);

  // 1. Check skipped keys cache first
  const skipId = skippedKeyId(remoteDhJwk, params.header.n);
  if (nextState.skippedMessageKeys[skipId]) {
    const mk = b64ToBytes(nextState.skippedMessageKeys[skipId]);
    delete nextState.skippedMessageKeys[skipId];
    const pt = await aesGcmDecrypt(mk, params.ivB64, params.ciphertextB64, aad);
    nextState.updatedAtMs = Date.now();
    return { nextState, plaintext: bytesToStr(pt) };
  }

  // 2. Check if DH ratchet step is needed
  const currentRemoteCanonical = nextState.dhRemotePubJwk
    ? canonicalJwkString(nextState.dhRemotePubJwk)
    : null;
  const incomingCanonical = canonicalJwkString(remoteDhJwk);

  if (currentRemoteCanonical !== incomingCanonical) {
    await skipMessageKeys(nextState, params.header.pn);

    nextState.prevSendCount = nextState.sendCount;
    nextState.sendCount = 0;
    nextState.recvCount = 0;
    nextState.dhRemotePubJwk = remoteDhJwk;

    const dhRecv = await ecdhDeriveBits(nextState.dhSelfPrivJwk, remoteDhJwk);
    const recvRoot = await kdfRootKey(b64ToBytes(nextState.rootKeyB64), dhRecv);
    nextState.rootKeyB64 = bytesToB64(recvRoot.nextRootKey);
    nextState.receivingChainKeyB64 = bytesToB64(recvRoot.chainKey);

    const freshDh = await generateEcdhKeyPair();
    nextState.dhSelfPubJwk = freshDh.pubJwk;
    nextState.dhSelfPrivJwk = freshDh.privJwk;
    const dhSend = await ecdhDeriveBits(freshDh.privJwk, remoteDhJwk);
    const sendRoot = await kdfRootKey(recvRoot.nextRootKey, dhSend);
    nextState.rootKeyB64 = bytesToB64(sendRoot.nextRootKey);
    nextState.sendingChainKeyB64 = bytesToB64(sendRoot.chainKey);
  }

  // 3. Advance receiving chain to n
  await skipMessageKeys(nextState, params.header.n);

  if (!nextState.receivingChainKeyB64) {
    throw new Error('Missing receiving chain key during ratchet decryption.');
  }

  const step = await kdfChainKey(b64ToBytes(nextState.receivingChainKeyB64));
  nextState.receivingChainKeyB64 = bytesToB64(step.nextChainKey);
  nextState.recvCount += 1;
  nextState.updatedAtMs = Date.now();

  const pt = await aesGcmDecrypt(
    step.messageKey,
    params.ivB64,
    params.ciphertextB64,
    aad
  );

  return { nextState, plaintext: bytesToStr(pt) };
}
