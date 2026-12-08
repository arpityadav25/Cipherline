import type {
  LocalIdentityBundle,
  PublicPreKeyBundle,
  X3dhHandshakeHeader,
} from '../shared/types';
import {
  canonicalJwkString,
  concatBytes,
  ecdhDeriveBits,
  generateEcdhKeyPair,
  generateEcdsaKeyPair,
  hkdfDerive,
  randomId,
  signData,
  strToBytes,
  verifySignature,
} from './primitives';

const X3DH_INFO = 'Cipherline-X3DH-P256-v1';
const X3DH_SALT = new Uint8Array(32); // 32 zero bytes per Signal X3DH spec

export async function createLocalIdentityBundle(params: {
  uid: string;
  handle: string;
  displayName: string;
  opkCount?: number;
}): Promise<LocalIdentityBundle> {
  const [ikDh, ikSign, spk] = await Promise.all([
    generateEcdhKeyPair(),
    generateEcdsaKeyPair(),
    generateEcdhKeyPair(),
  ]);

  const spkCanonical = canonicalJwkString(spk.pubJwk);
  const spkSigB64 = await signData(ikSign.privJwk, strToBytes(spkCanonical));

  const opkCount = params.opkCount ?? 10;
  const opks: LocalIdentityBundle['opks'] = {};
  const opkPairs = await Promise.all(
    Array.from({ length: opkCount }, () => generateEcdhKeyPair())
  );
  for (const kp of opkPairs) {
    const opkId = randomId('opk');
    opks[opkId] = {
      opkId,
      pubJwk: kp.pubJwk,
      privJwk: kp.privJwk,
    };
  }

  return {
    uid: params.uid,
    handle: params.handle,
    displayName: params.displayName,
    ikDhPubJwk: ikDh.pubJwk,
    ikDhPrivJwk: ikDh.privJwk,
    ikSignPubJwk: ikSign.pubJwk,
    ikSignPrivJwk: ikSign.privJwk,
    spkId: 1,
    spkPubJwk: spk.pubJwk,
    spkPrivJwk: spk.privJwk,
    spkSigB64,
    opks,
  };
}

export async function generateOneTimePreKeysBatch(
  count = 8
): Promise<Array<{ opkId: string; pubJwk: JsonWebKey; privJwk: JsonWebKey }>> {
  const pairs = await Promise.all(
    Array.from({ length: count }, () => generateEcdhKeyPair())
  );
  return pairs.map((kp) => ({
    opkId: randomId('opk'),
    pubJwk: kp.pubJwk,
    privJwk: kp.privJwk,
  }));
}

export async function verifyPeerPreKeyBundle(
  bundle: PublicPreKeyBundle
): Promise<boolean> {
  try {
    const ikSignPub = JSON.parse(bundle.ikSignPub) as JsonWebKey;
    const spkPub = JSON.parse(bundle.spkPub) as JsonWebKey;
    const spkCanonical = canonicalJwkString(spkPub);
    return await verifySignature(ikSignPub, bundle.spkSig, strToBytes(spkCanonical));
  } catch {
    return false;
  }
}

export async function x3dhInitiate(params: {
  localIdentity: LocalIdentityBundle;
  peerBundle: PublicPreKeyBundle;
  peerOpk?: { opkId: string; pub: string } | null;
}): Promise<{
  sharedSecret: Uint8Array;
  x3dhHeader: X3dhHandshakeHeader;
  peerSpkPubJwk: JsonWebKey;
  peerIkSignPubJwk: JsonWebKey;
}> {
  const verified = await verifyPeerPreKeyBundle(params.peerBundle);
  if (!verified) {
    throw new Error('Peer signed prekey signature verification failed.');
  }

  const peerIkDhPub = JSON.parse(params.peerBundle.ikDhPub) as JsonWebKey;
  const peerIkSignPub = JSON.parse(params.peerBundle.ikSignPub) as JsonWebKey;
  const peerSpkPub = JSON.parse(params.peerBundle.spkPub) as JsonWebKey;

  const ephemeral = await generateEcdhKeyPair();

  const dh1 = await ecdhDeriveBits(params.localIdentity.ikDhPrivJwk, peerSpkPub);
  const dh2 = await ecdhDeriveBits(ephemeral.privJwk, peerIkDhPub);
  const dh3 = await ecdhDeriveBits(ephemeral.privJwk, peerSpkPub);

  let ikm: Uint8Array;
  if (params.peerOpk) {
    const peerOpkPub = JSON.parse(params.peerOpk.pub) as JsonWebKey;
    const dh4 = await ecdhDeriveBits(ephemeral.privJwk, peerOpkPub);
    ikm = concatBytes(dh1, dh2, dh3, dh4);
  } else {
    ikm = concatBytes(dh1, dh2, dh3);
  }

  const sharedSecret = await hkdfDerive(ikm, X3DH_SALT, X3DH_INFO, 32);

  const x3dhHeader: X3dhHandshakeHeader = {
    ikDhPub: canonicalJwkString(params.localIdentity.ikDhPubJwk),
    ikSignPub: canonicalJwkString(params.localIdentity.ikSignPubJwk),
    ekPub: canonicalJwkString(ephemeral.pubJwk),
    ...(params.peerOpk ? { opkId: params.peerOpk.opkId } : {}),
  };

  return {
    sharedSecret,
    x3dhHeader,
    peerSpkPubJwk: peerSpkPub,
    peerIkSignPubJwk: peerIkSignPub,
  };
}

export async function x3dhRespond(params: {
  localIdentity: LocalIdentityBundle;
  x3dhHeader: X3dhHandshakeHeader;
}): Promise<{
  sharedSecret: Uint8Array;
  peerIkSignPubJwk: JsonWebKey;
}> {
  const peerIkDhPub = JSON.parse(params.x3dhHeader.ikDhPub) as JsonWebKey;
  const peerIkSignPub = JSON.parse(params.x3dhHeader.ikSignPub) as JsonWebKey;
  const peerEkPub = JSON.parse(params.x3dhHeader.ekPub) as JsonWebKey;

  const dh1 = await ecdhDeriveBits(params.localIdentity.spkPrivJwk, peerIkDhPub);
  const dh2 = await ecdhDeriveBits(params.localIdentity.ikDhPrivJwk, peerEkPub);
  const dh3 = await ecdhDeriveBits(params.localIdentity.spkPrivJwk, peerEkPub);

  let ikm: Uint8Array;
  if (params.x3dhHeader.opkId && params.localIdentity.opks[params.x3dhHeader.opkId]) {
    const opkPriv = params.localIdentity.opks[params.x3dhHeader.opkId].privJwk;
    const dh4 = await ecdhDeriveBits(opkPriv, peerEkPub);
    ikm = concatBytes(dh1, dh2, dh3, dh4);
  } else {
    ikm = concatBytes(dh1, dh2, dh3);
  }

  const sharedSecret = await hkdfDerive(ikm, X3DH_SALT, X3DH_INFO, 32);
  return {
    sharedSecret,
    peerIkSignPubJwk: peerIkSignPub,
  };
}
