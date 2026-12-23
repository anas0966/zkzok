/**
 * `<checkout-form>` (P4-05): the checkout's form. Without JavaScript its "update" button
 * prices a new country, governorate, rate or way to pay; this island presses it as soon as
 * one changes, so the rates and totals follow the shopper's choice. A second press while the
 * page reloads is ignored, so an order is never sent twice from one page.
 * @module storefront
 */

import { ensureSingleSubmit } from './shared/single-submit.ts';

/** The fields whose change prices the checkout again. */
const PRICED_FIELDS = new Set(['country', 'region', 'rate_id', 'payment_method']);

/** The checkout's form. */
class CheckoutForm extends HTMLElement {
  /** Updates the prices on a priced field's change, and sends the form once. */
  connectedCallback(): void {
    const form = this.querySelector('form');
    const update = form?.querySelector<HTMLButtonElement>('button[value="update"]');
    if (!form || !update) return;
    form.addEventListener('change', (event) => {
      const field = event.target as HTMLInputElement | HTMLSelectElement;
      if (!PRICED_FIELDS.has(field.name)) return;
      // A new country has other governorates: the old one is not sent.
      if (field.name === 'country') {
        const region = form.querySelector<HTMLSelectElement>('select[name="region"]');
        if (region) region.value = '';
      }
      form.requestSubmit(update);
    });
    ensureSingleSubmit(form);
  }
}

customElements.define('checkout-form', CheckoutForm);
