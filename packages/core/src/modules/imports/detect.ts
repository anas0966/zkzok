/**
 * Recognising an import file (P2-10): whose export it is (Shopify, WooCommerce, Salla, or
 * a file of the merchant's own), and which field each column most likely fills. Matching is
 * by header name, ignoring case, spacing and punctuation; each platform adds the names its
 * exporter uses, so the same header can mean different fields (Shopify's `Type` is the
 * product type, WooCommerce's is simple or variable, which is not imported).
 * @module imports
 */
import type { ImportField, ImportSource } from './rules.ts';

/** Header names (normalized) for each field, shared by every source. */
const COMMON_NAMES: Readonly<Partial<Record<ImportField, readonly string[]>>> = {
  product_key: ['handle', 'product id', 'product key'],
  parent_key: ['parent', 'parent id', 'post parent'],
  title: [
    'title',
    'name',
    'product name',
    'post title',
    'اسم المنتج',
    'أسم المنتج',
    'الاسم',
    'العنوان',
  ],
  description: ['description', 'body html', 'body', 'post content', 'الوصف', 'وصف المنتج'],
  vendor: ['vendor', 'brand', 'الماركة', 'العلامة التجارية'],
  product_type: ['product type', 'نوع المنتج'],
  tags: ['tags', 'product tag', 'الوسوم'],
  status: ['status', 'published', 'الحالة'],
  option1_name: ['option1 name', 'attribute 1 name'],
  option1_value: ['option1 value', 'attribute 1 values', 'attribute 1 value s'],
  option2_name: ['option2 name', 'attribute 2 name'],
  option2_value: ['option2 value', 'attribute 2 values', 'attribute 2 value s'],
  option3_name: ['option3 name', 'attribute 3 name'],
  option3_value: ['option3 value', 'attribute 3 values', 'attribute 3 value s'],
  sku: ['sku', 'variant sku', 'رمز المنتج sku', 'رمز المنتج', 'رمز التخزين'],
  barcode: ['barcode', 'variant barcode', 'gtin', 'ean', 'upc', 'gtin upc ean or isbn', 'الباركود'],
  price: ['price', 'variant price', 'regular price', 'السعر', 'سعر المنتج'],
  sale_price: ['sale price', 'سعر التخفيض', 'السعر المخفض'],
  compare_at_price: ['compare at price', 'variant compare at price', 'السعر قبل الخصم'],
  cost: ['cost', 'cost per item', 'variant cost', 'التكلفة', 'سعر التكلفة'],
  weight_grams: ['variant grams', 'grams'],
  weight_kg: ['weight kg', 'weight', 'الوزن'],
  quantity: [
    'quantity',
    'qty',
    'stock',
    'inventory',
    'variant inventory qty',
    'stock quantity',
    'الكمية',
    'المخزون',
  ],
  image_urls: [
    'image src',
    'images',
    'image',
    'image url',
    'variant image',
    'الصور',
    'صورة المنتج',
  ],
};

/** Names that mean a field only in one platform's export. */
const SOURCE_NAMES: Readonly<
  Record<ImportSource, Partial<Record<ImportField, readonly string[]>>>
> = {
  shopify: { product_type: ['type'] },
  woocommerce: { product_key: ['id'] },
  salla: {},
  generic: {},
};

/** Headers that tell a platform's export apart (all must be there). */
const SOURCE_SIGNS: readonly (readonly [ImportSource, readonly string[]])[] = [
  ['shopify', ['handle', 'variant price']],
  ['woocommerce', ['regular price', 'parent']],
  ['woocommerce', ['post title', 'regular price']],
  ['salla', ['اسم المنتج', 'سعر المنتج']],
  ['salla', ['أسم المنتج', 'سعر المنتج']],
];

/**
 * Normalizes a header for matching: lower case, letters and digits only, single spaces.
 * WooCommerce attribute columns keep their name (`attribute:pa_size` → `attribute pa size`).
 *
 * @param header - The header as written.
 * @returns The normalized header.
 */
export function normalizeHeader(header: string): string {
  return header
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Tells whose export a file is from its headers.
 *
 * @param headers - The header row.
 * @returns The source, `generic` when no platform's headers are all there.
 */
export function detectImportSource(headers: readonly string[]): ImportSource {
  const names = new Set(headers.map(normalizeHeader));
  const match = SOURCE_SIGNS.find(([, signs]) => signs.every((sign) => names.has(sign)));
  return match?.[0] ?? 'generic';
}

/**
 * Turns an attribute column's header into an option name: `attribute:pa_size` → `Size`.
 *
 * @param header - The column's header.
 * @returns The option name, or `null` when the header is not an attribute column.
 */
export function readAttributeName(header: string): string | null {
  const name = /^attribute:(?:pa_)?(.+)$/iu.exec(header.trim())?.[1];
  if (!name) return null;
  const words = name.replace(/[-_]+/gu, ' ').trim();
  return words ? `${words.charAt(0).toLocaleUpperCase('en')}${words.slice(1)}` : null;
}

/**
 * Suggests a field for each column: the first matching name wins, each field is suggested
 * once, and WooCommerce attribute columns (`attribute:pa_*`) fill the next free option value.
 *
 * @param headers - The header row.
 * @param source - Whose export it is.
 * @returns One field (or `null`, not imported) per column.
 * @see detectImportSource - the source.
 */
export function suggestImportMapping(
  headers: readonly string[],
  source: ImportSource,
): (ImportField | null)[] {
  const used = new Set<ImportField>();
  const names = { ...COMMON_NAMES };
  for (const [field, extra] of Object.entries(SOURCE_NAMES[source]) as [ImportField, string[]][]) {
    names[field] = [...extra, ...(names[field] ?? [])];
  }
  // WooCommerce's `Type` (simple/variable) is not a product type.
  const ignored = source === 'woocommerce' ? new Set(['type']) : new Set<string>();
  return headers.map((header) => {
    const name = normalizeHeader(header);
    if (ignored.has(name)) return null;
    if (readAttributeName(header)) {
      const free = (['option1_value', 'option2_value', 'option3_value'] as const).find(
        (field) => !used.has(field),
      );
      if (free) used.add(free);
      return free ?? null;
    }
    const field = (Object.entries(names) as [ImportField, readonly string[]][]).find(
      ([candidate, aliases]) => !used.has(candidate) && aliases.includes(name),
    )?.[0];
    if (!field) return null;
    used.add(field);
    return field;
  });
}
