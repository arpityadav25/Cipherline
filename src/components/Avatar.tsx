import { useState } from 'react';

interface AvatarProps {
  name: string;
  photoUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
}

const SIZE_CLASSES = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, photoUrl, size = 'md', online }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="relative shrink-0 inline-flex">
      {photoUrl && !imgFailed ? (
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${SIZE_CLASSES[size]} rounded-full object-cover border border-[var(--cl-border)] bg-[var(--cl-surface-alt)]`}
        />
      ) : (
        <div
          aria-label={name}
          className={`${SIZE_CLASSES[size]} rounded-full flex items-center justify-center font-display font-semibold bg-[var(--cl-accent-soft)] text-[var(--cl-accent-link)] border border-[var(--cl-border)]`}
        >
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          title="Online now"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[var(--cl-success)] ring-2 ring-[var(--cl-surface)]"
        />
      )}
    </div>
  );
}
