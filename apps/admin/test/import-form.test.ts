// The import screen's pure helpers (docs/tasks/P2-10-product-import.md): steps, how sure a
// column's match is, free fields, the template and the skipped rows' report.
import { IMPORT_FIELDS } from '@zkzok/core/imports/rules';
import { describe, expect, it } from 'vitest';
import {
  buildImportTemplateCsv,
  buildIssuesCsv,
  listFreeFields,
  readColumnMatch,
  readImportStep,
} from '../src/import-form.ts';

describe('import form helpers', () => {
  it('reads the step from the import and its job', () => {
    expect(readImportStep(null, null)).toBe('upload');
    expect(readImportStep('uploaded', null)).toBe('upload');
    expect(readImportStep('analyzed', null)).toBe('map');
    expect(readImportStep('previewed', null)).toBe('review');
    expect(readImportStep('importing', null)).toBe('importing');
    expect(readImportStep('importing', 'running')).toBe('importing');
    expect(readImportStep('importing', 'cancelled')).toBe('done');
    expect(readImportStep('finished', 'succeeded')).toBe('done');
  });

  it('marks a column skipped, changed or matched', () => {
    expect(readColumnMatch(null, 'title')).toBe('skipped');
    expect(readColumnMatch('vendor', 'title')).toBe('check');
    expect(readColumnMatch('title', 'title')).toBe('matched');
  });

  it('offers each field to one column only', () => {
    const mapping = ['title', null, 'price'] as const;
    const free = listFreeFields(mapping, 2, IMPORT_FIELDS);
    expect(free).toContain('price');
    expect(free).not.toContain('title');
    expect(free).toHaveLength(IMPORT_FIELDS.length - 1);
  });

  it('builds the template and a report with formulas neutralised', () => {
    const template = buildImportTemplateCsv().split(/\r?\n/u);
    expect(template[0]).toContain('"Handle","Title"');
    expect(template).toHaveLength(4);
    const report = buildIssuesCsv(
      ['Row', 'Problem', 'Value'],
      [{ row: 7, code: 'invalid_price', value: '=HYPERLINK("x")' }],
      (code) => `problem ${code}`,
    );
    expect(report).toContain('"7","problem invalid_price",');
    expect(report).not.toMatch(/,"=HYPERLINK/u);
  });
});
