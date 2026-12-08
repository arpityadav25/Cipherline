# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Identity Isolation (PII Split)**: Email addresses and account PII live exclusively under `/users/{uid}/private/{docId}` and are readable/writable only by `request.auth.uid == uid` with `email_verified == true`. Public directory documents under `/usersPublic/{uid}` never contain email, phone, or physical address fields.
2. **Cryptographic Ownership**: Only the verified owner of `uid` may create or rotate their `usersPublic/{uid}` PreKey bundle (`ikDhPub`, `ikSignPub`, `spkPub`, `spkSig`, `spkId`).
3. **One-Time PreKey Integrity**: One-time prekeys under `/usersPublic/{uid}/opks/{opkId}` may only be created by `uid`, and may be read or atomically deleted (consumed during X3DH handshake) by any verified authenticated user.
4. **Two-Party Conversation Membership**: A conversation `/conversations/{conversationId}` must contain exactly two distinct participant UIDs (`participants.size() == 2 && participants[0] != participants[1]`), and the creator must be one of the two participants.
5. **Master Gate on Messages**: Access to `/conversations/{conversationId}/messages/{messageId}` requires reading the parent conversation document via `get()` and verifying `request.auth.uid in parent.participants`.
6. **Sender & Recipient Binding**: On message creation, `senderId` must equal `request.auth.uid`, `recipientId` must be the other participant in the parent conversation, `createdAt == request.time`, and `updatedAt == request.time`.
7. **Action-Based Updates & Immutability**: Message updates are partitioned strictly into `markStatus` (recipient only, `affectedKeys().hasOnly(['status', 'updatedAt'])`) and `react` (participant only, `affectedKeys().hasOnly(['reactions', 'updatedAt'])`), preserving `senderId`, `ciphertextB64`, `ivB64`, `header`, and `createdAt`.
8. **Backup Sovereignty**: Argon2id encrypted backups under `/users/{uid}/backups/{backupId}` are strictly restricted to `request.auth.uid == uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Public Key**: `{ uid: "alice", ..., isAdmin: true }` -> `PERMISSION_DENIED` (blocked by `hasOnly`).
2. **Unverified Email Write**: Verified token missing (`email_verified: false`) writing to `/usersPublic/alice` -> `PERMISSION_DENIED`.
3. **PII Leak Attempt**: Authenticated Bob reading `/users/alice/private/profile` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Message**: Authenticated Bob creating message with `senderId: "alice"` -> `PERMISSION_DENIED`.
5. **Orphan Message Creation**: Creating `/conversations/fake_conv/messages/m1` when parent conversation does not exist -> `PERMISSION_DENIED`.
6. **Unauthorized Conversation Hijack**: Charlie reading or listing `/conversations/alice__bob` -> `PERMISSION_DENIED`.
7. **Self-Chat / Duplicate Participant Bypass**: Creating conversation with `participants: ["alice", "alice"]` -> `PERMISSION_DENIED`.
8. **Resource Poisoning via Oversized ID**: Creating `/usersPublic/${"a".repeat(500)}` -> `PERMISSION_DENIED` (`isValidId`).
9. **Timestamp Backdating**: Creating message with `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Ciphertext Tampering via Update**: Recipient attempting to alter `ciphertextB64` during read receipt update -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['status', 'updatedAt'])`).
11. **Backup Cross-User Read**: Bob reading `/users/alice/backups/primary` -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: Listing `/conversations` without `array-contains` scoped to `request.auth.uid` -> `PERMISSION_DENIED`.
