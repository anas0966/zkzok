/**
 * `<product-gallery>` (P3-05a, ADR-0021): the product's images. Without JavaScript they sit
 * in a track that scrolls sideways (scroll snap) and the thumbnails link to each image; this
 * island scrolls smoothly to a thumbnail's image and marks the image in view on the
 * thumbnails and dots (`aria-current`).
 * @module storefront
 */

/** The product page's gallery. */
class ProductGallery extends HTMLElement {
  #observer: IntersectionObserver | null = null;

  /** Follows the image in view and the thumbnails' clicks. */
  connectedCallback(): void {
    const track = this.querySelector<HTMLElement>('[data-gallery-track]');
    if (!track) return;
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) this.markCurrent(entry.target.id);
        }
      },
      { root: track, threshold: 0.6 },
    );
    for (const slide of track.querySelectorAll('[data-gallery-slide]')) {
      this.#observer.observe(slide);
    }
    this.addEventListener('click', (event) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-gallery-link]');
      const slide = link ? track.querySelector(link.hash) : null;
      if (!slide) return;
      event.preventDefault();
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      slide.scrollIntoView({
        behavior: still ? 'auto' : 'smooth',
        block: 'nearest',
        inline: 'center',
      });
      this.markCurrent(slide.id);
    });
  }

  /** Stops following the images. */
  disconnectedCallback(): void {
    this.#observer?.disconnect();
  }

  /**
   * Marks the links to one image as current.
   *
   * @param slideId - The image's element id.
   */
  markCurrent(slideId: string): void {
    for (const link of this.querySelectorAll<HTMLAnchorElement>('a[data-gallery-link]')) {
      if (link.hash === `#${slideId}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }
}

customElements.define('product-gallery', ProductGallery);
