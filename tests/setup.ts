import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { vi } from 'vitest';

if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

// Isolate all unit and integration tests from production Firebase initialization
// and startup connectivity probes in src/lib/firebase.ts.
vi.mock('../src/lib/firebase', () => ({
  app: {},
  auth: {
    currentUser: null,
  },
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (
    error: unknown,
    operationType: string,
    path: string | null,
  ): never => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Firestore ${operationType} failed at ${path ?? 'unknown'}: ${message}`);
  },
}));
