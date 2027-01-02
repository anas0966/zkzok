import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from '@tailwindcss/node';
import { describe, expect, it } from 'vitest';
import {
  buildColorVariables,
  buildNativeTokens,
  buildTextStyleUtilities,
  buildTypographyVariables,
  convertLetterSpacing,
  convertLineHeight,
  formatPixelsAsRem,
  mapFontWeight,
} from '../src/build.ts';
import { runDesignTokensCli, TOKEN_PATHS } from '../src/cli.ts';
import { calculateContrastRatio, checkContrastPairs } from '../src/contrast.ts';
import { parseFigmaExport, resolveVariableValue, type FigmaExport } from '../src/figma-export.ts';
import { renderTokensCss } from '../src/render.ts';

const REPO = join(import.meta.dirname, '..', '..', '..');
const figma = parseFigmaExport(JSON.parse(readFileSync(join(REPO, TOKEN_PATHS.export), 'utf8')));

describe('parseFigmaExport', () => {
  it('rejects exports missing a collection or a mode', () => {
    expect(() => parseFigmaExport({})).toThrow(/arrays/);
    expect(() =>
      parseFigmaExport({
        ...figma,
        collections: figma.collections.filter((c) => c.name !== 'Color'),
      }),
    ).toThrow(/"Color"/);
    const noDark = figma.collections.map((c) =>
      c.name === 'Color' ? { ...c, modes: ['Light'] } : c,
    );
    expect(() => parseFigmaExport({ ...figma, collections: noDark })).toThrow(/mode "Dark"/);
  });
});

describe('resolveVariableValue', () => {
  it('follows aliases into Primitives for each mode', () => {
    const background = figma.collections
      .find((c) => c.name === 'Color')
      ?.variables.find((v) => v.name === 'background');
    if (!background) throw new Error('fixture');
    expect(resolveVariableValue(figma, background, 'Light')).toBe('#ffffff');
    expect(resolveVariableValue(figma, background, 'Dark')).toBe('#09090b');
  });

  it('detects alias cycles and missing targets', () => {
    const cyclic: FigmaExport = {
      ...figma,
      collections: [
        {
          name: 'X',
          modes: ['Value'],
          variables: [
            { name: 'a', type: 'COLOR', values: { Value: { alias: 'b' } } },
            { name: 'b', type: 'COLOR', values: { Value: { alias: 'a' } } },
            { name: 'c', type: 'COLOR', values: { Value: { alias: 'missing' } } },
          ],
        },
      ],
    };
    const [a, , c] = cyclic.collections[0]?.variables ?? [];
    if (!a || !c) throw new Error('fixture');
    expect(() => resolveVariableValue(cyclic, a, 'Value')).toThrow(/cycle/);
    expect(() => resolveVariableValue(cyclic, c, 'Value')).toThrow(/not found/);
  });
});

describe('unit conversions', () => {
  it('converts pixels, line heights, letter spacing and weights', () => {
    expect(formatPixelsAsRem(13)).toBe('0.8125rem');
    expect(formatPixelsAsRem(0)).toBe('0');
    expect(convertLineHeight({ unit: 'PERCENT', value: 110.00000238418579 }, 36)).toBe('1.1');
    expect(convertLineHeight({ unit: 'PIXELS', value: 64 }, 60)).toBe('1.067');
    expect(convertLineHeight({ unit: 'AUTO', value: 0 }, 16)).toBe('normal');
    expect(convertLetterSpacing({ unit: 'PERCENT', value: -2.5 }, 36)).toBe('-0.025em');
    expect(convertLetterSpacing({ unit: 'PIXELS', value: -1.5 }, 60)).toBe('-0.025em');
    expect(convertLetterSpacing({ unit: 'PERCENT', value: 0 }, 14)).toBe('0');
    expect(mapFontWeight('Semi Bold')).toBe(600);
    expect(mapFontWeight('SemiBold')).toBe(600);
    expect(() => mapFontWeight('Black')).toThrow();
  });
});

describe('contrast', () => {
  it('computes WCAG ratios', () => {
    expect(calculateContrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(calculateContrastRatio('#123456', '#123456')).toBe(1);
    expect(() => calculateContrastRatio('red', '#000000')).toThrow();
  });

  it('passes every design-system pair in both themes', () => {
    expect(checkContrastPairs(buildColorVariables(figma))).toEqual([]);
  });

  it('reports a weak pair and an unknown token', () => {
    const themes = { light: { text: '#a1a1aa', page: '#ffffff' } };
    expect(checkContrastPairs(themes, [['text', 'page']])).toEqual([
      { theme: 'light', text: 'text', background: 'page', ratio: 2.56 },
    ]);
    expect(() => checkContrastPairs(themes, [['text', 'nope']])).toThrow(/not found/);
  });
});

describe('renderTokensCss', () => {
  const css = renderTokensCss(figma);

  it('puts light colours on :root, dark on [data-theme="dark"] and Arabic type on :lang(ar)', () => {
    expect(css).toMatch(/:root \{[^}]*--background: #ffffff;/);
    expect(css).toMatch(/\[data-theme="dark"\] \{[^}]*--background: #09090b;/);
    expect(css).toMatch(
      /:lang\(ar\) \{[^}]*--tracking-scale: 0;[^}]*"Noto Sans Arabic Variable", "Noto Sans Arabic"[^}]*--font-size-xs: 0.8125rem;/,
    );
  });

  it('makes one utility per Figma text style', () => {
    expect(buildTextStyleUtilities(figma)).toHaveLength(figma.textStyles.length);
    expect(css).toContain('@utility text-body-small-medium {');
  });

  it('compiles with Tailwind 4 into working utilities', async () => {
    const compiler = await compile(`@import "tailwindcss";\n${css}`, {
      base: join(import.meta.dirname, '..'),
      onDependency: () => undefined,
    });
    const out = compiler.build([
      'bg-background',
      'text-muted-foreground',
      'rounded-lg',
      'shadow-md',
      'text-heading-h1',
      'font-sans',
      'text-sm',
    ]);
    // `@theme inline` points utilities at the theme variables, so data-theme and :lang(ar) switch them.
    expect(out).toMatch(/\.bg-background \{\s*background-color: var\(--background\);/);
    expect(out).toMatch(/\.text-muted-foreground \{\s*color: var\(--muted-foreground\);/);
    expect(out).toMatch(/\.rounded-lg \{\s*border-radius: 10px;/);
    expect(out).toMatch(/\.text-sm \{\s*font-size: var\(--font-size-sm\);/);
    expect(out).toMatch(/\.font-sans \{\s*font-family: var\(--font-sans-family\);/);
    expect(out).toMatch(
      /\.text-heading-h1 \{[^}]*font-weight: 700;[^}]*letter-spacing: calc\(-0\.025em \* var\(--tracking-scale\)\);/,
    );
    expect(out).toContain('0 4px 6px -1px var(--tw-shadow-color, #0000001a)');
  });
});

describe('runDesignTokensCli', () => {
  it('fails --check after a manual edit and passes after regenerating', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tokens-'));
    mkdirSync(join(repo, 'packages', 'ui', 'src', 'tokens'), { recursive: true });
    mkdirSync(join(repo, 'apps', 'mobile', 'src', 'theme'), { recursive: true });
    cpSync(join(REPO, TOKEN_PATHS.export), join(repo, TOKEN_PATHS.export));
    expect(runDesignTokensCli(['--root', repo])).toBe(0);
    expect(runDesignTokensCli(['--check', '--root', repo])).toBe(0);
    writeFileSync(join(repo, TOKEN_PATHS.css), '/* edited by hand */\n');
    expect(runDesignTokensCli(['--check', '--root', repo])).toBe(1);
    expect(runDesignTokensCli(['--root', repo])).toBe(0);
    writeFileSync(join(repo, TOKEN_PATHS.textStyles), '// edited by hand\n');
    expect(runDesignTokensCli(['--check', '--root', repo])).toBe(1);
    expect(runDesignTokensCli(['--root', repo])).toBe(0);
    writeFileSync(join(repo, TOKEN_PATHS.native), '// edited by hand\n');
    expect(runDesignTokensCli(['--check', '--root', repo])).toBe(1);
    expect(readFileSync(join(repo, TOKEN_PATHS.css), 'utf8')).toContain('@utility text-heading-h1');
  });
});

describe('buildNativeTokens', () => {
  const tokens = buildNativeTokens(figma);

  it('gives the phone app the same colours as the stylesheet, in both themes', () => {
    expect(tokens.colors).toEqual(buildColorVariables(figma));
  });

  it('keeps sizes in pixels per language, so Arabic takes its own scale', () => {
    const css = buildTypographyVariables(figma);
    for (const language of ['en', 'ar'] as const) {
      for (const [name, pixels] of Object.entries(tokens.fonts[language].fontSizes)) {
        expect(formatPixelsAsRem(pixels)).toBe(css[language].fontSizes[name]);
      }
    }
    expect(tokens.radius['md']).toBeGreaterThan(0);
    expect(tokens.space['4']).toBe(16);
  });

  it("follows each text style's bound size, weight, line height and spacing", () => {
    const utilities = buildTextStyleUtilities(figma);
    for (const utility of utilities) {
      const style = tokens.textStyles[utility.name];
      expect(style?.fontWeight).toBe(String(utility.fontWeight));
      expect(style?.lineHeight ?? 'normal').toBe(
        utility.lineHeight === 'normal' ? 'normal' : Number(utility.lineHeight),
      );
      if (utility.fontSize.startsWith('var(')) {
        expect(utility.fontSize).toBe(`var(--font-size-${style?.size ?? ''})`);
      }
    }
    // A style without a bound size (Display/Eyebrow) takes the nearest size of the scale.
    expect(tokens.textStyles['display-eyebrow']?.size).toBe('xs');
  });
});
