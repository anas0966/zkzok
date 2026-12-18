/**
 * `<details-dismiss>` (P3-05a, ADR-0021): a `<details>` menu (the phone drawer, the language
 * and market picker) that also closes with Escape, returning focus to its button, or with a
 * click outside it. Opening one closes the others. Without JavaScript the menu still opens
 * and closes from its button.
 * @module storefront
 */

/** A menu that closes like a popover. */
class DetailsDismiss extends HTMLElement {
  /** Follows Escape, clicks outside and other menus opening. */
  connectedCallback(): void {
    const details = this.querySelector('details');
    if (!details) return;
    this.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !details.open) return;
      details.open = false;
      details.querySelector('summary')?.focus();
    });
    document.addEventListener('click', (event) => {
      if (details.open && !this.contains(event.target as Node)) details.open = false;
    });
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      for (const other of document.querySelectorAll('details-dismiss details[open]')) {
        if (other !== details) (other as HTMLDetailsElement).open = false;
      }
    });
  }
}

customElements.define('details-dismiss', DetailsDismiss);
