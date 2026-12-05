import { DEFAULT_WIDTHS, imageUrl, isValidPublicId, srcSet } from './cloudinary';
import { photoConfig } from './config';

// Static class names so Tailwind generates them (no inline styles under the CSP).
const ASPECT_CLASS: Record<string, string> = { '4:3': 'aspect-[4/3]', '3:2': 'aspect-[3/2]', '1:1': 'aspect-square', '3:4': 'aspect-[3/4]' };

/**
 * A Cloudinary photo at a fixed aspect: Cloudinary crops to it (ar_, g_auto) and CSS keeps the
 * box at it even if an original is extreme, so layouts never jump. Unknown/invalid ids render
 * nothing rather than a broken image.
 */
export function CloudImage({
  publicId,
  alt,
  aspect,
  sizes,
  className = '',
  priority = false,
  widths = DEFAULT_WIDTHS,
}: {
  publicId: string | null;
  alt: string;
  aspect: [number, number];
  /** The `sizes` attribute, e.g. "(min-width: 768px) 50vw, 100vw". */
  sizes: string;
  className?: string;
  priority?: boolean;
  /** The widths offered in `srcset`. Lists pass LIST_WIDTHS; full-page images keep DEFAULT_WIDTHS. */
  widths?: readonly number[];
}) {
  if (!publicId || !photoConfig || !isValidPublicId(publicId)) return null;
  const opts = { aspect, crop: 'fill' as const };
  const [w, h] = aspect;
  // The fallback `src` (no srcset support) is 960 when the ladder has it, else its largest width.
  const fallbackWidth = widths.includes(960) ? 960 : Math.max(...widths);
  return (
    <img
      src={imageUrl(photoConfig.cloudName, publicId, { ...opts, width: fallbackWidth })}
      srcSet={srcSet(photoConfig.cloudName, publicId, [...widths], opts)}
      sizes={sizes}
      alt={alt}
      width={w * 100}
      height={h * 100}
      loading={priority ? 'eager' : 'lazy'}
      // CORS (Cloudinary sends ACAO *), so the service worker caches real, size-accounted responses.
      crossOrigin="anonymous"
      decoding="async"
      data-aspect={`${w}:${h}`}
      className={`w-full object-cover ${ASPECT_CLASS[`${w}:${h}`] ?? 'aspect-[4/3]'} ${className}`}
    />
  );
}
