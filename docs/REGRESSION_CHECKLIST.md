# Cipherline — Regression Checklist

Verify every existing capability below remains intact across Phase 1 and all subsequent phases.

## 1. Registration, Authentication & Onboarding
- [ ] Unauthenticated users see `LoginOnboarding` with **Continue with Google**.
- [ ] Google Sign-In (`signInWithPopup`) authenticates verified Google accounts and checks IndexedDB `cipherline-vault-{uid}`.
- [ ] Accounts without a local vault enter onboarding (**New Device Setup** or **Restore Cloud Backup**).
- [ ] **New Device Setup** generates P-256 ECDH/ECDSA keys, SPK, and 10 OPKs, saves to IndexedDB, publishes `/usersPublic/{uid}`, `/users/{uid}/private/profile`, `/usersPublic/{uid}/opks`, and claims a unique 9-digit `/userKeys/{key}`.
- [ ] **Switch account** signs out of Firebase Auth cleanly and returns to the login card.

## 2. Session Restoration & Vault Unlock
- [ ] Reloading the browser while signed in automatically unlocks `cipherline-vault-{uid}`, hydrates `identity`, refreshes `publishIdentityAndPreKeys`, and reconnects WebSocket `/ws`.
- [ ] Signing out disconnects `wsClient` and clears `identity`, `directory`, and `activeConversationId` from Zustand.

## 3. Identity, PreKeys & Safety Numbers
- [ ] `SafetyNumberModal` computes and displays the 60-digit safety number from local & peer `ikSignPubJwk`.
- [ ] Toggling **Mark as Verified** persists `verified: true` in IndexedDB `contacts` store and displays the verified shield icon in the chat header and contacts list.
- [ ] `SettingsModal` Security tab displays current `spkId` and available local OPK count.

## 4. Discovery Keys, Friend Requests & Notifications
- [ ] `SettingsModal` Profile tab displays the user's 9-digit Private Unique Key (preserving leading zeroes) with working **Copy** and **Refresh** actions.
- [ ] Clicking **Refresh** opens a confirmation warning before atomically generating a new 9-digit key and deleting the old `/userKeys/{oldKey}` mapping.
- [ ] Searching an exact 9-digit key in the sidebar triggers `lookupUserByUniqueKey`; searching an invalidated old key returns **User Not Found**.
- [ ] Sending a friend request creates `/friendRequests/{pairId}` (`pending`), creates a notification for the recipient, and pings via WebSocket.
- [ ] `NotificationBell` displays unread badge count, lists notifications newest-first, supports **Accept** / **Reject**, **Mark all read**, **Dismiss**, and **Start Chat** on accepted requests.
- [ ] Contacts tab lists accepted friends only (`users/{uid}/friends`).

## 5. Establishing Conversations & Bidirectional Encrypted Messaging
- [ ] Clicking a friend or **Start Chat** calls `ensureConversation` and opens the conversation view.
- [ ] Sending the first message runs `x3dhInitiate`, consumes one peer OPK if available, initializes `DoubleRatchetState`, encrypts payload with AES-256-GCM + AAD, writes to `/conversations/{id}/messages/{msgId}`, and sends `message:notify` over `/ws`.
- [ ] Recipient receives the encrypted message via Firestore `onSnapshot`, runs `x3dhRespond` (on first message) and `ratchetDecrypt`, stores plaintext in local IndexedDB, and updates status to `delivered` / `read`.
- [ ] Replies in both directions ratchet DH/chain keys and render chronologically.
- [ ] Emoji reactions update Firestore and sync in real time.
- [ ] Disappearing message timer (`Off`, `10s`, `30s`, `5m`, `1h`) updates conversation setting, counts down on messages, and removes expired messages when active.

## 6. Message History & Contact Controls
- [ ] Reopening a conversation loads cached messages from IndexedDB (`loadConversationMessages`) and syncs live messages from Firestore.
- [ ] `ContactDetailsModal` supports saving private local nicknames, pinning/unpinning conversations, blocking/unblocking contacts, and **Remove Contact** (with confirmation dialog).

## 7. File & Image Attachments
- [ ] Selecting, attaching, or pasting files/images `<= 10 MB` shows staged preview (for images), encrypts client-side with AES-256-GCM + SHA-256, uploads to `/api/attachments` and Firestore `/blobs` (or `/chunks`), and transmits `DecryptedAttachmentPointer` inside the encrypted message.
- [ ] Recipient auto-downloads, decrypts, verifies SHA-256, and renders inline image previews (`MessageBubble`) with loading state and Retry fallback on errors.
- [ ] Clicking a decrypted image opens `ImageLightbox` with full preview and **Save** download.
- [ ] Non-image attachments decrypt and download on click.

## 8. Offline, Reconnection & Presence
- [ ] WebSocket client automatically retries connection after socket close (`2500ms` delay) when authenticated.
- [ ] Typing indicators (`typing:start` / `typing:stop`) and online indicators (`Avatar`) update in real time while connected.
- [ ] Cached messages in IndexedDB remain readable when loaded locally.

## 9. Conversation Deletion & Account Management
- [ ] Deleting a conversation displays a confirmation dialog, hides the thread for the current user (`hiddenFor`, `clearedAtMsByUid`), wipes local IndexedDB messages for that thread, and leaves the peer's copy intact.
- [ ] If the peer later sends a new message, the conversation reappears showing only messages newer than `clearedAtMsByUid`.
- [ ] **Delete Account Permanently** requires typing `DELETE`, deletes Firestore user/friend/key/notification/request/backup/private records, wipes `cipherline-vault-{uid}`, deletes the Firebase Auth user, and signs out.

## 10. Encrypted Backups & Restoration
- [ ] `BackupModal` **Create Backup** derives an Argon2id key (`>= 8` char passphrase), encrypts identity/sessions/messages/contacts, uploads to `/users/{uid}/backups/primary`, and enables offline `.json` download.
- [ ] **Restore Vault** (cloud or imported `.json` file, both in `BackupModal` and `LoginOnboarding`) decrypts the envelope, restores IndexedDB state, re-publishes public keys, and hydrates messages.

## 11. Settings, Visual Styles & Unified Themes
- [ ] `AppearancePanel` switches between `Generic`, `Comic`, and `Hacker` styles and `Light`, `Dark`, and `Follow system` modes, persisting preferences in `localStorage`.
- [ ] Light mode uses the unified Red/Beige/Brown palette; Dark mode uses the unified Deep Blue/Glacial Salt/Ocean City palette; palette previews remain non-clickable.
- [ ] Desktop, tablet, and mobile responsive layouts switch cleanly between sidebar and thread view.
