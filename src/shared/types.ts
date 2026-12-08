export type VisualStyle = 'generic' | 'comic' | 'hacker';
export type AppearanceMode = 'light' | 'dark' | 'system';
export type LightPaletteId = 'red-beige-brown' | 'crimson-varden-cosmos';
export type DarkPaletteId = 'deep-blue-glacial-ocean' | 'sapphire-storm-frosted';

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface ThemePreferences {
  style: VisualStyle;
  mode: AppearanceMode;
  lightPalette?: LightPaletteId;
  darkPalette?: DarkPaletteId;
}

export interface PublicPreKeyBundle {
  uid: string;
  displayName: string;
  handle: string;
  photoUrl?: string;
  uniqueKey?: string;
  ikDhPub: string; // serialized JsonWebKey
  ikSignPub: string; // serialized JsonWebKey
  spkPub: string; // serialized JsonWebKey
  spkSig: string; // base64 ECDSA signature of spkPub
  spkId: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OneTimePreKeyRecord {
  opkId: string;
  ownerUid: string;
  pub: string;
  createdAt?: unknown;
}

export interface LocalIdentityBundle {
  uid: string;
  handle: string;
  displayName: string;
  uniqueKey?: string;
  ikDhPubJwk: JsonWebKey;
  ikDhPrivJwk: JsonWebKey;
  ikSignPubJwk: JsonWebKey;
  ikSignPrivJwk: JsonWebKey;
  spkId: number;
  spkPubJwk: JsonWebKey;
  spkPrivJwk: JsonWebKey;
  spkSigB64: string;
  opks: Record<string, { opkId: string; pubJwk: JsonWebKey; privJwk: JsonWebKey }>;
}

export interface X3dhHandshakeHeader {
  ikDhPub: string;
  ikSignPub: string;
  ekPub: string;
  opkId?: string;
}

export interface RatchetHeader {
  dhPub: string;
  pn: number;
  n: number;
  x3dh?: X3dhHandshakeHeader;
}

export interface DoubleRatchetState {
  conversationId: string;
  peerUid: string;
  peerIkSignPub: string;
  rootKeyB64: string;
  sendingChainKeyB64: string | null;
  receivingChainKeyB64: string | null;
  dhSelfPubJwk: JsonWebKey;
  dhSelfPrivJwk: JsonWebKey;
  dhRemotePubJwk: JsonWebKey | null;
  sendCount: number;
  recvCount: number;
  prevSendCount: number;
  skippedMessageKeys: Record<string, string>; // `${dhPubHash}:${n}` -> messageKeyB64
  pendingX3dhHeader?: X3dhHandshakeHeader;
  updatedAtMs: number;
}

export interface DecryptedAttachmentPointer {
  attachmentId: string;
  conversationId?: string;
  fileName: string;
  mimeType: string;
  size: number;
  fileKeyB64: string;
  ivB64: string;
  sha256B64: string;
}

export interface PlaintextMessagePayload {
  kind: 'text' | 'attachment';
  text: string;
  attachment?: DecryptedAttachmentPointer;
  sentAtMs: number;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  kind: 'text' | 'attachment';
  text: string;
  attachment?: DecryptedAttachmentPointer;
  status: MessageStatus;
  disappearingSeconds: number;
  expiresAtMs: number;
  reactions: Record<string, string>;
  createdAtMs: number;
  decryptionError?: string;
  verifiedSignature?: boolean;
}

export interface EncryptedMessageDoc {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  ciphertextB64: string;
  ivB64: string;
  header: RatchetHeader;
  status: 'sent' | 'delivered' | 'read';
  disappearingSeconds: number;
  expiresAtMs: number;
  reactions: Record<string, string>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationDoc {
  id: string;
  participants: [string, string];
  createdBy: string;
  disappearingSeconds: number;
  hiddenFor?: string[];
  clearedAtMsByUid?: Record<string, number>;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastMessageAt?: unknown;
}

export interface FriendRequestDoc {
  id: string;
  fromUid: string;
  toUid: string;
  participants: [string, string];
  fromName: string;
  fromPhotoUrl: string;
  fromUniqueKey: string;
  toName: string;
  toPhotoUrl: string;
  toUniqueKey: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendRecord {
  uid: string;
  ownerUid: string;
  displayName: string;
  handle: string;
  photoUrl: string;
  uniqueKey: string;
  requestId: string;
  createdAt?: unknown;
}

export interface AppNotificationDoc {
  id: string;
  ownerUid: string;
  type: 'friend_request' | 'friend_accepted';
  requestId: string;
  actorUid: string;
  actorName: string;
  actorPhotoUrl: string;
  actorUniqueKey: string;
  status: 'pending' | 'accepted' | 'rejected' | 'info';
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ContactVerificationRecord {
  peerUid: string;
  safetyNumber: string;
  verified: boolean;
  verifiedAtMs?: number;
  peerIkSignPub: string;
  nickname?: string;
  pinned?: boolean;
  blocked?: boolean;
}

export interface EncryptedBackupEnvelope {
  ownerId: string;
  version: number;
  kdf: 'argon2id';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  messageCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WsClientEvent =
  | { type: 'auth'; token: string }
  | { type: 'presence:ping'; status: 'online' | 'away' }
  | { type: 'typing:start'; conversationId: string; recipientId: string }
  | { type: 'typing:stop'; conversationId: string; recipientId: string }
  | { type: 'message:notify'; conversationId: string; recipientId: string; messageId: string }
  | { type: 'receipt:update'; conversationId: string; recipientId: string; messageId: string; status: 'delivered' | 'read' }
  | { type: 'notification:ping'; recipientId: string; kind: 'friend_request' | 'friend_accepted' };

export type WsServerEvent =
  | { type: 'auth:ok'; uid: string }
  | { type: 'auth:error'; message: string }
  | { type: 'presence:state'; onlineUids: string[] }
  | { type: 'presence:change'; uid: string; online: boolean }
  | { type: 'typing:state'; conversationId: string; uid: string; active: boolean }
  | { type: 'message:incoming'; conversationId: string; messageId: string; senderId: string }
  | { type: 'receipt:changed'; conversationId: string; messageId: string; status: 'delivered' | 'read' }
  | { type: 'notification:incoming'; kind: 'friend_request' | 'friend_accepted'; fromUid: string };

