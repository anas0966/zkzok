/**
 * A store to browse (P3-04a): set up, with active products (Arabic, translated into English,
 * with images), a manual and an automated collection, a sale and a sold-out product, and its
 * local host registered for `wrangler dev`, and published theme settings (P3-04b: an
 * announcement, values, a story with its image, a button colour, the featured collection and
 * the footer's line; the hero keeps the theme's own heading). The end-to-end tests use it, and so does
 * `node apps/storefront/e2e/seed-store.ts` to look at the theme by hand.
 * @module storefront
 */
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import {
  createCollection,
  createProduct,
  saveProductTranslation,
  setProductMedia,
} from '@zkzok/core/catalog';
import {
  confirmMediaUpload,
  createS3MediaStorage,
  readMediaConfig,
  requestMediaUpload,
} from '@zkzok/core/media';
import { saveStorePaymentSettings } from '@zkzok/core/checkout';
import { readFieldCipherConfig } from '@zkzok/core/field-cipher';
import { publishTheme, saveThemeDraft } from '@zkzok/core/online-store';
import { saveShippingZone, updateShippingZoneCod } from '@zkzok/core/shipping';
import { createSetUpStore } from '@zkzok/core/testing';
import { closeDatabaseClient, createDatabaseClient, type DatabaseClient } from '@zkzok/db';
import { createPng, uploadWithForm } from '@zkzok/testing/images';
import { runWrangler } from '../scripts/wrangler.ts';
import { buildStoreHostKey } from '../src/hosts.ts';

/** The seeded store. */
export interface SeededStore {
  readonly storeId: string;
  /** Its owner, for setting it up further (P4-05). */
  readonly owner: string;
  /** Its local host, e.g. `seed-1a2b3c4d.localhost`. */
  readonly host: string;
  readonly name: string;
  /** Product handles by role. */
  readonly products: { readonly shirt: string; readonly soldOut: string };
  /** Collection handles. */
  readonly collections: { readonly linen: string; readonly shirts: string };
}

/** The products, in Arabic with their English titles. */
const PRODUCTS = [
  {
    title: 'قميص كتان واسع',
    english: 'Relaxed Linen Shirt',
    type: 'قمصان',
    price: 49_000,
    compareAt: 59_000,
  },
  { title: 'قميص كتان كاجوال', english: 'Casual Linen Shirt', type: 'قمصان', price: 45_000 },
  { title: 'قميص كتان ملفوف', english: 'Wrap Linen Shirt', type: 'قمصان', price: 52_000 },
  { title: 'فستان قميص من الكتان', english: 'Linen Shirt Dress', type: 'فساتين', price: 69_000 },
  { title: 'بنطال كتان واسع', english: 'Wide Linen Trousers', type: 'بناطيل', price: 59_000 },
  {
    title: 'وشاح من مزيج الصوف',
    english: 'Wool Blend Scarf',
    type: 'إكسسوارات',
    price: 24_000,
    soldOut: true,
  },
] as const;

/**
 * Uploads an image as the admin does, and returns its id.
 *
 * @param client - The database.
 * @param owner - The store's owner.
 * @param storeId - The store.
 * @returns The ready image's id.
 */
async function uploadSeedImage(
  client: DatabaseClient,
  owner: string,
  storeId: string,
): Promise<string> {
  const storage = createS3MediaStorage(readMediaConfig(process.env).storage);
  const png = createPng(400, 500);
  const upload = await requestMediaUpload(client, storage, owner, storeId, {
    fileName: 'product.png',
    contentType: 'image/png',
    byteSize: png.length,
  });
  const response = await uploadWithForm(upload.form, new Uint8Array(png), 'image/png');
  if (!response.ok) throw new Error(`Image upload failed: ${String(response.status)}`);
  return (await confirmMediaUpload(client, storage, owner, storeId, upload.media.id)).id;
}

/**
 * Creates the store and registers its host in the local `STORE_HOSTS` table.
 *
 * @returns The store.
 */
export async function seedStore(): Promise<SeededStore> {
  const client = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'seed',
  });
  try {
    const owner = randomUUID();
    const subdomain = `seed-${randomUUID().slice(0, 8)}`;
    const name = 'Urban Threads';
    const { storeId } = await createSetUpStore(client, owner, { name, subdomain });
    const store = { id: storeId };
    const handles: string[] = [];
    const ids: string[] = [];
    for (const [index, item] of PRODUCTS.entries()) {
      const created = await createProduct(client, owner, store.id, {
        title: item.title,
        descriptionHtml: '<p>قطعة خفيفة من كتان أوروبي، مغسولة مسبقًا حتى لا تنكمش.</p>',
        status: 'active',
        vendor: 'Urban Threads',
        productType: item.type,
        tags: ['linen'],
        options: [{ name: 'المقاس', values: ['S', 'M', 'L'] }],
        variants: ['S', 'M', 'L'].map((size) => ({
          optionValues: [size],
          sku: `${subdomain}-${String(index)}-${size}`,
          // The first product's L costs more, so choosing it changes the price (P3-05a).
          priceMinor: index === 0 && size === 'L' ? item.price + 2_000 : item.price,
          ...('compareAt' in item ? { compareAtPriceMinor: item.compareAt } : {}),
          // A sold-out product tracks stock and has none; the others sell without counting.
          trackQuantity: 'soldOut' in item,
        })),
      });
      await saveProductTranslation(client, owner, store.id, created.product.id, {
        locale: 'en',
        title: item.english,
      });
      const image = await uploadSeedImage(client, owner, store.id);
      // The first product has a second image, for the gallery (P3-05a).
      const extra = index === 0 ? [await uploadSeedImage(client, owner, store.id)] : [];
      await setProductMedia(client, owner, store.id, created.product.id, [
        { mediaId: image, alt: item.title },
        ...extra.map((mediaId) => ({ mediaId, alt: `${item.title} 2` })),
      ]);
      handles.push(created.product.handle);
      ids.push(created.product.id);
    }
    const linen = await createCollection(client, owner, store.id, {
      title: 'كتان',
      descriptionHtml: '<p>قطع تتنفّس للأيام الحارّة، بألوان طبيعية.</p>',
      kind: 'manual',
      sortOrder: 'manual',
      productIds: ids.slice(0, 4),
    });
    const shirts = await createCollection(client, owner, store.id, {
      title: 'قمصان',
      kind: 'automated',
      conditions: [{ field: 'product_type', operator: 'equals', value: 'قمصان' }],
    });
    await saveThemeDraft(client, owner, store.id, {
      accent: '#0f766e',
      announcement: {
        text: { ar: 'توصيل مجاني للطلبات فوق 50 دينارًا', en: 'Free delivery over 50 JOD' },
      },
      values: [
        { icon: 'truck', title: { ar: 'توصيل خلال يومين', en: 'Two-day delivery' } },
        { icon: 'return', title: { ar: 'إرجاع خلال 14 يومًا', en: '14-day returns' } },
      ],
      story: {
        eyebrow: { ar: 'قصتنا', en: 'Our story' },
        heading: { ar: 'كتان من عمّان', en: 'Linen from Amman' },
        text: { ar: 'نصنع قطعًا بسيطة تدوم.', en: 'We make simple pieces that last.' },
        imageId: await uploadSeedImage(client, owner, store.id),
      },
      featured: {
        heading: { ar: 'مختارات الكتان', en: 'Linen picks' },
        collection: linen.collection.handle,
      },
      footer: { about: { ar: 'ملابس كتان من عمّان.', en: 'Linen clothing from Amman.' } },
    });
    await publishTheme(client, owner, store.id);
    const host = `${subdomain}.localhost`;
    // Workers seeding at once can find the local KV's database busy; a short wait clears it.
    for (let attempt = 1; ; attempt += 1) {
      try {
        runWrangler([
          'kv',
          'key',
          'put',
          buildStoreHostKey(host),
          JSON.stringify({ storeId: store.id, primaryHost: host, defaultLocale: 'ar' }),
          '--binding',
          'STORE_HOSTS',
          '--local',
        ]);
        break;
      } catch (error) {
        if (attempt >= 5) throw error;
        await setTimeout(500 * attempt);
      }
    }
    return {
      storeId: store.id,
      owner,
      host,
      name,
      products: { shirt: handles[0] ?? '', soldOut: handles[PRODUCTS.length - 1] ?? '' },
      collections: { linen: linen.collection.handle, shirts: shirts.collection.handle },
    };
  } finally {
    await closeDatabaseClient(client);
  }
}

if (import.meta.main) {
  const seeded = await seedStore();
  console.warn(`Seeded: http://${seeded.host}:4330/`);
}

/**
 * Opens a seeded store's checkout (P4-05): Jordan ships Standard (3 JOD, 2–3 days), with
 * cash on delivery for 2 JOD, and the store takes bank transfers too.
 *
 * @param store - The seeded store.
 * @returns Resolves once saved.
 */
export async function prepareStoreCheckout(store: SeededStore): Promise<void> {
  const client = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'seed',
  });
  try {
    const zone = await saveShippingZone(client, store.owner, store.storeId, null, {
      name: 'الأردن',
      countries: ['JO'],
      rates: [{ name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 }],
    });
    await updateShippingZoneCod(client, store.owner, store.storeId, zone.id, {
      codEnabled: true,
      codFee: 2_000,
    });
    await saveStorePaymentSettings(
      { database: client, cipher: readFieldCipherConfig(process.env) },
      store.owner,
      store.storeId,
      {
        codEnabled: true,
        bankTransfer: {
          enabled: true,
          bankName: 'Arab Bank',
          accountHolder: 'Urban Threads',
          iban: 'JO94CBJO0010000000000131000302',
        },
      },
    );
  } finally {
    await closeDatabaseClient(client);
  }
}

/**
 * Seeds a store that sells and checks out (P4-05, P4-08c): `seedStore` then
 * `prepareStoreCheckout`.
 *
 * @returns The store.
 */
export async function seedCheckoutStore(): Promise<SeededStore> {
  const store = await seedStore();
  await prepareStoreCheckout(store);
  return store;
}
