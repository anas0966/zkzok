// Setup for jsdom tests of the catalog editors (products and collections): longer waits for
// these large screens under the parallel run, and the layout calls ProseMirror makes.
import { configure } from '@testing-library/react';
import { vi } from 'vitest';

// The editors are large screens: under the full parallel run, their steps take longer.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 30_000 });

// ProseMirror measures text to keep the selection in view; jsdom has no layout.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Element.prototype.scrollIntoView = () => undefined;
