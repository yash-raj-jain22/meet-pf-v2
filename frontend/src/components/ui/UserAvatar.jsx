import React, { useEffect, useState } from 'react';
import { cn, getInitials } from '@/lib/utils';

const SIZE_CLASSES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-16 w-16 text-lg',
  '2xl': 'h-24 w-24 text-2xl',
};

const PX_SIZES = {
  xs: 48,
  sm: 64,
  md: 72,
  lg: 96,
  xl: 128,
  '2xl': 192,
};

export function optimizeCloudinaryAvatarUrl(url, size = 'md') {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (clean.includes('res.cloudinary.com') && clean.includes('/image/upload/') && !clean.includes('/c_fill,')) {
    const dim = PX_SIZES[size] || 96;
    return clean.replace('/image/upload/', `/image/upload/c_fill,g_face,w_${dim},h_${dim},q_auto,f_auto/`);
  }
  return clean;
}

export function UserAvatar({
  name = '',
  avatarUrl = '',
  avatarColor = '#2563EB',
  size = 'md',
  className = '',
  ring = false,
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const resolvedUrl = !imgError ? optimizeCloudinaryAvatarUrl(avatarUrl, size) : '';

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white select-none',
        SIZE_CLASSES[size] || SIZE_CLASSES.md,
        ring && 'ring-2 ring-[var(--bg-surface)]',
        className
      )}
      style={{ backgroundColor: avatarColor || '#2563EB' }}
      aria-label={name || 'User avatar'}
    >
      {resolvedUrl ? (
        <img
          src={resolvedUrl}
          alt={name || 'Avatar'}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      ) : (
        <span>{getInitials(name || 'U')}</span>
      )}
    </div>
  );
}
