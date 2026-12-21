/**
 * `<filter-form>` (P3-05b, ADR-0021): a collection's filters. Without JavaScript the form
 * applies with its button; on wide screens, where the filters sit beside the grid, this
 * island applies a change at once (a box ticked, a price confirmed). On phones the sheet
 * keeps its button, so several filters are chosen before the page reloads.
 * @module storefront
 */

/** The width from which the filters sit beside the grid (the theme's `64rem`). */
const SIDEBAR_QUERY = '(min-width: 64rem)';

/** A collection's filter form. */
class FilterForm extends HTMLElement {
  /** Applies changes at once beside the grid. */
  connectedCallback(): void {
    const form = this.querySelector('form');
    if (!form) return;
    form.addEventListener('change', () => {
      if (window.matchMedia(SIDEBAR_QUERY).matches) form.requestSubmit();
    });
    // Enter in a price both confirms it (a change, submitted above) and submits the form
    // itself, in Firefox in that order: the page loads once (P3-12). A page shown again
    // from the back/forward cache submits anew.
    let submitted = false;
    form.addEventListener('submit', (event) => {
      if (submitted) event.preventDefault();
      submitted = true;
    });
    window.addEventListener('pageshow', () => {
      submitted = false;
    });
  }
}

customElements.define('filter-form', FilterForm);
