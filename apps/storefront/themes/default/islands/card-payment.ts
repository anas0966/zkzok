/**
 * `<card-payment>` (P5-05, ADR-0030): a card order's payment step. It shows the payment app's
 * framed fields (hidden without JavaScript, where the shopper pays on the app's own page),
 * then follows the payment as the server knows it: the bank's check (147) opens as a dialog
 * over the page, a declined card (146) says so, and a paid order (or one no longer waiting)
 * reloads its page. The browser never decides that an order is paid.
 * @module storefront
 */

/** How often the page asks for the payment's state, and for how long (its 30-minute hold). */
const POLL_MS = 2000;
const POLL_LIMIT_MS = 30 * 60 * 1000;

/** The payment's state, as the store's Worker answers it. */
interface PaymentStateJson {
  readonly status: string | null;
  readonly failureCode: string | null;
  readonly paid: boolean;
  readonly awaiting: boolean;
}

/** A card order's payment step. */
class CardPayment extends HTMLElement {
  #timer: number | undefined;
  #startedAt = 0;
  #lastFailure: string | null = null;

  /** Shows the fields and starts following the payment. */
  connectedCallback(): void {
    const frame = this.querySelector<HTMLElement>('[data-frame]');
    if (!frame) return;
    frame.hidden = false;
    this.#lastFailure = this.dataset['failure'] ?? null;
    this.#startedAt = Date.now();
    this.#schedulePoll();
  }

  /** Stops following the payment. */
  disconnectedCallback(): void {
    window.clearTimeout(this.#timer);
  }

  /** Asks again in a moment, within the order's hold. */
  #schedulePoll(): void {
    if (Date.now() - this.#startedAt > POLL_LIMIT_MS) return;
    this.#timer = window.setTimeout(() => {
      void this.#readState();
    }, POLL_MS);
  }

  /** Reads the payment's state and shows it. */
  async #readState(): Promise<void> {
    const url = this.dataset['stateUrl'];
    if (!url) return;
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        // No card payment any more (moved to cash on delivery, or cancelled): its page says.
        if (response.status === 404) window.location.reload();
        else this.#schedulePoll();
        return;
      }
      const state = (await response.json()) as PaymentStateJson;
      if (state.paid || !state.awaiting) {
        // The order's page, without its notices: its state lives at `<order>/payment`.
        window.location.replace(url.replace(/\/payment$/u, ''));
        return;
      }
      this.#showBankCheck(state.status === 'requiresAction');
      this.#showFailure(state.status === 'pending' ? state.failureCode : null);
    } catch {
      // A network hiccup: try again.
    }
    this.#schedulePoll();
  }

  /**
   * Opens or closes the bank's check over the page: the framed fields move into a dialog.
   *
   * @param open - Whether the bank asks the shopper to confirm.
   */
  #showBankCheck(open: boolean): void {
    const frame = this.querySelector<HTMLElement>('[data-frame]');
    const dialog = this.querySelector<HTMLElement>('[data-window]');
    if (!frame || !dialog || frame.hasAttribute('data-challenge') === open) return;
    frame.toggleAttribute('data-challenge', open);
    const bank = this.querySelector<HTMLElement>('[data-bank]');
    if (bank) bank.hidden = !open;
    if (open) {
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', bank?.textContent.trim() ?? '');
      this.querySelector('iframe')?.focus();
    } else {
      dialog.removeAttribute('role');
      dialog.removeAttribute('aria-modal');
      dialog.removeAttribute('aria-label');
    }
  }

  /**
   * Says why the last card did not go through, once per new reason.
   *
   * @param failureCode - The provider's code, or `null` when nothing failed.
   */
  #showFailure(failureCode: string | null): void {
    if (failureCode === this.#lastFailure) return;
    this.#lastFailure = failureCode;
    const alert = this.querySelector<HTMLElement>('[data-declined]');
    if (!alert) return;
    const reason = failureCode?.startsWith('authentication') ? 'authentication' : 'declined';
    for (const text of alert.querySelectorAll<HTMLElement>('[data-reason]')) {
      text.hidden = text.dataset['reason'] !== reason;
    }
    alert.hidden = failureCode === null;
  }
}

customElements.define('card-payment', CardPayment);
