import { describe, expect, it } from 'vitest';
import { createThemeEngine } from '../src/theme-engine.ts';

const render = (source: string, scope: Record<string, unknown> = {}) =>
  createThemeEngine({
    templates: { 'page.liquid': source },
    translate: (key, values) =>
      `«${key}${values['count'] === undefined ? '' : `:${String(values['count'])}`}»`,
    filters: { shout: (value) => `${String(value)}!` },
  }).renderFile('page', scope);

describe('createThemeEngine', () => {
  it('escapes every output unless the template asks for raw', async () => {
    const name = '<script>alert(1)</script>';
    expect(await render('{{ name }}', { name })).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(await render('{{ name | upcase }}', { name: '<b>' })).toBe('&lt;B&gt;');
    expect(await render('{{ html | raw }}', { html: '<b>ok</b>' })).toBe('<b>ok</b>');
  });

  it('reads only own properties', async () => {
    expect(
      await render('[{{ product.constructor }}][{{ product.__proto__ }}][{{ product.title }}]', {
        product: { title: 'Shirt' },
      }),
    ).toBe('[][][Shirt]');
  });

  it('translates with the t filter, escaped too', async () => {
    expect(await render("{{ 'a.b' | t }}")).toBe('«a.b»');
  });

  it('passes named values to t, never objects, and adds the theme’s filters', async () => {
    expect(await render("{{ 'n' | t: count: 3, other: x }}", { x: { a: 1 } })).toBe('«n:3»');
    expect(await render('{{ name | shout }}', { name: '<b>' })).toBe('&lt;b&gt;!');
  });

  it('refuses unknown filters', async () => {
    await expect(render('{{ x | nope }}', { x: 1 })).rejects.toThrow(/nope/u);
  });

  it('stops a render past its limits', async () => {
    const huge = '{% for i in (1..100000000) %}{{ i }}{% endfor %}';
    await expect(render(huge)).rejects.toThrow(/limit/iu);
  });

  it('cannot reach the file system', async () => {
    await expect(render("{% include '/etc/passwd' %}")).rejects.toThrow();
  });
});
