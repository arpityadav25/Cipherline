# Cipherline — Phase 1 Baseline Architecture & Implementation

> **Baseline Date:** 2026-12-08  
> **Scope:** Accurate technical snapshot of the existing Cipherline codebase prior to Phase 1 test additions. No application behavior, cryptographic primitives, schemas, or UI workflows were altered during baseline documentation.

---

## 1. High-Level Architecture

Cipherline is a browser-based, two-party encrypted messaging application combining:

1. **React 19 + TypeScript + Vite SPA** (`src/main.tsx`, `src/App.tsx`): Renders authentication/onboarding (`LoginOnboarding.tsx`) or the main workspace (`ChatWorkspace.tsx`), with global client state in Zustand (`src/store/useAppStore.ts`), theme token injection (`src/theme/tokens.ts`), and animations via `motion/react`.
2. **Client-Side Cryptography & Encrypted Local Vault** (`src/crypto/*`, `src/storage/encryptedDb.ts`): Generates identity and prekey material in the browser via Web Crypto (`crypto.subtle`), performs X3DH-inspired handshakes and Double Ratchet message encryption, encrypts file/image attachments with per-file AES-256-GCM keys, derives Argon2id vault backups (`hash-wasm`), and seals local state in IndexedDB (`cipherline-vault-{uid}`).
3. **Firebase Authentication & Cloud Firestore** (`src/lib/firebase.ts`, `src/services/firestoreService.ts`, `firestore.rules`, `firebase-blueprint.json`): Handles Google Sign-In (`signInWithPopup`), public prekey directory, 9-digit unique discovery key index (`userKeys`), pairwise friend requests (`friendRequests`), mutual contacts (`users/{uid}/friends`), user notifications (`users/{uid}/notifications`), encrypted backups (`users/{uid}/backups`), conversations (`conversations`), encrypted message envelopes (`messages`), and persistent encrypted attachment blobs/chunks (`blobs`, `chunks`).
4. **Node.js + Express + WebSocket Relay (`server.ts`)**: Verifies Firebase ID tokens (`jose` against Google securetoken JWKS, requiring `email_verified === true`), caches opaque encrypted attachment blobs on disk (`.encrypted_blobs/`), serves the Vite dev middleware or built `dist/` static files, and relays real-time ephemeral WebSocket events (`/ws`) for online presence, typing indicators, message notifications, delivery/read receipts, and friend-notification pings.

---

## 2. Repository Structure & Dependencies

- **Entry & Build Config:** `package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `index.html`, `metadata.json`, `.env.example`
- **Firebase Config & Rules:** `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `security_spec.md`
- **Backend Server:** `server.ts`
- **Frontend Source (`src/`):**
  - `src/shared/types.ts`: Shared interfaces (`LocalIdentityBundle`, `DoubleRatchetState`, `EncryptedMessageDoc`, `FriendRequestDoc`, `WsClientEvent`, `WsServerEvent`, etc.)
  - `src/crypto/`: `primitives.ts`, `x3dh.ts`, `doubleRatchet.ts`, `attachments.ts`, `backup.ts`
  - `src/storage/`: `encryptedDb.ts`
  - `src/services/`: `firestoreService.ts`, `messagingEngine.ts`, `wsClient.ts`
  - `src/store/`: `useAppStore.ts`
  - `src/theme/`: `tokens.ts`, `src/index.css`
  - `src/components/`: `ChatWorkspace.tsx`, `LoginOnboarding.tsx`, `MessageBubble.tsx`, `NotificationBell.tsx`, `SettingsModal.tsx`, `AppearancePanel.tsx`, `ContactDetailsModal.tsx`, `BackupModal.tsx`, `SafetyNumberModal.tsx`, `ImageLightbox.tsx`, `Avatar.tsx`, `ErrorBoundary.tsx`

### Key Dependencies (`package.json`)
- **UI & Routing:** `react` `^19.0.1`, `react-dom` `^19.0.1`, `react-router-dom` `^7.18.7`, `motion` `^12.23.24`, `lucide-react` `^0.546.0`
- **State & Storage:** `zustand` `^5.1.0`, `idb` `^8.0.4`, `firebase` `^13.4.0`, `@tanstack/react-query` `^5.108.6` (mounted in `App.tsx`, currently unused by components)
- **Cryptography & Auth:** `hash-wasm` `^4.13.0` (Argon2id), `jose` `^6.3.0` (JWT verification)
- **Server & Tooling:** `express` `^4.21.2`, `ws` `^8.23.1`, `tsx` `^4.21.0`, `vite` `^8.3.0`, `tailwindcss` `^4.3.3`, `typescript` `^7.0.2`, `eslint` `^10.16.0`, `@firebase/eslint-plugin-security-rules` `^0.0.2`, `@google/genai` `^2.4.0` (unused)

---

## 3. Subsystem Responsibilities

### 3.1 Authentication & Onboarding (`App.tsx`, `LoginOnboarding.tsx`)
- `onAuthStateChanged(auth, ...)` gates workspace access on both a signed-in Firebase `User` and an unlocked `LocalIdentityBundle` in IndexedDB.
- New devices either generate fresh identity keys (`initializeUserIdentityVault`) or restore an existing identity, ratchet sessions, contacts, and message history from an Argon2id cloud backup (`fetchCloudBackup` + `decryptVaultBackup`).
- On sign-in with an existing local vault, `publishIdentityAndPreKeys` refreshes `/users/{uid}/private/profile`, `/usersPublic/{uid}`, `/userKeys/{key}`, and any missing `/usersPublic/{uid}/opks/{opkId}` records.

### 3.2 Identity & PreKey Generation (`src/crypto/x3dh.ts`)
- Generates three P-256 key types via Web Crypto:
  - Identity ECDH (`ikDhPubJwk` / `ikDhPrivJwk`)
  - Identity ECDSA (`ikSignPubJwk` / `ikSignPrivJwk`)
  - Signed PreKey ECDH (`spkId = 1`, `spkPubJwk` / `spkPrivJwk`, signed with `ikSignPrivJwk` -> `spkSigB64`)
  - 10 initial One-Time PreKeys (`opks`, prefixed `opk_`)
- Note: `spkId` is currently fixed at `1` (no automatic SPK rotation), and consumed OPKs are not automatically replenished or pruned from `LocalIdentityBundle`.

### 3.3 X3DH-Inspired Key Exchange (`src/crypto/x3dh.ts`)
- **Initiator (`x3dhInitiate`):** Verifies the peer's ECDSA signature over `spkPub` (`verifyPeerPreKeyBundle`), generates an ephemeral P-256 ECDH keypair (`ek`), computes 3-DH (`DH(IK_A, SPK_B) || DH(EK_A, IK_B) || DH(EK_A, SPK_B)`) or 4-DH (appending `DH(EK_A, OPK_B)` if an OPK was claimed), and derives a 32-byte `sharedSecret` via HKDF-SHA-256 (`salt = 32 zero bytes`, `info = 'Cipherline-X3DH-P256-v1'`).
- **Responder (`x3dhRespond`):** Uses `x3dhHeader` (`ikDhPub`, `ikSignPub`, `ekPub`, optional `opkId`) to derive the matching 32-byte `sharedSecret`. Does not independently re-verify `x3dhHeader.ikDhPub`/`ikSignPub` against `/usersPublic/{senderId}`.

### 3.4 Double Ratchet Messaging (`src/crypto/doubleRatchet.ts`)
- Root KDF: `hkdfDerive(dhOutput, rootKey, 'Cipherline-DoubleRatchet-RK-v1', 64)` -> 32-byte `nextRootKey` + 32-byte `chainKey`.
- Chain KDF: `hmacSha256(chainKey, 0x01)` -> `messageKey`, `hmacSha256(chainKey, 0x02)` -> `nextChainKey`.
- Encryption: AES-256-GCM with fresh 12-byte random IV and JSON AAD `{ conversationId, senderId, dhPub, pn, n }`.
- Out-of-order support: `skipMessageKeys` caches up to `MAX_SKIP = 50` skipped message keys indexed by `${canonicalJwkString(dhPub)}:${n}`.
- Safety numbers (`computeSafetyNumber` in `primitives.ts`): Computes a 60-digit fingerprint (12 groups of 5 digits) using 64 SHA-256 rounds over sorted canonical `ikSignPub` JWKs.

### 3.5 IndexedDB Encrypted Vault (`src/storage/encryptedDb.ts`)
- Per-user database `cipherline-vault-${uid}` (version 1) with stores: `meta`, `identity`, `sessions`, `messages` (indexed by `by-conversation`), `contacts`, and unused `preferences`.
- `identity`, `sessions`, and `messages` payloads are encrypted with AES-256-GCM using a 32-byte `local-seal-key` stored in the `meta` store of the same database.
- `contacts` stores unencrypted `ContactVerificationRecord` entries (`safetyNumber`, `verified`, `nickname`, `pinned`, `blocked`).

### 3.6 Firestore Services & Security Rules (`firestoreService.ts`, `firestore.rules`, `firebase-blueprint.json`)
- Database ID: `ai-studio-7b96c864-0dc3-4d10-b535-14b87ecdb7a1` (`firebase-applet-config.json`).
- **9-Digit Discovery Keys:** `generateRandomNineDigitKey` uses rejection sampling (`< 4_000_000_000`) over `crypto.getRandomValues`. `ensureUserUniqueKey` and `regenerateUserUniqueKey` atomically claim `/userKeys/{key}`, update `/usersPublic/{uid}.uniqueKey`, and delete the old `/userKeys/{oldKey}` inside `runTransaction`, retrying collisions up to 12 times.
- **Friend Requests & Notifications:** Pairwise ID `sorted(uidA, uidB).join('__')` enforces at most one request doc at `/friendRequests/{pairId}`. `sendFriendRequest` and `respondToFriendRequest` atomically update `/friendRequests/{pairId}`, recipient/sender `/users/{uid}/notifications/{notifId}`, and mutual `/users/{uid}/friends/{peerUid}` documents inside `runTransaction`.
- **Conversation Management:** `ensureConversation` creates or unhides `/conversations/{pairId}`. `deleteConversationForUser` soft-hides by adding `uid` to `hiddenFor` and setting `clearedAtMsByUid[uid] = Date.now()`, then clears local IndexedDB messages for that thread.
- **Known Baseline Limitations (Documented, Not Altered in Phase 1):**
  - `ChatWorkspace.tsx:397-401` queries `orderBy('createdAt', 'asc'), limit(100)`, truncating threads above 100 messages.
  - `firestore.rules:342-345` allows any verified user to delete any `usersPublic/{uid}/opks/{opkId}` because `existing().ownerUid == uid` evaluates true for all owner OPKs.
  - `deleteAccountFromBackend` leaves `conversations`, `messages`, `blobs`, and `.encrypted_blobs` behind and uses a single `writeBatch` (500-op cap).

### 3.7 Attachments (`src/crypto/attachments.ts`, `messagingEngine.ts`, `server.ts`)
- Client limits attachments to 10 MB (`ChatWorkspace.tsx:788`).
- Encrypts plaintext bytes with random 32-byte AES-256-GCM key + 12-byte IV, records SHA-256 digest of plaintext, infers MIME type (`inferAttachmentMimeType`), and embeds `DecryptedAttachmentPointer` inside the Double Ratchet encrypted message payload.
- Uploads ciphertext to `POST /api/attachments` (Express `.encrypted_blobs/`) **and** `saveEncryptedBlobFallback` (Firestore inline `<= 550 KB` or `450 KB` chunks up to 32 chunks).
- Recipient downloads via `GET /api/attachments/:id` with Firestore fallback, verifies SHA-256 after AES-GCM decryption, and caches `blob:` URLs in `decryptedObjectUrlCache`.

### 3.8 WebSockets (`server.ts`, `src/services/wsClient.ts`)
- Connects to `/ws`, authenticates within 10s via `{ type: 'auth', token }`, auto-reconnects every 2.5s.
- Relays `presence:state`, `presence:change`, `typing:state`, `message:incoming`, `receipt:changed`, and `notification:incoming`.

### 3.9 Cloud & Offline Backups (`src/crypto/backup.ts`, `BackupModal.tsx`)
- Derives a 32-byte key from a >= 8-char passphrase + 16-byte random salt using Argon2id (`parallelism: 1`, `iterations: 3`, `memorySize: 65536` / 64 MiB).
- Encrypts `VaultBackupPayload` (`version: 1`, `identity`, `sessions`, `messages`, `contacts`) with AES-256-GCM and AAD `'Cipherline-Argon2id-Backup-v1'`.
- Stores envelope in `/users/{uid}/backups/primary` (capped at `700000` chars `ciphertextB64` by `firestore.rules:195`) or exports as JSON.

### 3.10 Themes & Settings (`src/theme/tokens.ts`, `AppearancePanel.tsx`, `SettingsModal.tsx`)
- Two unified color palettes (`LIGHT_THEME_PALETTE`: Red/Beige/Brown; `DARK_THEME_PALETTE`: Deep Blue/Glacial Salt/Ocean City) across three visual styles (`generic`, `comic`, `hacker`) and three modes (`light`, `dark`, `system`), persisted in `localStorage` (`cipherline_theme_prefs_v1`).
- Settings modal exposes Profile & Private Unique Key, Appearance & Theme (with non-clickable palette previews), and Security & Account (key counts, backups, sign out, `DELETE`-confirmed account deletion).
