/**
 * Shows why a sales form came back unsent (P5-13): the API sends the visitor back with
 * `?error=invalid` or `?error=busy`, and the form's matching message is revealed.
 * @module site
 */

/**
 * Reveals the form message named by the address's `error`, if any.
 *
 * @param page - The document.
 * @param search - The address's query, e.g. `location.search`.
 * @returns The reason shown, or `null`.
 */
export function showFormError(page: Document, search: string): string | null {
  const error = new URLSearchParams(search).get('error');
  if (!error) return null;
  for (const message of page.querySelectorAll<HTMLElement>('[data-form-error]')) {
    if (message.dataset['formError'] === error) {
      message.hidden = false;
      return error;
    }
  }
  return null;
}
