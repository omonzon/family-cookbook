import { COMPRESSION_PROFILES, compressImage } from '../images/compress';
import type { AiRecipe, SourceInfo } from '../model/importSchema';
import { fetchImportImage, type ImportDeps } from './api';
import { coverDecision, type CoverDecision } from './cover';
import { CoverUpload, type CoverSource } from './coverUpload';
import { cropBox } from './crop';
import type { UploadFn } from './scanUploads';
import { captureVideoFrame } from './videoFrame';

// IMPORT_PLAN G4/G5: one CoverUpload per recipe of an import, chosen by `coverDecision`. This is the
// only place that knows how each kind of cover is made.

/** What the import kept in the browser to make a cover from. */
export type CoverMedia =
  /** Photos or PDF pages: the originals (cropped from at full resolution) and the 1600 px copies (the fallback when an original can't be decoded, e.g. a HEIC photo). */
  | { kind: 'images'; originals: readonly Blob[]; archives: readonly Blob[] }
  /** The person's own video (kept only while the review is open). */
  | { kind: 'none'; video?: Blob | undefined };

export interface CoverEnv {
  deps: ImportDeps;
  familyId: string;
  upload: UploadFn;
  destroy: (publicId: string) => void;
}

/** The page's or post's own photo: fetched by the Worker, then re-encoded in the browser (EXIF and GPS gone, 1600 px). */
async function fromUrl(env: CoverEnv, url: string, signal: AbortSignal): Promise<Blob> {
  const bytes = await fetchImportImage(env.deps, env.familyId, url, signal);
  return (await compressImage(bytes, { ...COMPRESSION_PROFILES.archive })).blob;
}

/**
 * One cover per recipe, or null where there is none to offer. A link's photo belongs to the first
 * recipe of the answer only (a page with several recipes names one picture); a box belongs to its
 * own recipe; a video frame to the first recipe. A box whose picture is not in the request is no box.
 */
export function planCovers(result: { recipes: readonly AiRecipe[]; source: SourceInfo }, media: CoverMedia, env: CoverEnv): (CoverUpload | null)[] {
  return result.recipes.map((recipe, i) => {
    const box = media.kind === 'images' && recipe.cover && recipe.cover.image <= media.originals.length ? recipe.cover : null;
    const video = media.kind === 'none' && i === 0 ? media.video : undefined;
    const imageUrl = i === 0 ? result.source.imageUrl : null;
    const decision: CoverDecision = coverDecision({ imageUrl, hasBox: box !== null, hasFrame: video !== undefined, removed: false });
    if (decision === 'none' || decision === 'removed') return null;
    const source: CoverSource = decision === 'crop' ? 'crop' : decision === 'url' ? 'url' : 'frame';
    const load = async (signal: AbortSignal): Promise<Blob> => {
      if (decision === 'crop' && box && media.kind === 'images') {
        const original = media.originals[box.image - 1];
        const archive = media.archives[box.image - 1];
        if (!original) throw new Error('no such picture');
        try {
          return await cropBox(original, box);
        } catch (e) {
          // An original the browser can't decode (HEIC, say): the 1600 px copy has the same proportions.
          if (!archive) throw e;
          return await cropBox(archive, box);
        }
      }
      // No quiet switch from a link's photo to a frame of the person's video: a frame is private and its card says so.
      if (decision === 'url' && imageUrl) return await fromUrl(env, imageUrl, signal);
      if (decision === 'frame' && video) return await captureVideoFrame(video);
      throw new Error('nothing to make a cover from');
    };
    return new CoverUpload({ source, load, upload: env.upload, destroy: env.destroy });
  });
}
