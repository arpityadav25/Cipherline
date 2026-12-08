import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicPreKeyBundle } from '../src/shared/types';
const { mockDb, wsSendSpy } = await vi.hoisted(async () => {
  const { InMemoryTransactionalFirestore } = await import(
    './helpers/mockFirestoreTx'
  );
  return {
    mockDb: new InMemoryTransactionalFirestore(),
    wsSendSpy: vi.fn(),
  };
});

vi.mock('firebase/firestore', () => mockDb.createSdkMock());
vi.mock('../src/services/wsClient', () => ({
  wsClient: {
    send: wsSendSpy,
  },
}));

import {
  buildPairId,
  getRelationshipStatus,
  removeFriendContact,
  respondToFriendRequest,
  sendFriendRequest,
} from '../src/services/firestoreService';

function seedUser(uid: string, uniqueKey: string): PublicPreKeyBundle {
  const bundle: PublicPreKeyBundle = {
    uid,
    displayName: uid.toUpperCase(),
    handle: `handle_${uid}`,
    photoUrl: '',
    uniqueKey,
    ikDhPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: `x_${uid}`, y: `y_${uid}` }),
    ikSignPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: `sx_${uid}`, y: `sy_${uid}` }),
    spkPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: `px_${uid}`, y: `py_${uid}` }),
    spkSig: 'sig_test_value_1234567890',
    spkId: 1,
  };
  mockDb.seedDoc(`usersPublic/${uid}`, bundle as unknown as Record<string, unknown>);
  mockDb.seedDoc(`userKeys/${uniqueKey}`, { key: uniqueKey, uid, createdAt: 1000 });
  return bundle;
}

describe('Friend requests & relationship transitions', () => {
  beforeEach(() => {
    mockDb.reset();
    wsSendSpy.mockReset();
  });

  it('sends a friend request, creates pending notification + WS ping, and accepts mutually', async () => {
    const alice = seedUser('alice', '111222333');
    const bob = seedUser('bob', '444555666');
    const pairId = buildPairId(alice.uid, bob.uid);

    expect(await getRelationshipStatus(alice.uid, bob.uid)).toEqual({ kind: 'none' });

    const req = await sendFriendRequest({ fromUid: alice.uid, targetPeer: bob });
    expect(req.id).toBe(pairId);
    expect(req.status).toBe('pending');
    expect(req.participants).toEqual(['alice', 'bob']);

    // Verify recipient notification doc and WS ping
    const recNotif = mockDb.readDoc(`users/bob/notifications/req_${pairId}`);
    expect(recNotif?.type).toBe('friend_request');
    expect(recNotif?.status).toBe('pending');
    expect(recNotif?.read).toBe(false);
    expect(wsSendSpy).toHaveBeenCalledWith({
      type: 'notification:ping',
      recipientId: 'bob',
      kind: 'friend_request',
    });

    expect((await getRelationshipStatus('alice', 'bob')).kind).toBe('sent');
    expect((await getRelationshipStatus('bob', 'alice')).kind).toBe('received');

    // Bob accepts the request
    const updated = await respondToFriendRequest({
      currentUid: 'bob',
      requestId: pairId,
      decision: 'accepted',
    });
    expect(updated.status).toBe('accepted');

    // Mutual friend records + recipient notification marked accepted/read + sender accepted notif + WS ping
    expect(mockDb.readDoc('users/alice/friends/bob')?.uid).toBe('bob');
    expect(mockDb.readDoc('users/bob/friends/alice')?.uid).toBe('alice');
    expect(mockDb.readDoc(`users/bob/notifications/req_${pairId}`)).toMatchObject({
      status: 'accepted',
      read: true,
    });
    expect(mockDb.readDoc(`users/alice/notifications/acc_${pairId}`)).toMatchObject({
      type: 'friend_accepted',
      status: 'info',
      read: false,
      actorUid: 'bob',
    });
    expect(wsSendSpy).toHaveBeenLastCalledWith({
      type: 'notification:ping',
      recipientId: 'alice',
      kind: 'friend_accepted',
    });
    expect(await getRelationshipStatus('alice', 'bob')).toEqual({ kind: 'friends' });
  });

  it('rejects self-requests, duplicate requests, reverse pending requests, and already-friends requests', async () => {
    const alice = seedUser('alice', '111222333');
    const bob = seedUser('bob', '444555666');

    await expect(
      sendFriendRequest({ fromUid: 'alice', targetPeer: alice })
    ).rejects.toThrow(/yourself/i);

    await sendFriendRequest({ fromUid: 'alice', targetPeer: bob });

    // Duplicate send by Alice
    await expect(
      sendFriendRequest({ fromUid: 'alice', targetPeer: bob })
    ).rejects.toThrow(/already sent/i);

    // Reverse send by Bob while pending
    await expect(
      sendFriendRequest({ fromUid: 'bob', targetPeer: alice })
    ).rejects.toThrow(/already sent you a friend request/i);

    // Accept then try sending again
    await respondToFriendRequest({
      currentUid: 'bob',
      requestId: buildPairId('alice', 'bob'),
      decision: 'accepted',
    });
    await expect(
      sendFriendRequest({ fromUid: 'alice', targetPeer: bob })
    ).rejects.toThrow(/already friends/i);
  });

  it('handles rejection cleanly without creating friendship records', async () => {
    seedUser('alice', '111222333');
    const bob = seedUser('bob', '444555666');
    const pairId = buildPairId('alice', 'bob');

    await sendFriendRequest({ fromUid: 'alice', targetPeer: bob });
    const rejected = await respondToFriendRequest({
      currentUid: 'bob',
      requestId: pairId,
      decision: 'rejected',
    });

    expect(rejected.status).toBe('rejected');
    expect(mockDb.readDoc('users/alice/friends/bob')).toBeNull();
    expect(mockDb.readDoc('users/bob/friends/alice')).toBeNull();
    expect(mockDb.readDoc(`users/alice/notifications/acc_${pairId}`)).toBeNull();
    expect((await getRelationshipStatus('alice', 'bob')).kind).toBe('rejected');
  });

  it('blocks unauthorized users and sender from accepting/rejecting a pending request, and prevents re-responding', async () => {
    seedUser('alice', '111222333');
    const bob = seedUser('bob', '444555666');
    seedUser('charlie', '777888999');
    const pairId = buildPairId('alice', 'bob');

    await sendFriendRequest({ fromUid: 'alice', targetPeer: bob });

    // Sender cannot accept their own outgoing request
    await expect(
      respondToFriendRequest({
        currentUid: 'alice',
        requestId: pairId,
        decision: 'accepted',
      })
    ).rejects.toThrow(/only the recipient can respond/i);

    // Third party cannot respond
    await expect(
      respondToFriendRequest({
        currentUid: 'charlie',
        requestId: pairId,
        decision: 'accepted',
      })
    ).rejects.toThrow(/only the recipient can respond/i);

    // Recipient accepts once
    await respondToFriendRequest({
      currentUid: 'bob',
      requestId: pairId,
      decision: 'accepted',
    });

    // Cannot respond a second time
    await expect(
      respondToFriendRequest({
        currentUid: 'bob',
        requestId: pairId,
        decision: 'rejected',
      })
    ).rejects.toThrow(/already accepted/i);
  });

  it('removes mutual friendship records and cleans up pairwise request on removeFriendContact', async () => {
    seedUser('alice', '111222333');
    const bob = seedUser('bob', '444555666');
    const pairId = buildPairId('alice', 'bob');

    await sendFriendRequest({ fromUid: 'alice', targetPeer: bob });
    await respondToFriendRequest({
      currentUid: 'bob',
      requestId: pairId,
      decision: 'accepted',
    });

    await removeFriendContact({ currentUid: 'alice', peerUid: 'bob' });

    expect(mockDb.readDoc('users/alice/friends/bob')).toBeNull();
    expect(mockDb.readDoc('users/bob/friends/alice')).toBeNull();
    expect(mockDb.readDoc(`friendRequests/${pairId}`)).toBeNull();
    expect(await getRelationshipStatus('alice', 'bob')).toEqual({ kind: 'none' });
  });
});
