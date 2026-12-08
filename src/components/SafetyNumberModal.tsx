import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { computeSafetyNumber } from '../crypto/primitives';
import type { LocalIdentityBundle, PublicPreKeyBundle } from '../shared/types';
import {
  loadContactVerification,
  saveContactVerification,
} from '../storage/encryptedDb';

interface SafetyNumberModalProps {
  open: boolean;
  onClose: () => void;
  localIdentity: LocalIdentityBundle;
  peer: PublicPreKeyBundle;
  onVerifiedChange?: (verified: boolean) => void;
}

export function SafetyNumberModal({
  open,
  onClose,
  localIdentity,
  peer,
  onVerifiedChange,
}: SafetyNumberModalProps) {
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      try {
        const peerSignJwk = JSON.parse(peer.ikSignPub) as JsonWebKey;
        const num = await computeSafetyNumber(
          localIdentity.ikSignPubJwk,
          peerSignJwk
        );
        const existing = await loadContactVerification(localIdentity.uid, peer.uid);
        if (!active) return;
        setSafetyNumber(num);
        setVerified(
          Boolean(
            existing?.verified && existing.peerIkSignPub === peer.ikSignPub
          )
        );
      } catch {
        if (active) setSafetyNumber('Unable to compute safety number');
      }
    })();
    return () => {
      active = false;
    };
  }, [open, localIdentity, peer]);

  const toggleVerify = async () => {
    const next = !verified;
    const existing = await loadContactVerification(localIdentity.uid, peer.uid);
    await saveContactVerification(localIdentity.uid, {
      peerUid: peer.uid,
      safetyNumber,
      verified: next,
      verifiedAtMs: next ? Date.now() : undefined,
      peerIkSignPub: peer.ikSignPub,
      nickname: existing?.nickname,
      pinned: existing?.pinned,
      blocked: existing?.blocked,
    });
    setVerified(next);
    onVerifiedChange?.(next);
  };

  const groups = safetyNumber ? safetyNumber.split(' ') : [];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 cl-scrim backdrop-blur-xs"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="cl-card w-full max-w-md rounded-b-none sm:rounded-[var(--cl-radius-lg)] max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto p-4 sm:p-6 pb-safe sm:pb-6 space-y-4 sm:space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[var(--cl-radius-md)] bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-[var(--cl-text)]">
                    Verify Safety Number
                  </h2>
                  <p className="text-xs text-[var(--cl-text-muted)]">
                    With {peer.displayName} (@{peer.handle})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close verification modal"
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-[var(--cl-radius-sm)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-alt)] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
              Compare these 60 digits with {peer.displayName} over an
              independent channel to confirm your end-to-end encryption keys
              have not been intercepted.
            </p>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2 p-3 sm:p-4 rounded-[var(--cl-radius-md)] bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] font-mono-tabular text-xs sm:text-sm text-center text-[var(--cl-text)]">
              {groups.map((grp, idx) => (
                <span key={idx} className="py-1 tracking-wider">
                  {grp}
                </span>
              ))}
            </div>

            <button
              type="button"
              onClick={toggleVerify}
              className={`w-full py-2.5 px-4 text-sm font-medium inline-flex items-center justify-center gap-2 min-h-[44px] ${
                verified ? 'cl-btn-secondary' : 'cl-btn-primary'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              {verified ? 'Verified (Click to Unmark)' : 'Mark as Verified'}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
