import { DEFAULT_WIDTHS, imageUrl, isValidPublicId, srcSet } from '../images/cloudinary';
import { photoConfig } from '../images/config';
import type { Aspect, Focal, LayoutDecor } from '../model/layout';
import { Decoration } from './Decoration';
import { ASPECT_CLASS } from './styles';

/**
 * A recipe photo placed by the layout: cropped by CSS to its aspect around the focal point
 * (object-position), never stretched. Cloudinary only resizes (c_limit), so changing the focal
 * point in the editor needs no new image. Decorations sit in its corners or centre.
 */
export function PlacedPhoto({
  publicId,
  alt,
  aspect,
  focal,
  sizes,
  decor = [],
  className = '',
  priority = false,
  fill = false,
}: {
  publicId: string;
  alt: string;
  aspect: Aspect;
  focal: Focal;
  sizes: string;
  decor?: LayoutDecor[];
  className?: string;
  priority?: boolean;
  /** Fill the parent (the hero behind an overlaid title) instead of keeping a fixed aspect. */
  fill?: boolean;
}) {
  if (!photoConfig || !isValidPublicId(publicId)) return null;
  const opts = { crop: 'limit' as const };
  const ratio = aspect === 'auto' ? undefined : aspect;
  return (
    <div className={`relative min-w-0 overflow-hidden ${className}`} data-keep>
      <img
        src={imageUrl(photoConfig.cloudName, publicId, { ...opts, width: 960 })}
        srcSet={srcSet(photoConfig.cloudName, publicId, [...DEFAULT_WIDTHS], opts)}
        sizes={sizes}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        crossOrigin="anonymous"
        decoding="async"
        data-aspect={fill || !ratio ? undefined : ratio}
        // fill: absolutely placed, so the photo never sizes its box (the overlaid title may).
        className={`block w-full object-cover ${fill ? 'absolute inset-0 h-full' : ASPECT_CLASS[aspect]}`}
        style={{ objectPosition: `${Math.round(focal.x * 100)}% ${Math.round(focal.y * 100)}%` }}
      />
      {decor.map((d, i) => (
        <Decoration key={i} decor={d} on="image" />
      ))}
    </div>
  );
}
