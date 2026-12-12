/**
 * GraphQL operations of the product screens (15, 18, 217, 218), typed from the API's schema
 * (ADR-0015), and the direct upload of an image to storage with its progress (P2-03).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

/** Store facts the product screens need: currency, markets, languages and permissions. */
const STORE_CONTEXT = parseGraphql(`
  query ProductStore($id: ID!) {
    store(id: $id) {
      id accountId country name address defaultCurrency defaultLanguage languages primaryMarket
      otherMarkets
      permissions { area level export }
    }
  }
`);

/** The store as the product screens read it. */
export type ProductStore = NonNullable<ResultOf<typeof STORE_CONTEXT>['store']>;

const PRODUCT_LIST = parseGraphql(`
  query ProductList($storeId: ID!, $query: ProductListQuery) {
    products(storeId: $storeId, query: $query) {
      total page pageSize currency variantTotal
      counts { all active draft archived }
      items {
        id title status publishAt productType vendor variantCount minPriceMinor maxPriceMinor sku
        cover { id alt url(width: 128) }
      }
    }
  }
`);

/** A page of the products list. */
export type ProductListPage = ResultOf<typeof PRODUCT_LIST>['products'];

/** A row of the products list. */
export type ProductListRow = ProductListPage['items'][number];

/** What the list asks for: tab, search, filters, page. */
export type ProductListQuery = NonNullable<VariablesOf<typeof PRODUCT_LIST>['query']>;

const CATALOG_FACETS = parseGraphql(`
  query CatalogFacets($storeId: ID!) { catalogFacets(storeId: $storeId) { productTypes vendors tags } }
`);

/** Types, vendors and tags the store uses. */
export type CatalogFacets = ResultOf<typeof CATALOG_FACETS>['catalogFacets'];

/** What the editor reads of an image. */
export const IMAGE_FIELDS = parseGraphql(`
  fragment ImageFields on MediaImage {
    id alt fileName width height ready preview: url(width: 512) thumbnail: url(width: 128)
  }
`);

/** An image as the editor shows it. */
export type ProductImage = ResultOf<typeof IMAGE_FIELDS>;

/** A product's texts in one language (screen 18b). */
const TRANSLATION_FIELDS = parseGraphql(`
  fragment TranslationFields on ProductTranslation {
    locale title descriptionHtml seoTitle seoDescription
    options { optionId name values { value translation } }
    mediaAlt { mediaId alt }
  }
`);

/** A product's translation as the editor reads it. */
export type ProductTranslationRecord = ResultOf<typeof TRANSLATION_FIELDS>;

/** A variant's fixed price in a market (screen 18c). */
const MARKET_PRICE_FIELDS = parseGraphql(`
  fragment MarketPriceFields on VariantMarketPrice {
    variantId market currency priceMinor compareAtPriceMinor
  }
`);

/** A fixed market price as the editor reads it. */
export type MarketPriceRecord = ResultOf<typeof MARKET_PRICE_FIELDS>;

/** What the editor reads of a product. */
const PRODUCT_FIELDS = parseGraphql(
  `
  fragment ProductFields on Product {
    id title descriptionHtml handle status publishAt productType vendor tags seoTitle seoDescription
    createdAt updatedAt
    options { id name values }
    variants {
      id optionValues sku barcode priceMinor compareAtPriceMinor costMinor taxable trackQuantity
        lowStockThreshold
      continueSellingWhenOutOfStock requiresShipping weightGrams lengthMm widthMm heightMm hsCode
      originCountry
    }
    media { ...ImageFields }
    translations { ...TranslationFields }
    marketPrices { ...MarketPriceFields }
  }
`,
  [IMAGE_FIELDS, TRANSLATION_FIELDS, MARKET_PRICE_FIELDS],
);

/** A product as the editor reads it. */
export type ProductRecord = ResultOf<typeof PRODUCT_FIELDS>;

const PRODUCT = parseGraphql(
  `query Product($storeId: ID!, $id: ID!) { product(storeId: $storeId, id: $id) { ...ProductFields } }`,
  [PRODUCT_FIELDS],
);

const CREATE_PRODUCT = parseGraphql(
  `mutation CreateProduct($storeId: ID!, $input: ProductInput!) {
    createProduct(storeId: $storeId, input: $input) { ...ProductFields }
  }`,
  [PRODUCT_FIELDS],
);

/** What the editor saves. */
export type ProductInput = VariablesOf<typeof CREATE_PRODUCT>['input'];

const UPDATE_PRODUCT = parseGraphql(
  `mutation UpdateProduct($storeId: ID!, $id: ID!, $input: ProductInput!) {
    updateProduct(storeId: $storeId, id: $id, input: $input) { ...ProductFields }
  }`,
  [PRODUCT_FIELDS],
);

const SET_PRODUCTS_STATUS = parseGraphql(`
  mutation SetProductsStatus($storeId: ID!, $ids: [ID!]!, $status: ProductStatus!) {
    setProductsStatus(storeId: $storeId, ids: $ids, status: $status)
  }
`);

/** A product's status. */
export type ProductStatus = VariablesOf<typeof SET_PRODUCTS_STATUS>['status'];

const DELETE_PRODUCTS = parseGraphql(`
  mutation DeleteProducts($storeId: ID!, $ids: [ID!]!) { deleteProducts(storeId: $storeId, ids: $ids) }
`);

const SET_PRODUCT_MEDIA = parseGraphql(
  `mutation SetProductMedia($storeId: ID!, $productId: ID!, $media: [ProductMediaInput!]!) {
    setProductMedia(storeId: $storeId, productId: $productId, media: $media) { ...ImageFields }
  }`,
  [IMAGE_FIELDS],
);

const SAVE_TRANSLATION = parseGraphql(
  `mutation SaveProductTranslation($storeId: ID!, $productId: ID!, $input: ProductTranslationInput!) {
    saveProductTranslation(storeId: $storeId, productId: $productId, input: $input) { ...TranslationFields }
  }`,
  [TRANSLATION_FIELDS],
);

/** A translation as the editor saves it. */
export type ProductTranslationInput = VariablesOf<typeof SAVE_TRANSLATION>['input'];

const DELETE_TRANSLATION = parseGraphql(`
  mutation DeleteProductTranslation($storeId: ID!, $productId: ID!, $locale: StorefrontLanguage!) {
    deleteProductTranslation(storeId: $storeId, productId: $productId, locale: $locale)
  }
`);

const SAVE_MARKET_PRICES = parseGraphql(
  `mutation SaveVariantMarketPrices($storeId: ID!, $productId: ID!, $prices: [VariantMarketPriceInput!]!) {
    saveVariantMarketPrices(storeId: $storeId, productId: $productId, prices: $prices) { ...MarketPriceFields }
  }`,
  [MARKET_PRICE_FIELDS],
);

/** A fixed market price as the editor saves it. */
export type MarketPriceInput = VariablesOf<typeof SAVE_MARKET_PRICES>['prices'][number];

const REQUEST_UPLOAD = parseGraphql(`
  mutation RequestMediaUpload($storeId: ID!, $input: MediaUploadInput!) {
    requestMediaUpload(storeId: $storeId, input: $input) { media { id } url fields { name value } }
  }
`);

const CONFIRM_UPLOAD = parseGraphql(
  `mutation ConfirmMediaUpload($storeId: ID!, $id: ID!) {
    confirmMediaUpload(storeId: $storeId, mediaId: $id) { ...ImageFields }
  }`,
  [IMAGE_FIELDS],
);

/**
 * Reads the store facts the product screens need.
 *
 * @param storeId - The store.
 * @returns The store, or `null` when it is not the person's.
 */
export async function fetchProductStore(storeId: string): Promise<ProductStore | null> {
  return (await requestGraphql(STORE_CONTEXT, { id: storeId })).store;
}

/**
 * Reads a page of the products list.
 *
 * @param storeId - The store.
 * @param query - Tab, search, filters and page.
 * @returns The page with its counts.
 */
export async function fetchProductList(
  storeId: string,
  query: ProductListQuery,
): Promise<ProductListPage> {
  return (await requestGraphql(PRODUCT_LIST, { storeId, query })).products;
}

/**
 * Reads the types, vendors and tags the store uses.
 *
 * @param storeId - The store.
 * @returns The values in use.
 */
export async function fetchCatalogFacets(storeId: string): Promise<CatalogFacets> {
  return (await requestGraphql(CATALOG_FACETS, { storeId })).catalogFacets;
}

/**
 * Reads one product for the editor.
 *
 * @param storeId - The store.
 * @param id - The product.
 * @returns The product.
 */
export async function fetchProductRecord(storeId: string, id: string): Promise<ProductRecord> {
  return (await requestGraphql(PRODUCT, { storeId, id })).product;
}

/**
 * Saves a product: creates it without an id, else saves it.
 *
 * @param storeId - The store.
 * @param id - The product, or `null` for a new one.
 * @param input - Fields, options and variants.
 * @returns The saved product.
 */
export async function saveProduct(
  storeId: string,
  id: string | null,
  input: ProductInput,
): Promise<ProductRecord> {
  return id
    ? (await requestGraphql(UPDATE_PRODUCT, { storeId, id, input })).updateProduct
    : (await requestGraphql(CREATE_PRODUCT, { storeId, input })).createProduct;
}

/**
 * Moves products to a status.
 *
 * @param storeId - The store.
 * @param ids - The products.
 * @param status - The new status.
 * @returns How many changed.
 */
export async function updateProductsStatus(
  storeId: string,
  ids: readonly string[],
  status: ProductStatus,
): Promise<number> {
  return (await requestGraphql(SET_PRODUCTS_STATUS, { storeId, ids: [...ids], status }))
    .setProductsStatus;
}

/**
 * Deletes products.
 *
 * @param storeId - The store.
 * @param ids - The products.
 * @returns How many were deleted.
 */
export async function deleteStoreProducts(
  storeId: string,
  ids: readonly string[],
): Promise<number> {
  return (await requestGraphql(DELETE_PRODUCTS, { storeId, ids: [...ids] })).deleteProducts;
}

/**
 * Saves a product's images in order with their alternative text.
 *
 * @param storeId - The store.
 * @param productId - The product.
 * @param media - Image ids and alternative text, in order.
 * @returns The images as saved.
 */
export async function saveProductImages(
  storeId: string,
  productId: string,
  media: readonly { readonly mediaId: string; readonly alt: string }[],
): Promise<readonly ProductImage[]> {
  return (await requestGraphql(SET_PRODUCT_MEDIA, { storeId, productId, media: [...media] }))
    .setProductMedia;
}

/**
 * Saves a product's texts in one of the store's other languages (replacing them).
 *
 * @param storeId - The store.
 * @param productId - The product.
 * @param input - The language and its texts.
 * @returns The saved translation.
 * @see clearProductTranslation - removing it.
 */
export async function submitProductTranslation(
  storeId: string,
  productId: string,
  input: ProductTranslationInput,
): Promise<ProductTranslationRecord> {
  return (await requestGraphql(SAVE_TRANSLATION, { storeId, productId, input }))
    .saveProductTranslation;
}

/**
 * Removes a product's translation in one language.
 *
 * @param storeId - The store.
 * @param productId - The product.
 * @param locale - The language.
 * @returns True when there was one.
 */
export async function clearProductTranslation(
  storeId: string,
  productId: string,
  locale: ProductTranslationInput['locale'],
): Promise<boolean> {
  return (await requestGraphql(DELETE_TRANSLATION, { storeId, productId, locale }))
    .deleteProductTranslation;
}

/**
 * Replaces every fixed market price of a product.
 *
 * @param storeId - The store.
 * @param productId - The product.
 * @param prices - All the fixed prices it should have.
 * @returns The saved prices.
 */
export async function saveProductMarketPrices(
  storeId: string,
  productId: string,
  prices: readonly MarketPriceInput[],
): Promise<readonly MarketPriceRecord[]> {
  return (await requestGraphql(SAVE_MARKET_PRICES, { storeId, productId, prices: [...prices] }))
    .saveVariantMarketPrices;
}

/**
 * Sends a file to storage with a signed form, reporting progress (fetch cannot report
 * upload progress, so this uses XMLHttpRequest).
 *
 * @param form - The signed URL and fields.
 * @param file - The file.
 * @param onProgress - Called with the share sent, 0 to 1.
 * @returns Resolves once stored.
 * @throws Error `UPLOAD_REFUSED` when storage refuses it (e.g. larger than declared), or `NETWORK`.
 */
export function sendFileToStorage(
  form: { readonly url: string; readonly fields: readonly { name: string; value: string }[] },
  file: File,
  onProgress: (share: number) => void,
): Promise<void> {
  const body = new FormData();
  for (const { name, value } of form.fields) body.append(name, value);
  body.append('file', file);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', form.url);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error('UPLOAD_REFUSED'));
    });
    request.addEventListener('error', () => {
      reject(new Error('NETWORK'));
    });
    request.send(body);
  });
}

/**
 * Uploads an image: asks the API for a signed form, sends the file straight to storage, then
 * has the API check it (its real type and size).
 *
 * @param storeId - The store.
 * @param file - The chosen file.
 * @param onProgress - Called with the share sent, 0 to 1.
 * @returns The checked image.
 * @throws GraphqlRequestError (`VALIDATION` on `contentType`, `byteSize` or `file`), or Error
 *   `UPLOAD_REFUSED` / `NETWORK` from storage.
 */
export async function uploadProductImage(
  storeId: string,
  file: File,
  onProgress: (share: number) => void,
): Promise<ProductImage> {
  const { requestMediaUpload: upload } = await requestGraphql(REQUEST_UPLOAD, {
    storeId,
    input: { fileName: file.name, contentType: file.type, byteSize: file.size },
  });
  await sendFileToStorage(upload, file, onProgress);
  return (await requestGraphql(CONFIRM_UPLOAD, { storeId, id: upload.media.id }))
    .confirmMediaUpload;
}
