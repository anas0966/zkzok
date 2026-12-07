import { describe, expect, it } from 'vitest';
import { buildTestMatrixProjects, readTestMatrix, TEST_BROWSERS } from '../src/matrix.ts';

describe('readTestMatrix', () => {
  it('reads browser, locale, direction and scheme from a project name', () => {
    expect(readTestMatrix('webkit-ar-dark')).toEqual({
      browser: 'webkit',
      locale: 'ar',
      dir: 'rtl',
      colorScheme: 'dark',
    });
    expect(readTestMatrix('iphone-en-light')).toEqual({
      browser: 'iphone',
      locale: 'en',
      dir: 'ltr',
      colorScheme: 'light',
    });
  });

  it('rejects names outside the matrix', () => {
    expect(() => readTestMatrix('chromium')).toThrow(/not a matrix project name/);
    expect(() => readTestMatrix('edge-ar-light')).toThrow();
    expect(() => readTestMatrix('chromium-fr-light')).toThrow();
    expect(() => readTestMatrix('chromium-ar-light-extra')).toThrow();
  });
});

describe('buildTestMatrixProjects', () => {
  it('builds 20 projects for the full matrix, each readable back', () => {
    const projects = buildTestMatrixProjects();
    expect(projects).toHaveLength(TEST_BROWSERS.length * 2 * 2);
    for (const p of projects) expect(() => readTestMatrix(p.name ?? '')).not.toThrow();
  });

  it('sets locale, colour scheme and Accept-Language on each project', () => {
    const project = buildTestMatrixProjects(['chromium']).find(
      (p) => p.name === 'chromium-ar-dark',
    );
    expect(project?.use).toMatchObject({
      locale: 'ar',
      colorScheme: 'dark',
      extraHTTPHeaders: { 'Accept-Language': 'ar' },
    });
  });
});
