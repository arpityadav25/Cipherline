/**
 * Verification specification for Cipherline Firestore security rules.
 * Tests the Dirty Dozen payloads against the Eight Pillars.
 */
export interface SecurityTestCase {
  id: string;
  description: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actorUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    description: 'Shadow field injection on usersPublic',
    collectionPath: 'usersPublic/alice',
    operation: 'create',
    actorUid: 'alice',
    emailVerified: true,
    payload: { uid: 'alice', displayName: 'Alice', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Unverified email blocked from publishing keys',
    collectionPath: 'usersPublic/alice',
    operation: 'create',
    actorUid: 'alice',
    emailVerified: false,
    payload: { uid: 'alice', displayName: 'Alice', handle: 'alice' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    description: 'Cross-user PII profile read denied',
    collectionPath: 'users/alice/private/profile',
    operation: 'get',
    actorUid: 'bob',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    description: 'Message senderId spoofing denied',
    collectionPath: 'conversations/alice__bob/messages/msg1',
    operation: 'create',
    actorUid: 'bob',
    emailVerified: true,
    payload: { id: 'msg1', conversationId: 'alice__bob', senderId: 'alice', recipientId: 'bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    description: 'Orphan message creation without parent conversation denied',
    collectionPath: 'conversations/nonexistent/messages/msg1',
    operation: 'create',
    actorUid: 'alice',
    emailVerified: true,
    payload: { id: 'msg1', conversationId: 'nonexistent', senderId: 'alice', recipientId: 'bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'Non-participant read on conversation denied',
    collectionPath: 'conversations/alice__bob',
    operation: 'get',
    actorUid: 'charlie',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Conversation with duplicate participants denied',
    collectionPath: 'conversations/alice__alice',
    operation: 'create',
    actorUid: 'alice',
    emailVerified: true,
    payload: { id: 'alice__alice', participants: ['alice', 'alice'], createdBy: 'alice' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    description: 'Oversized document ID poisoning denied',
    collectionPath: `usersPublic/${'a'.repeat(200)}`,
    operation: 'create',
    actorUid: 'alice',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    description: 'Client timestamp spoofing denied',
    collectionPath: 'conversations/alice__bob/messages/msg2',
    operation: 'create',
    actorUid: 'alice',
    emailVerified: true,
    payload: { id: 'msg2', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    description: 'Ciphertext mutation during receipt update denied',
    collectionPath: 'conversations/alice__bob/messages/msg1',
    operation: 'update',
    actorUid: 'bob',
    emailVerified: true,
    payload: { status: 'read', ciphertextB64: 'tampered_ciphertext_value' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Cross-user Argon2id backup read denied',
    collectionPath: 'users/alice/backups/primary',
    operation: 'get',
    actorUid: 'bob',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Unscoped conversation list denied',
    collectionPath: 'conversations',
    operation: 'list',
    actorUid: 'charlie',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
];
