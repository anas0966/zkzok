// The platform admin's catalogs and GraphQL documents (P5-04): both languages hold the same
// keys and placeholders, and every document is valid against the platform schema.
import { compareCatalogs } from '@zkzok/i18n';
import { listPlatformDocumentErrors } from '@zkzok/core/platform';
import { describe, expect, it } from 'vitest';
import ar from '../messages/ar.json';
import en from '../messages/en.json';
import * as documents from '../src/platform-documents.ts';

describe('the platform admin', () => {
  it('has the same messages in Arabic and English', () => {
    expect(compareCatalogs(en, ar)).toEqual([]);
  });

  it('sends only documents the platform schema accepts', () => {
    const sources = Object.entries(documents).filter(([, source]) => typeof source === 'string');
    expect(sources.length).toBe(10);
    for (const [name, source] of sources) {
      expect([name, listPlatformDocumentErrors(source)]).toEqual([name, []]);
    }
  });
});
