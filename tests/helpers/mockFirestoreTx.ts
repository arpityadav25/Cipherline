export interface DocRef {
  path: string;
  id: string;
}

export interface DocSnap {
  id: string;
  ref: DocRef;
  exists: () => boolean;
  data: () => Record<string, unknown> | undefined;
}

interface StoredDoc {
  data: Record<string, unknown>;
  version: number;
}

interface FilterClause {
  field: string;
  op: string;
  value: unknown;
}

interface QuerySpec {
  collectionPath: string;
  filters: FilterClause[];
  limitCount?: number;
}

const SERVER_TS_SENTINEL = { __mockServerTimestamp: true };

function resolveValue(val: unknown): unknown {
  if (val === SERVER_TS_SENTINEL) {
    return Date.now();
  }
  if (Array.isArray(val)) {
    return val.map(resolveValue);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = resolveValue(v);
    }
    return out;
  }
  return val;
}

function deepClone<T>(val: T): T {
  return structuredClone(val);
}

export class InMemoryTransactionalFirestore {
  private store = new Map<string, StoredDoc>();
  private txCounter = 0;

  reset(): void {
    this.store.clear();
    this.txCounter = 0;
  }

  seedDoc(path: string, data: Record<string, unknown>): void {
    const existing = this.store.get(path);
    this.store.set(path, {
      data: deepClone(data),
      version: (existing?.version ?? 0) + 1,
    });
  }

  readDoc(path: string): Record<string, unknown> | null {
    const entry = this.store.get(path);
    return entry ? deepClone(entry.data) : null;
  }

  listDocs(prefix: string): Array<{ path: string; data: Record<string, unknown> }> {
    const out: Array<{ path: string; data: Record<string, unknown> }> = [];
    for (const [path, entry] of this.store.entries()) {
      if (path.startsWith(prefix)) {
        out.push({ path, data: deepClone(entry.data) });
      }
    }
    return out;
  }

  private makeSnap(path: string, overrideEntry?: StoredDoc | null): DocSnap {
    const entry = overrideEntry === undefined ? this.store.get(path) : overrideEntry;
    const id = path.split('/').pop() ?? '';
    const ref: DocRef = { path, id };
    return {
      id,
      ref,
      exists: () => Boolean(entry),
      data: () => (entry ? deepClone(entry.data) : undefined),
    };
  }

  createSdkMock() {
    const self = this;

    const doc = (_dbOrRef: unknown, ...segments: string[]): DocRef => {
      const path = segments.join('/');
      return { path, id: path.split('/').pop() ?? '' };
    };

    const collection = (_db: unknown, ...segments: string[]): { collectionPath: string } => ({
      collectionPath: segments.join('/'),
    });

    const where = (field: string, op: string, value: unknown): FilterClause => ({
      field,
      op,
      value,
    });

    const limit = (count: number): { __limit: number } => ({ __limit: count });

    const query = (
      col: { collectionPath: string },
      ...constraints: Array<FilterClause | { __limit: number }>
    ): QuerySpec => {
      const filters: FilterClause[] = [];
      let limitCount: number | undefined;
      for (const c of constraints) {
        if ('__limit' in c) {
          limitCount = c.__limit;
        } else {
          filters.push(c);
        }
      }
      return { collectionPath: col.collectionPath, filters, limitCount };
    };

    const getDoc = async (ref: DocRef): Promise<DocSnap> => {
      return self.makeSnap(ref.path);
    };

    const getDocs = async (q: QuerySpec | { collectionPath: string }): Promise<{
      empty: boolean;
      docs: DocSnap[];
    }> => {
      const colPath = q.collectionPath;
      const filters = 'filters' in q ? q.filters : [];
      const limitCount = 'limitCount' in q ? q.limitCount : undefined;
      const prefix = `${colPath}/`;
      const matched: DocSnap[] = [];

      for (const [path] of self.store.entries()) {
        if (!path.startsWith(prefix)) continue;
        const remainder = path.slice(prefix.length);
        if (remainder.includes('/')) continue; // direct children only

        const snap = self.makeSnap(path);
        const data = snap.data() ?? {};
        const passes = filters.every((f) => {
          const fieldVal = data[f.field];
          if (f.op === '==') return fieldVal === f.value;
          if (f.op === 'array-contains') {
            return Array.isArray(fieldVal) && fieldVal.includes(f.value);
          }
          return false;
        });
        if (passes) {
          matched.push(snap);
        }
      }

      const sliced =
        typeof limitCount === 'number' ? matched.slice(0, limitCount) : matched;
      return {
        empty: sliced.length === 0,
        docs: sliced,
      };
    };

    const applyWrite = (
      op:
        | { type: 'set'; path: string; data: Record<string, unknown> }
        | { type: 'update'; path: string; data: Record<string, unknown> }
        | { type: 'delete'; path: string }
    ): void => {
      if (op.type === 'delete') {
        self.store.delete(op.path);
        return;
      }
      const resolved = resolveValue(op.data) as Record<string, unknown>;
      const existing = self.store.get(op.path);
      if (op.type === 'set') {
        self.store.set(op.path, {
          data: deepClone(resolved),
          version: (existing?.version ?? 0) + 1,
        });
        return;
      }
      if (!existing) {
        throw new Error(`No document to update at ${op.path}`);
      }
      self.store.set(op.path, {
        data: { ...deepClone(existing.data), ...deepClone(resolved) },
        version: existing.version + 1,
      });
    };

    const setDoc = async (
      ref: DocRef,
      data: Record<string, unknown>
    ): Promise<void> => {
      applyWrite({ type: 'set', path: ref.path, data });
    };

    const updateDoc = async (
      ref: DocRef,
      data: Record<string, unknown>
    ): Promise<void> => {
      applyWrite({ type: 'update', path: ref.path, data });
    };

    const deleteDoc = async (ref: DocRef): Promise<void> => {
      applyWrite({ type: 'delete', path: ref.path });
    };

    const writeBatch = () => {
      const ops: Array<
        | { type: 'set'; path: string; data: Record<string, unknown> }
        | { type: 'update'; path: string; data: Record<string, unknown> }
        | { type: 'delete'; path: string }
      > = [];
      return {
        set(ref: DocRef, data: Record<string, unknown>) {
          ops.push({ type: 'set', path: ref.path, data });
        },
        update(ref: DocRef, data: Record<string, unknown>) {
          ops.push({ type: 'update', path: ref.path, data });
        },
        delete(ref: DocRef) {
          ops.push({ type: 'delete', path: ref.path });
        },
        async commit() {
          for (const op of ops) {
            applyWrite(op);
          }
        },
      };
    };

    // Real optimistic concurrency transaction with read-set version validation
    const runTransaction = async <T>(
      _db: unknown,
      updateFunction: (tx: {
        get: (ref: DocRef) => Promise<DocSnap>;
        set: (ref: DocRef, data: Record<string, unknown>) => void;
        update: (ref: DocRef, data: Record<string, unknown>) => void;
        delete: (ref: DocRef) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const maxTxRetries = 5;
      for (let attempt = 0; attempt < maxTxRetries; attempt++) {
        const readVersions = new Map<string, number>();
        const pendingWrites: Array<
          | { type: 'set'; path: string; data: Record<string, unknown> }
          | { type: 'update'; path: string; data: Record<string, unknown> }
          | { type: 'delete'; path: string }
        > = [];

        const tx = {
          async get(ref: DocRef): Promise<DocSnap> {
            // Yield microtask so concurrent Promise.all transactions can interleave reads
            await Promise.resolve();
            const entry = self.store.get(ref.path);
            if (!readVersions.has(ref.path)) {
              readVersions.set(ref.path, entry?.version ?? 0);
            }
            return self.makeSnap(ref.path, entry ?? null);
          },
          set(ref: DocRef, data: Record<string, unknown>) {
            pendingWrites.push({ type: 'set', path: ref.path, data });
          },
          update(ref: DocRef, data: Record<string, unknown>) {
            pendingWrites.push({ type: 'update', path: ref.path, data });
          },
          delete(ref: DocRef) {
            pendingWrites.push({ type: 'delete', path: ref.path });
          },
        };

        const result = await updateFunction(tx);

        // Verify no read document changed version before committing atomically
        let conflict = false;
        for (const [path, seenVersion] of readVersions.entries()) {
          const currentVersion = self.store.get(path)?.version ?? 0;
          if (currentVersion !== seenVersion) {
            conflict = true;
            break;
          }
        }

        if (conflict) {
          continue;
        }

        self.txCounter += 1;
        for (const op of pendingWrites) {
          applyWrite(op);
        }
        return result;
      }
      throw new Error('Transaction aborted due to repeated concurrent contention.');
    };

    const serverTimestamp = () => SERVER_TS_SENTINEL;

    return {
      collection,
      deleteDoc,
      doc,
      getDoc,
      getDocs,
      limit,
      query,
      runTransaction,
      serverTimestamp,
      setDoc,
      updateDoc,
      where,
      writeBatch,
    };
  }
}
