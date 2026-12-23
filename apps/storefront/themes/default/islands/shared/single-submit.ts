/**
 * Islands' shared helper (P3-05b, P4-05): a form sends once per page view, so a second
 * press (or Enter after a change already sent it) cannot load the page twice or send an
 * order twice. A page shown again from the back/forward cache may send anew. Bundled into
 * each island that imports it; not an island itself.
 * @module storefront
 */

/**
 * Lets a form send once until the page is shown again.
 *
 * @param form - The form.
 */
export function ensureSingleSubmit(form: HTMLFormElement): void {
  let submitted = false;
  form.addEventListener('submit', (event) => {
    if (submitted) event.preventDefault();
    submitted = true;
  });
  window.addEventListener('pageshow', () => {
    submitted = false;
  });
}
