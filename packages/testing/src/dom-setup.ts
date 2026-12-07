/**
 * Vitest setup for React component tests in jsdom: jest-dom matchers, cleanup after each
 * test, and the browser APIs jsdom lacks that Radix calls. Use it as `setupFiles:
 * ['@zkzok/testing/dom-setup']`.
 * @module testing
 */
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom lacks pointer capture, which Radix Toast (swipe) and Select call.
if (!('hasPointerCapture' in Element.prototype)) {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
  });
}

// jsdom lacks ResizeObserver, which Radix Checkbox and Switch use to size their hidden input.
if (!('ResizeObserver' in globalThis)) {
  /** Observes nothing: jsdom has no layout, so sizes never change. */
  class InertResizeObserver {
    observe(): void {
      // Nothing to observe without layout.
    }
    unobserve(): void {
      // Nothing was observed.
    }
    disconnect(): void {
      // Nothing to disconnect.
    }
  }
  Object.assign(globalThis, { ResizeObserver: InertResizeObserver });
}

afterEach(() => {
  cleanup();
});
