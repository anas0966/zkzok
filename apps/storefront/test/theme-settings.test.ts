// The theme's settings on the store's pages (docs/tasks/P3-04b-theme-settings.md): the
// announcement, hero, values, story, featured collection and footer text a merchant
// published, the button colour with its fingerprint, and the defaults without settings.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { hashInlineStyle } from '../src/theme.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  TOKEN,
} from './fake-platform-api.ts';

const PLAIN_STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf67';

const image = (id: string) => ({
  id,
  alt: `صورة ${id}`,
  width: 1600,
  height: 1200,
  src: `https://images.example/${id}.webp`,
  srcset: {
    avif: `https://images.example/${id}.avif 256w`,
    webp: `https://images.example/${id}.webp 256w`,
  },
});

const products = [
  buildFakeProduct('linen-shirt', 'قميص كتان', 25_000),
  buildFakeProduct('newest', 'أحدث منتج', 1_000),
];
const collections = [
  {
    collection: {
      id: 'c1',
      handle: 'summer',
      title: 'صيف',
      descriptionHtml: '',
      seo: { title: 'صيف', description: null },
      image: null,
    },
    handles: ['linen-shirt'],
  },
];
const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads', 'ar', {
      accent: { color: '#0f766e', foreground: 'light' },
      announcement: 'توصيل مجاني فوق 50 دينار <b>',
      hero: {
        heading: 'صيف بلا حر',
        subheading: 'قطع كتان خفيفة',
        button: 'تسوقي',
        image: image('hero'),
      },
      values: [
        { icon: 'truck', title: 'توصيل سريع', text: 'خلال يومين' },
        { icon: 'lock', title: 'دفع آمن', text: null },
      ],
      story: { eyebrow: 'قصتنا', heading: 'من عمّان', text: 'بدأنا في 2020', image: image('story') },
      featured: { heading: 'مختارات الصيف', collection: 'summer' },
      footer: { about: 'متجر ملابس كتان من عمّان' },
    }),
    products,
    collections,
  },
  [PLAIN_STORE]: { store: buildFakeStore(PLAIN_STORE, 'Plain'), products, collections },
});
const env = {
  STORE_HOSTS: createFakeHostTable({
    'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
    'plain.example': { storeId: PLAIN_STORE, primaryHost: 'plain.example', defaultLocale: 'ar' },
  }),
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
};

/**
 * Asks the Worker for a store's home page.
 *
 * @param host - The store's host.
 * @returns The page and its policy.
 */
async function openHome(host: string) {
  const response = await handleStorefrontRequest(new Request(`https://${host}/`), env, api.fetch);
  expect(response.status).toBe(200);
  return {
    html: await response.text(),
    policy: response.headers.get('content-security-policy') ?? '',
  };
}

describe('the theme’s settings', () => {
  it('shows what the merchant published, escaped', async () => {
    const { html } = await openHome('shop.example');
    expect(html).toContain('class="announcement"');
    expect(html).toContain('توصيل مجاني فوق 50 دينار &lt;b&gt;');
    expect(html).toContain('صيف بلا حر');
    expect(html).toContain('قطع كتان خفيفة');
    expect(html).toContain('تسوقي');
    expect(html).toContain('https://images.example/hero.avif 256w');
    expect(html).toContain('class="values');
    expect(html).toContain('توصيل سريع');
    expect(html).toContain('دفع آمن');
    expect(html).toContain('class="story');
    expect(html).toContain('من عمّان');
    expect(html).toContain('https://images.example/story.avif 256w');
    expect(html).toContain('متجر ملابس كتان من عمّان');
  });

  it('reads the store in the page’s language, so its texts come in it', async () => {
    api.requested.length = 0;
    await handleStorefrontRequest(new Request('https://shop.example/en/search'), env, api.fetch);
    await handleStorefrontRequest(new Request('https://shop.example/search'), env, api.fetch);
    const storeReads = api.requested.filter((path) => /^\/[^?]*\/stores\/[^/?]+(\?|$)/u.test(path));
    expect(
      storeReads.map((path) => new URL(path, 'https://api.test').searchParams.get('locale')),
    ).toEqual(['en', null]);
  });

  it('takes the featured products from the chosen collection', async () => {
    const { html } = await openHome('shop.example');
    expect(html).toContain('مختارات الصيف');
    expect(html).toContain('/collections/summer');
    expect(html).toContain('قميص كتان');
    expect(html).not.toContain('أحدث منتج');
  });

  it('colours the buttons with a second style allowed by its fingerprint', async () => {
    const { html, policy } = await openHome('shop.example');
    const accent = ':root{--primary:#0f766e;--primary-foreground:var(--background)}';
    expect(html).toContain(`<style>${accent}</style>`);
    expect(policy).toContain(`'${await hashInlineStyle(accent)}'`);
  });

  it('keeps the theme’s defaults without settings, and makes no claims for the merchant', async () => {
    const { html, policy } = await openHome('plain.example');
    expect(html).not.toContain('class="announcement"');
    expect(html).not.toContain('class="values');
    expect(html).not.toContain('class="story');
    expect(html).toContain('أهلًا بك في');
    expect(html).toContain('أحدث منتج');
    expect(html.match(/<style>/gu)).toHaveLength(1);
    expect(policy.match(/'sha256-/gu)).toHaveLength(1);
  });
});
