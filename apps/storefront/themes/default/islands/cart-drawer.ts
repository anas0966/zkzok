/**
 * `<cart-drawer>` (P4-04, owner's decision; Figma 72): the header's cart. It shows the units
 * in the cart from the `cart_count` cookie (pages are the same for every shopper in the cache),
 * posts the product page's "Add to cart" form in place and opens the drawer with the Worker's
 * answer, and does the same for the drawer's own quantity forms. Without JavaScript the forms
 * post and the Worker goes to the cart page. The drawer's HTML is the Worker's, escaped by the
 * theme engine.
 *
 * The element holds the cart link's
 * `[data-cart-count]` and the `dialog[data-drawer]`.
 * @module storefront
 */

/** The header that asks the Worker for the drawer instead of a page. */
const DRAWER_VIEW_HEADER = 'X-Cart-View';

/** The answer's header with the cart's units. */
const COUNT_HEADER = 'X-Cart-Count';

/**
 * Reads the cart's units from the `cart_count` cookie.
 *
 * @returns The units, 0 without a cart.
 */
function readCookieCount(): number {
  const match = /(?:^|;\s*)cart_count=(\d{1,4})(?:;|$)/u.exec(document.cookie);
  return match ? Number(match[1]) : 0;
}

/** The header's cart: its count and its drawer. */
class CartDrawer extends HTMLElement {
  #dialog: HTMLDialogElement | null = null;

  /** Shows the count, and takes over the add-to-cart and drawer forms. */
  connectedCallback(): void {
    this.#dialog = this.querySelector('dialog[data-drawer]');
    this.showCount(readCookieCount());
    document.addEventListener('submit', (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !this.#dialog) return;
      const adding = form.matches('form[data-cart-add]');
      const inDrawer = this.#dialog.contains(form) && form.matches('form[data-cart-form]');
      if (!adding && !inDrawer) return;
      event.preventDefault();
      void this.sendForm(form, event.submitter);
    });
    this.#dialog?.addEventListener('click', (event) => {
      const target = event.target as Element | null;
      // The close button, or a click on the backdrop (the dialog itself).
      if (target === this.#dialog || target?.closest('[data-drawer-close]')) this.#dialog?.close();
    });
  }

  /**
   * Shows the cart's units on the cart link.
   *
   * @param count - The units.
   */
  showCount(count: number): void {
    const badge = this.querySelector<HTMLElement>('[data-cart-count]');
    if (!badge) return;
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }

  /**
   * Posts a cart form in place and opens the drawer with the answer; follows the form's own
   * address when the Worker cannot answer a drawer.
   *
   * @param form - The form.
   * @param submitter - The button that sent it (its name and value are part of the form).
   */
  async sendForm(form: HTMLFormElement, submitter: HTMLElement | null): Promise<void> {
    const fields = new FormData(form, submitter instanceof HTMLButtonElement ? submitter : null);
    const buttons = [...form.querySelectorAll<HTMLButtonElement>('button')];
    for (const button of buttons) button.disabled = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: new URLSearchParams(fields as unknown as Record<string, string>),
        headers: { [DRAWER_VIEW_HEADER]: 'drawer' },
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error(String(response.status));
      this.showDrawer(await response.text(), response.headers.get(COUNT_HEADER));
    } catch {
      form.submit();
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  }

  /**
   * Puts the Worker's drawer in the dialog and opens it.
   *
   * @param html - The drawer's HTML.
   * @param count - The cart's units, from the answer.
   */
  showDrawer(html: string, count: string | null): void {
    if (!this.#dialog) return;
    this.#dialog.innerHTML = html;
    if (count !== null) this.showCount(Number(count));
    if (!this.#dialog.open) this.#dialog.showModal();
    this.#dialog.querySelector<HTMLElement>('[data-drawer-close]')?.focus();
  }
}

customElements.define('cart-drawer', CartDrawer);
