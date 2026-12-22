/**
 * `<variant-picker>` (P3-05a, ADR-0021): the product page's options. Without JavaScript they
 * are radio buttons in a GET form that reloads the page on the chosen variant; this island
 * updates the price, saving, stock and crossed-out values in place, and names the variant in
 * the address. It uses the Worker's own rules (`variant-selection.ts`), so both agree.
 *
 * The element holds: `data-variants` (JSON, from the server, every text formatted), and the
 * stock texts `data-in-stock`, `data-out-of-stock`, `data-missing`.
 * @module storefront
 */
import {
  describeOptionChoices,
  findSelectedVariant,
  type SelectableOption,
} from '../../../src/variant-selection.ts';

/** A variant as the server describes it for the island. */
interface PickerVariant {
  readonly id: string;
  readonly optionValues: readonly string[];
  readonly available: boolean;
  readonly price: string;
  readonly compareAt: string;
  readonly save: string;
}

/**
 * Sets an element's text, hiding it when there is none.
 *
 * @param element - The element, if the page has it.
 * @param text - Its text.
 */
function showText(element: HTMLElement | null, text: string): void {
  if (!element) return;
  element.textContent = text;
  element.hidden = text === '';
}

/** The product's option picker. */
class VariantPicker extends HTMLElement {
  #variants: readonly PickerVariant[] = [];

  /** Reads the variants and follows the form's changes. */
  connectedCallback(): void {
    try {
      this.#variants = JSON.parse(this.dataset['variants'] ?? '[]') as PickerVariant[];
    } catch {
      return;
    }
    this.querySelector('form')?.addEventListener('change', () => {
      this.showChoice();
    });
  }

  /** Shows the chosen variant: price, saving, stock, crossed-out values, and the address. */
  showChoice(): void {
    const fieldsets = [...this.querySelectorAll<HTMLFieldSetElement>('fieldset[data-option]')];
    const options: SelectableOption[] = fieldsets.map((fieldset) => ({
      name: '',
      values: [...fieldset.querySelectorAll<HTMLInputElement>('input[type=radio]')].map(
        (input) => ({ value: input.value, label: input.dataset['label'] ?? input.value }),
      ),
    }));
    const selected = fieldsets.map(
      (fieldset) =>
        fieldset.querySelector<HTMLInputElement>('input[type=radio]:checked')?.value ?? undefined,
    );
    const variant = findSelectedVariant(this.#variants, selected);
    const choices = describeOptionChoices(options, this.#variants, selected);
    fieldsets.forEach((fieldset, index) => {
      const inputs = fieldset.querySelectorAll<HTMLInputElement>('input[type=radio]');
      inputs.forEach((input, valueIndex) => {
        const choice = choices[index]?.[valueIndex];
        input.closest('.swatch')?.classList.toggle('is-unavailable', choice?.available === false);
        if (input.checked) {
          showText(fieldset.querySelector('[data-option-label]'), input.dataset['label'] ?? '');
        }
      });
    });
    const stock = this.querySelector<HTMLElement>('[data-variant-stock]');
    // The add-to-cart form (P4-04) posts the chosen variant, and only one on sale.
    const buy = document.querySelector<HTMLFormElement>('form[data-cart-add]');
    const variantInput = buy?.querySelector<HTMLInputElement>('[data-variant-input]');
    const addButton = buy?.querySelector<HTMLButtonElement>('[data-add-button]');
    if (variantInput) variantInput.value = variant?.id ?? '';
    if (addButton) addButton.disabled = variant?.available !== true;
    if (!variant) {
      showText(stock, this.dataset['missing'] ?? '');
      stock?.classList.replace('stock--in', 'stock--out');
      return;
    }
    showText(this.querySelector('[data-variant-price]'), variant.price);
    showText(this.querySelector('[data-variant-compare]'), variant.compareAt);
    showText(this.querySelector('[data-variant-save]'), variant.save);
    showText(
      stock,
      (variant.available ? this.dataset['inStock'] : this.dataset['outOfStock']) ?? '',
    );
    stock?.classList.toggle('stock--in', variant.available);
    stock?.classList.toggle('stock--out', !variant.available);
    const address = new URL(window.location.href);
    for (const key of [...address.searchParams.keys()]) {
      if (/^option\d+$/u.test(key)) address.searchParams.delete(key);
    }
    address.searchParams.set('variant', variant.id);
    window.history.replaceState(null, '', address);
  }
}

customElements.define('variant-picker', VariantPicker);
