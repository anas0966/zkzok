// Reading, recognising and planning import files (docs/tasks/P2-10-product-import.md):
// CSV and Excel into a table, Shopify / WooCommerce / Salla exports recognised and their
// columns matched, rows grouped into products with options and variants, and every
// problem reported by its spreadsheet row.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  ImportError,
  detectImportSource,
  planProductImport,
  readImportAmount,
  readImportFileType,
  readImportTable,
  readZipUnzippedSize,
  suggestImportMapping,
  type ImportTable,
} from '../src/modules/imports/index.ts';

// Encodes CSV text as a file's bytes.
function encodeCsv(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

// Reads a CSV text and plans it with the suggested mapping.
async function planCsv(text: string, asDraft = false) {
  const table = await readImportTable(encodeCsv(text), 'csv');
  const source = detectImportSource(table.headers);
  const mapping = suggestImportMapping(table.headers, source);
  return {
    table,
    source,
    mapping,
    plan: planProductImport(table, mapping, { currency: 'USD', asDraft }),
  };
}

// The error a call throws.
async function catchImportError(work: Promise<unknown>): Promise<ImportError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ImportError) return error;
    throw error;
  }
  throw new Error('expected an ImportError');
}

const SHOPIFY = [
  'Handle,Title,Body (HTML),Vendor,Type,Tags,Status,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Compare At Price,Variant Inventory Qty,Variant Grams,Image Src',
  'linen-shirt,Linen Shirt,<p>Soft</p>,Olive & Co,Shirt,"linen, summer",active,Size,M,LS-M,49.00,65.00,12,350,https://cdn.example.com/a.jpg',
  'linen-shirt,,,,,,,,L,LS-L,49.00,,3,350,https://cdn.example.com/b.jpg',
  'linen-shirt,,,,,,,,,,,,,,https://cdn.example.com/c.jpg',
  'gift-card,Gift Card,,,,,draft,Title,Default Title,GC-1,25,,,,',
].join('\n');

const WOO = [
  'ID,Type,SKU,Name,Published,Description,Regular price,Sale price,Stock,Images,Parent,Attribute 1 name,Attribute 1 value(s)',
  '10,variable,DR,Linen Dress,1,Light,,,,https://cdn.example.com/d.jpg,,Size,"S, M"',
  '11,variation,DR-S,,1,,65.00,55.00,4,,id:10,Size,S',
  '12,variation,DR-M,,1,,65.00,,0,,id:10,Size,M',
  '13,simple,BAG,Tote Bag,0,,"1,299.00",,7,,,,',
].join('\n');

describe('reading files', () => {
  it('reads CSV with a BOM and semicolons, and refuses what breaks the limits', async () => {
    const table = await readImportTable(encodeCsv('﻿Title;Price\nShirt;9,5\n;\n'), 'csv');
    expect(table).toEqual({ headers: ['Title', 'Price'], rows: [['Shirt', '9,5']] });
    expect((await catchImportError(readImportTable(encodeCsv('Title\n'), 'csv'))).field).toBe(
      'empty',
    );
    const many = `Title\n${'x\n'.repeat(5_001)}`;
    expect((await catchImportError(readImportTable(encodeCsv(many), 'csv'))).field).toBe(
      'too_many_rows',
    );
    // Excel on Arabic Windows saves CSV as Windows-1256 (P2-12): "Title\nمنتج".
    const cp1256 = new Uint8Array([...encodeCsv('Title\n'), 0xe3, 0xe4, 0xca, 0xcc, 0x0a]);
    expect(await readImportTable(cp1256, 'csv')).toEqual({ headers: ['Title'], rows: [['منتج']] });
    expect(await readImportTable(encodeCsv('Title\nمنتج\n'), 'csv')).toEqual({
      headers: ['Title'],
      rows: [['منتج']],
    });
    expect(readImportFileType('Export.XLSX')).toBe('xlsx');
    expect(readImportFileType('export.xls')).toBeNull();
  });

  it('reads the first Excel sheet as text, never evaluating formulas, and refuses zip bombs', async () => {
    const bytes = new Uint8Array(
      await readFile(new URL('./fixtures/imports/products.xlsx', import.meta.url)),
    );
    const table = await readImportTable(bytes, 'xlsx');
    expect(table.headers.slice(0, 6)).toEqual([
      'Handle',
      'Title',
      'Option1 Name',
      'Option1 Value',
      'Variant SKU',
      'Variant Price',
    ]);
    expect(table.rows[0]?.slice(4, 9)).toEqual(['LS-M', '49', '12', '2026-12-01', '']);
    expect(table.rows[1]?.[5]).toBe('55.50');

    const bomb = new Uint8Array(
      await readFile(new URL('./fixtures/imports/bomb.xlsx', import.meta.url)),
    );
    expect(readZipUnzippedSize(bomb)).toBe(101 * 1024 * 1024);
    expect((await catchImportError(readImportTable(bomb, 'xlsx'))).field).toBe('too_large');
    expect((await catchImportError(readImportTable(encodeCsv('not a zip'), 'xlsx'))).field).toBe(
      'unreadable',
    );
  });
});

describe('recognising exports', () => {
  it('tells Shopify, WooCommerce and Salla apart, and matches their columns', () => {
    const shopify = SHOPIFY.split('\n')[0]?.split(',') ?? [];
    expect(detectImportSource(shopify)).toBe('shopify');
    expect(suggestImportMapping(shopify, 'shopify')).toEqual([
      'product_key',
      'title',
      'description',
      'vendor',
      'product_type',
      'tags',
      'status',
      'option1_name',
      'option1_value',
      'sku',
      'price',
      'compare_at_price',
      'quantity',
      'weight_grams',
      'image_urls',
    ]);
    const woo = WOO.split('\n')[0]?.split(',') ?? [];
    expect(detectImportSource(woo)).toBe('woocommerce');
    // WooCommerce's Type (simple / variable) is not imported.
    expect(suggestImportMapping(woo, 'woocommerce')[1]).toBeNull();
    expect(detectImportSource(['اسم المنتج', 'سعر المنتج', 'الكمية'])).toBe('salla');
    expect(suggestImportMapping(['اسم المنتج', 'سعر المنتج', 'الكمية'], 'salla')).toEqual([
      'title',
      'price',
      'quantity',
    ]);
    // A WordPress export: attribute columns fill the option values in turn.
    const wordpress = [
      'post_title',
      'regular_price',
      'sale_price',
      'attribute:pa_size',
      'images',
      '_wc_gla_brand',
    ];
    expect(detectImportSource(wordpress)).toBe('woocommerce');
    expect(suggestImportMapping(wordpress, 'woocommerce')).toEqual([
      'title',
      'price',
      'sale_price',
      'option1_value',
      'image_urls',
      null,
    ]);
    expect(detectImportSource(['Product', 'Cost'])).toBe('generic');
  });
});

describe('planning products', () => {
  it('groups Shopify rows by handle, with options, variants, images and stock', async () => {
    const { plan } = await planCsv(SHOPIFY);
    expect(plan.issues).toEqual([]);
    const [shirt, card] = plan.products;
    expect(shirt).toMatchObject({
      row: 2,
      title: 'Linen Shirt',
      descriptionHtml: '<p>Soft</p>',
      vendor: 'Olive & Co',
      productType: 'Shirt',
      tags: ['linen', 'summer'],
      status: 'active',
      options: [{ name: 'Size', values: ['M', 'L'] }],
      images: [
        { url: 'https://cdn.example.com/a.jpg', row: 2 },
        { url: 'https://cdn.example.com/b.jpg', row: 3 },
        { url: 'https://cdn.example.com/c.jpg', row: 4 },
      ],
    });
    expect(shirt?.variants).toEqual([
      {
        row: 2,
        optionValues: ['M'],
        sku: 'LS-M',
        barcode: null,
        priceMinor: 4_900,
        compareAtPriceMinor: 6_500,
        costMinor: null,
        weightGrams: 350,
        quantity: 12,
      },
      expect.objectContaining({
        row: 3,
        optionValues: ['L'],
        compareAtPriceMinor: null,
        quantity: 3,
      }),
    ]);
    // Shopify's single "Title / Default Title" option is no option at all.
    expect(card).toMatchObject({ title: 'Gift Card', status: 'draft', options: [] });
    expect(card?.variants[0]?.optionValues).toEqual([]);
  });

  it('puts WooCommerce variations under their parent, with sale prices and drafts', async () => {
    const { plan } = await planCsv(WOO, true);
    const [dress, bag] = plan.products;
    expect(dress).toMatchObject({
      title: 'Linen Dress',
      descriptionHtml: 'Light',
      status: 'draft',
      options: [{ name: 'Size', values: ['S', 'M'] }],
      images: [{ url: 'https://cdn.example.com/d.jpg', row: 2 }],
    });
    expect(
      dress?.variants.map((v) => [v.sku, v.priceMinor, v.compareAtPriceMinor, v.quantity]),
    ).toEqual([
      ['DR-S', 5_500, 6_500, 4],
      ['DR-M', 6_500, null, 0],
    ]);
    expect(bag?.variants[0]).toMatchObject({ sku: 'BAG', priceMinor: 129_900, quantity: 7 });
  });

  it('reports each problem by row, and leaves out what cannot be imported', async () => {
    const { plan } = await planCsv(
      [
        'Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Inventory Qty',
        'a,Shirt,Size,M,S-1,10,2',
        'a,,Size,M,S-2,10,1', // the same option values twice
        'b,Hat,,,S-1,8,1', // a SKU already in the file
        'c,Cap,,,C-1,abc,1', // an unreadable price
        'd,,,,D-1,5,1', // no title
        'e,Scarf,,,E-1,6,many', // an unreadable quantity: imported without it
        'f,Belt,,,,,', // no price at all
      ].join('\n'),
    );
    expect(plan.issues.map((issue) => [issue.row, issue.code, issue.skipped])).toEqual([
      [3, 'duplicate_variant', true],
      [4, 'duplicate_sku', true],
      [5, 'invalid_price', true],
      [6, 'missing_title', true],
      [7, 'invalid_number', false],
      [8, 'missing_price', true],
    ]);
    expect(plan.products.map((product) => product.title)).toEqual(['Shirt', 'Scarf']);
    expect(plan.products[1]?.variants[0]?.quantity).toBeNull();
  });

  it('reads amounts as exports write them', () => {
    const read = (text: string) => readImportAmount(text, 'USD');
    expect([read('1,299.00'), read('65,5'), read('$ 65.000'), read(''), read('12.345')]).toEqual([
      129_900,
      6_550,
      6_500,
      null,
      undefined,
    ]);
    expect(readImportAmount('12.345', 'JOD')).toBe(12_345);
  });

  it('plans the same products from a table with any mapping, ignoring unmapped columns', () => {
    const table: ImportTable = { headers: ['Name', 'Cost'], rows: [['Pen', '2']] };
    const plan = planProductImport(table, ['title', 'price'], { currency: 'USD', asDraft: false });
    expect(plan.products).toEqual([
      expect.objectContaining({
        title: 'Pen',
        status: 'active',
        variants: [expect.objectContaining({ priceMinor: 200 })],
      }),
    ]);
  });
});
