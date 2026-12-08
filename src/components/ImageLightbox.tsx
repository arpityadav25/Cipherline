import { Download, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface ImageLightboxProps {
  src: string | null;
  fileName: string;
  onClose: () => void;
}

export function ImageLightbox({ src, fileName, onClose }: ImageLightboxProps) {
  return (
    <AnimatePresence>
      {src && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 cl-scrim backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full flex flex-col items-center gap-2.5 sm:gap-3"
          >
            <div className="w-full flex items-center justify-between gap-2.5 sm:gap-3 cl-card px-3 py-2">
              <span className="text-xs sm:text-sm font-medium text-[var(--cl-text)] truncate">
                {fileName}
              </span>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <a
                  href={src}
                  download={fileName}
                  className="cl-btn-secondary min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  Save
                </a>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close preview"
                  className="cl-btn-secondary min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <img
              src={src}
              alt={fileName}
              className="max-h-[74dvh] sm:max-h-[78vh] max-w-full rounded-[var(--cl-radius-lg)] object-contain border border-[var(--cl-border)] bg-[var(--cl-surface)]"
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
