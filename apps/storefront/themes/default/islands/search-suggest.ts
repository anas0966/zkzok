/**
 * `<search-suggest>` (P3-05a, ADR-0021): products as the shopper types in the header's search
 * (235). It wraps the search form and its `[role=combobox]` input, asks `data-endpoint`
 * (`/search/suggest`) after two letters and a short pause, and lists the answer in a listbox:
 * arrows move, Enter opens the product, Escape closes. Without JavaScript the form searches.
 * Every text comes from the server; nothing is written as HTML.
 * @module storefront
 */

/** A suggested product, as `/search/suggest` answers. */
interface Suggestion {
  readonly title: string;
  readonly url: string;
  readonly price: string;
  readonly image: { readonly src: string; readonly alt: string } | null;
}

/** The answer of `/search/suggest`. */
interface SuggestAnswer {
  readonly products: readonly Suggestion[];
  /** All results for the search. */
  readonly url: string;
  /** "All results for …". */
  readonly allLabel: string;
  /** "3 products", for screen readers. */
  readonly status: string;
}

/** Letters typed before asking. */
const MIN_QUERY_LENGTH = 2;

/** The pause after typing before asking, in milliseconds. */
const TYPING_PAUSE_MS = 200;

/** The header search's suggestions. */
class SearchSuggest extends HTMLElement {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #request: AbortController | null = null;
  #urls: string[] = [];
  #active = -1;

  /** Follows typing, keys and focus leaving. */
  connectedCallback(): void {
    const input = this.querySelector<HTMLInputElement>('[role=combobox]');
    if (!input) return;
    input.addEventListener('input', () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        void this.askSuggestions(input.value.trim());
      }, TYPING_PAUSE_MS);
    });
    input.addEventListener('keydown', (event) => {
      this.moveActive(event, input);
    });
    this.addEventListener('focusout', (event) => {
      if (!this.contains(event.relatedTarget as Node | null)) this.close(input);
    });
  }

  /**
   * Asks the server for products matching the search, cancelling the previous question.
   *
   * @param query - The words typed.
   */
  async askSuggestions(query: string): Promise<void> {
    const input = this.querySelector<HTMLInputElement>('[role=combobox]');
    this.#request?.abort();
    if (!input || query.length < MIN_QUERY_LENGTH) {
      if (input) this.close(input);
      return;
    }
    this.#request = new AbortController();
    const endpoint = new URL(this.dataset['endpoint'] ?? '/search/suggest', window.location.href);
    endpoint.searchParams.set('q', query);
    try {
      const response = await fetch(endpoint, {
        signal: this.#request.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;
      this.showSuggestions(input, (await response.json()) as SuggestAnswer);
    } catch {
      // A cancelled or failed question leaves the list as it was; the form still searches.
    }
  }

  /**
   * Lists the suggested products and the link to all results.
   *
   * @param input - The search input.
   * @param answer - The server's answer.
   */
  showSuggestions(input: HTMLInputElement, answer: SuggestAnswer): void {
    const list = this.querySelector<HTMLUListElement>('[role=listbox]');
    if (!list) return;
    const items = answer.products.map((product, index) => {
      const item = this.createOption(index, product.url);
      if (product.image) {
        const image = document.createElement('img');
        image.src = product.image.src;
        image.alt = '';
        image.width = 48;
        image.height = 48;
        item.append(image);
      }
      const title = document.createElement('span');
      title.className = 'suggest__title';
      title.textContent = product.title;
      const price = document.createElement('span');
      price.className = 'suggest__price';
      price.textContent = product.price;
      item.append(title, price);
      return item;
    });
    const all = this.createOption(items.length, answer.url);
    all.classList.add('suggest__all');
    all.textContent = answer.allLabel;
    list.replaceChildren(...items, all);
    this.#urls = [...answer.products.map((product) => product.url), answer.url];
    this.#active = -1;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    const status = this.querySelector('[role=status]');
    if (status) status.textContent = answer.status;
  }

  /**
   * Creates an option of the list that opens an address when chosen.
   *
   * @param index - Its position.
   * @param url - The address it opens.
   * @returns The option.
   */
  createOption(index: number, url: string): HTMLLIElement {
    const item = document.createElement('li');
    item.id = `${this.id || 'suggest'}-option-${String(index)}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'false');
    // Pressed before the input loses focus, so the list is still there to open.
    item.addEventListener('mousedown', (event) => {
      event.preventDefault();
      window.location.assign(url);
    });
    return item;
  }

  /**
   * Moves through the list with the arrows, opens the active option with Enter, and closes
   * the list with Escape.
   *
   * @param event - The key pressed in the input.
   * @param input - The search input.
   */
  moveActive(event: KeyboardEvent, input: HTMLInputElement): void {
    const list = this.querySelector<HTMLUListElement>('[role=listbox]');
    if (!list || list.hidden) return;
    const options = [...list.querySelectorAll<HTMLLIElement>('[role=option]')];
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(input);
      return;
    }
    if (event.key === 'Enter' && this.#active >= 0) {
      event.preventDefault();
      window.location.assign(this.#urls[this.#active] ?? '');
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    this.#active = (this.#active + step + options.length) % options.length;
    options.forEach((option, index) => {
      option.setAttribute('aria-selected', String(index === this.#active));
    });
    input.setAttribute('aria-activedescendant', options[this.#active]?.id ?? '');
  }

  /**
   * Hides the list.
   *
   * @param input - The search input.
   */
  close(input: HTMLInputElement): void {
    const list = this.querySelector<HTMLUListElement>('[role=listbox]');
    if (list) list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    this.#active = -1;
  }
}

customElements.define('search-suggest', SearchSuggest);
