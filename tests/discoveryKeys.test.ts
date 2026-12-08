import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  ensureUserUniqueKey,
  generateRandomNineDigitKey,
  isValidNineDigitKey,
  lookupUserByUniqueKey,
  regenerateUserUniqueKey,
} from '../src/services/firestoreService';

function seedUserPublic(uid: string, uniqueKey?: string): PublicPreKeyBundle {
  const bundle: PublicPreKeyBundle = {
    uid,
    displayName: `User ${uid}`,
    handle: `user_${uid}`,
    photoUrl: '',
    ...(uniqueKey ? { uniqueKey } : {}),
    ikDhPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'aaa', y: 'bbb' }),
    ikSignPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'ccc', y: 'ddd' }),
    spkPub: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'eee', y: 'fff' }),
    spkSig: 'sig_placeholder_1234567890',
    spkId: 1,
  };
  mockDb.seedDoc(`usersPublic/${uid}`, bundle as unknown as Record<string, unknown>);
  if (uniqueKey) {
    mockDb.seedDoc(`userKeys/${uniqueKey}`, {
      key: uniqueKey,
      uid,
      createdAt: 1000,
    });
  }
  return bundle;
}

describe('9-digit private unique discovery keys', () => {
  beforeEach(() => {
    mockDb.reset();
    wsSendSpy.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates valid 9-digit strings preserving leading zeroes without bias', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const key = generateRandomNineDigitKey();
      expect(key).toHaveLength(9);
      expect(isValidNineDigitKey(key)).toBe(true);
      keys.add(key);
    }
    expect(keys.size).toBeGreaterThan(495);

    // Deterministic check for leading zero preservation (random value = 42 -> "000000042")
    const spy = vi
      .spyOn(crypto, 'getRandomValues')
      .mockImplementation((arr) => {
        if (arr instanceof Uint32Array) {
          arr[0] = 42;
        }
        return arr;
      });
    expect(generateRandomNineDigitKey()).toBe('000000042');
    expect(isValidNineDigitKey('000000042')).toBe(true);
    spy.mockRestore();
  });

  it('allocates a unique key transactionally and retries automatically on collision', async () => {
    seedUserPublic('other_user', '000111222');
    seedUserPublic('alice');

    const getRandomSpy = vi.spyOn(crypto, 'getRandomValues');
    // Attempt 1 -> collides with 000111222; Attempt 2 -> succeeds with 000333444
    getRandomSpy
      .mockImplementationOnce((arr) => {
        if (arr instanceof Uint32Array) arr[0] = 111222;
        return arr;
      })
      .mockImplementationOnce((arr) => {
        if (arr instanceof Uint32Array) arr[0] = 333444;
        return arr;
      });

    const assigned = await ensureUserUniqueKey('alice');
    expect(assigned).toBe('000333444');
    expect(mockDb.readDoc('userKeys/000333444')?.uid).toBe('alice');
    expect(mockDb.readDoc('usersPublic/alice')?.uniqueKey).toBe('000333444');
    // Pre-existing owner of colliding key remains untouched
    expect(mockDb.readDoc('userKeys/000111222')?.uid).toBe('other_user');

    // Subsequent ensure calls remain idempotent
    expect(await ensureUserUniqueKey('alice')).toBe('000333444');
  });

  it('prevents key stealing under concurrent allocation attempts', async () => {
    seedUserPublic('u1');
    seedUserPublic('u2');

    // Both transactions first propose 777888999; optimistic concurrency ensures
    // one commits cleanly and the second retries/picks a distinct key without overwriting u1.
    const getRandomSpy = vi.spyOn(crypto, 'getRandomValues');
    let calls = 0;
    getRandomSpy.mockImplementation((arr) => {
      calls += 1;
      if (arr instanceof Uint32Array) {
        arr[0] = calls <= 2 ? 777888999 : 777889000 + calls;
      }
      return arr;
    });

    const [k1, k2] = await Promise.all([
      ensureUserUniqueKey('u1'),
      ensureUserUniqueKey('u2'),
    ]);

    expect(isValidNineDigitKey(k1)).toBe(true);
    expect(isValidNineDigitKey(k2)).toBe(true);
    expect(k1).not.toBe(k2);
    expect(mockDb.readDoc(`userKeys/${k1}`)?.uid).toBe('u1');
    expect(mockDb.readDoc(`userKeys/${k2}`)?.uid).toBe('u2');
  });

  it('atomically regenerates key so old key immediately returns null and new key resolves immediately while friends/conversations stay intact', async () => {
    const oldKey = '123456789';
    seedUserPublic('alice', oldKey);
    seedUserPublic('bob', '987654321');
    mockDb.seedDoc('users/alice/friends/bob', {
      uid: 'bob',
      ownerUid: 'alice',
      displayName: 'Bob',
      handle: 'bob',
      photoUrl: '',
      uniqueKey: '987654321',
      requestId: 'alice__bob',
    });
    mockDb.seedDoc('conversations/alice__bob', {
      id: 'alice__bob',
      participants: ['alice', 'bob'],
      createdBy: 'alice',
      disappearingSeconds: 0,
    });

    const beforeLookup = await lookupUserByUniqueKey('123 456 789');
    expect(beforeLookup?.uid).toBe('alice');

    const newKey = await regenerateUserUniqueKey('alice');
    expect(isValidNineDigitKey(newKey)).toBe(true);
    expect(newKey).not.toBe(oldKey);

    // Old key must immediately fail discovery and be deleted from /userKeys
    expect(mockDb.readDoc(`userKeys/${oldKey}`)).toBeNull();
    expect(await lookupUserByUniqueKey(oldKey)).toBeNull();

    // New key resolves immediately
    const afterLookup = await lookupUserByUniqueKey(newKey);
    expect(afterLookup?.uid).toBe('alice');
    expect(afterLookup?.uniqueKey).toBe(newKey);

    // Existing contacts and conversations remain completely intact
    expect(mockDb.readDoc('users/alice/friends/bob')?.uid).toBe('bob');
    expect(mockDb.readDoc('conversations/alice__bob')?.id).toBe('alice__bob');
  });

  it('throws after exhausting retry budget on continuous key collisions', async () => {
    seedUserPublic('alice');
    seedUserPublic('occupant', '999999999');

    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      if (arr instanceof Uint32Array) arr[0] = 999999999;
      return arr;
    });

    await expect(ensureUserUniqueKey('alice')).rejects.toThrow(
      /unable to allocate a unique 9-digit key/i
    );
    expect(mockDb.readDoc('usersPublic/alice')?.uniqueKey).toBeUndefined();
  });
});
