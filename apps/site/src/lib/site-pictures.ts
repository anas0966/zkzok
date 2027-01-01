/**
 * The site's pictures (P5-13): each built by Astro's image service in AVIF and WebP at two
 * widths, with a PNG fallback.
 * @module site
 */
import type { SitePicture } from '../components/home-page.tsx';

/** An image service's output, as Astro's `getImage` answers it. */
interface BuiltImage {
  readonly src: string;
  readonly srcSet: { readonly attribute: string };
  readonly attributes: Record<string, unknown>;
}

/** Builds one format of a picture. */
type BuildImage = (format: 'avif' | 'webp' | 'png') => Promise<BuiltImage>;

/**
 * Builds a picture's formats and fallback.
 *
 * @param buildImage - Builds one format (Astro's `getImage` with the picture's options).
 * @param size - The picture's width and height.
 * @param size.width - Its width.
 * @param size.height - Its height.
 * @returns The picture, ready for `<picture>`.
 */
export async function buildSitePicture(
  buildImage: BuildImage,
  size: { readonly width: number; readonly height: number },
): Promise<SitePicture> {
  const [avif, webp, png] = await Promise.all([
    buildImage('avif'),
    buildImage('webp'),
    buildImage('png'),
  ]);
  return {
    sources: [
      { type: 'image/avif', srcSet: avif.srcSet.attribute },
      { type: 'image/webp', srcSet: webp.srcSet.attribute },
    ],
    src: png.src,
    width: size.width,
    height: size.height,
  };
}
