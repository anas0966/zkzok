# P2-08 · شاشة المخزون وعمود المخزون في المنتجات والمتغيرات

- **التاريخ:** 2026-12-11
- **المرحلة:** 2
- **الشاشات (Figma):** 16 · Inventory (`91:2894`، العربية `309:8015`)، 15 · Products (`91:2457`، عمود Inventory)، 18 · Add / edit product (`92:2298`، جدول المتغيرات وبطاقة Inventory & shipping)، و65 (شرط "المخزون" في المجموعات التلقائية، المؤجل من P2-06)، و11 ("By SKU" و"low stock" المؤجلان من P2-07).

## قرارات صاحب المشروع (2026-12-11)

| السؤال                                                         | القرار                                                                                                                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| أزرار Scan و Purchase order و Export وعمود "AI forecast" في 16 | **تُؤجَّل**: Scan وأوامر الشراء مع وحدة المشتريات، وExport مع الاستيراد/التصدير (P2-10)، والتوقع مع الذكاء (المرحلة 7). يُبنى History وTransfers والتعديل والفلاتر. |
| حدّ المخزون المنخفض                                             | **لكل متغيّر** (`low_stock_threshold`، الافتراضي 5)، يُعدَّل في محرر المنتج.                                                                                        |
| الكميات في جدول المتغيرات (18)                                 | **عرض فقط**. التعديل من شاشة المخزون بسبب، ويُسجَّل كحركة.                                                                                                         |

## المطلوب وشروط القبول

- [ ] عمود `low_stock_threshold` على المتغيّر (0 حتى حد الكمية، الافتراضي 5) في `ProductVariantInput` و`ProductVariant`.
- [ ] شاشة 16 على `/inventory` في المتجر:
  - بطاقات مواقع المتجر (الاسم، مشترك/خاص، وحدات هذا المتجر، "مشترك مع N متاجر"). بطاقة واحدة مختارة، والجدول لموقعها.
  - بحث بـ SKU أو اسم المنتج، وفلتر حالة المخزون (متوفر / منخفض / نافد)، وفلتر مجموعة، وزر "Low stock only" (منخفض أو نافد).
  - الأعمدة: المنتج · المتغيّر، SKU، Committed (المحجوز)، Incoming، Available (قابل للتعديل).
  - التعديل: نافذة صغيرة "Adjust available": من → إلى، والفرق، والسبب، وملاحظة اختيارية. يحفظ عبر `adjustInventory` الموجودة بالفرق.
  - History: سجل حركات الموقع المختار (`inventoryMovements`).
  - Transfers: رابط إلى `/warehouses/transfers` لمن يملك `warehouses: view`.
  - صفحات من 50 صفًا.
- [ ] عمود المخزون في قائمة المنتجات (15): "N in stock · M locations"، أو "N in stock · low" بالأحمر، أو "Not tracked"، أو "0 in stock".
- [ ] جدول المتغيرات في المحرر (18): عمود "متاح" لكل موقع للقراءة فقط، وعمود "تنبيه عند" لكل متغيّر. وفي بطاقة Inventory & shipping حقل "تنبيه المخزون المنخفض عند" للمنتج بلا خيارات.
- [ ] شرط "المخزون" (`inventory_stock`: أكبر من / أقل من / يساوي) في المجموعات التلقائية (65). يُحسب كمجموع المتاح لكل متغيرات المنتج في مواقع المتجر.
- [ ] شاشة 11: بحث "By SKU" (يفتح المستودعات التي فيها هذا الـ SKU)، و"low stock" في بطاقة المستودع.
- [ ] كل نص من ملفات الترجمة (en/ar). لا قراءة لجداول وحدة أخرى.

## الموجود ويُعاد استخدامه

| الدالة / الملف                                                                 | الوحدة                | كيف يُستخدم                                    |
| ------------------------------------------------------------------------------ | --------------------- | --------------------------------------------- |
| `applyInventoryAdjustment` / `adjustInventory`                                 | inventory             | حفظ التعديل بالفرق والسبب                     |
| `listInventoryMovements` / `inventoryMovements`                                | inventory             | نافذة History                                 |
| `listStockLocationIds`                                                         | inventory             | مواقع المتجر الصالحة                          |
| `requireStoreInventoryAccess`                                                  | inventory             | صلاحية `products: view/edit` في المتجر        |
| `calculateAvailable`                                                           | inventory/rules       | المتاح = الموجود − المحجوز                    |
| `listVariantSummaries`، `SUMMARY_COLUMNS`                                      | catalog/variants      | يتوسّع بـ `trackQuantity` و`lowStockThreshold` |
| `buildConditionFilter`، `COLLECTION_CONDITION_FIELDS`                          | catalog               | يتوسّع بحقل `inventory_stock`                  |
| `buildCollectionFilter`، `collectionProducts`                                  | catalog               | فلتر "مجموعة" في 16                           |
| `useCatalogStoreAccess`، `LoadErrorAlert`، `FilterSelect`، `useDebouncedValue` | admin                 | الصفحة الجديدة                                |
| `InventoryMessages`، `buildInventoryQueryKey`، `LocationKindBadge`             | admin/inventory-parts | الصفحة الجديدة                                |
| `ConfirmDialog`، `Dialog`، `Popover`                                           | admin/ui              | نافذة التعديل والسجل                          |

## الجديد

| الدالة / الملف                                                            | الوحدة              | الوصف                                                                          | تستدعي                                      | يستدعيها                             |
| ------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------ |
| `productVariants.lowStockThreshold` + migration 0025                      | catalog             | حد المخزون المنخفض لكل متغيّر                                                   | —                                           | المحرر، inventory                    |
| `listStoreVariants(tx, filter)`                                           | catalog/variants    | متغيرات المتجر بفلتر (منتجات، بحث، مجموعة، المتتبَّعة فقط)                       | `buildCollectionMembershipFilter`           | `listStoreStock`، `listProductStock` |
| `buildCollectionMembershipFilter(tx, collectionId)`                       | catalog/collections | شرط SQL على `products` لمن في المجموعة (يدوية أو تلقائية)                      | `buildCollectionFilter`                     | `listStoreVariants`                  |
| `registerProductStockSource(source)`                                      | catalog/collections | تسجيل مصدر مجموع المخزون للمنتج (عكس الاعتماد: الكتالوج لا يقرأ جداول المخزون) | —                                           | `connectInventoryToCatalog`          |
| `STOCK_STATUSES`، `calculateStockStatus`                                  | inventory/rules     | `untracked` / `out` / `low` / `in`                                             | —                                           | الخدمات والواجهة                     |
| `buildVariantStockSum(variantIds)`                                        | inventory/levels    | مجموع المتاح في SQL لمتغيرات معطاة                                             | —                                           | `registerProductStockSource`         |
| `connectInventoryToCatalog()`                                             | inventory           | يسجّل `buildVariantStockSum` في الكتالوج                                        | `registerProductStockSource`                | `graphql/schema.ts`، الاختبارات      |
| `listStoreStockLocations`                                                 | inventory/stock     | بطاقات 16: مواقع المتجر ووحداته فيها                                           | `listStockLocationIds`                      | GraphQL `storeStockLocations`        |
| `listStoreStock`                                                          | inventory/stock     | صفوف 16 لموقع: فلترة، حالة، صفحة                                               | `listStoreVariants`، `calculateStockStatus` | GraphQL `storeStock`                 |
| `listProductStock`                                                        | inventory/stock     | ملخص المخزون لكل منتج ولكل متغيّر وموقع (15، 18)                                | `listStoreVariants`                         | GraphQL `productStock`               |
| `findLocationsBySku` (أو توسيع `listLocations` بـ `sku`)                  | inventory/locations | "By SKU" في 11                                                                 | `findVariantsBySku`                         | GraphQL `locations(sku)`             |
| `inventory-page.tsx`: `InventoryPage`، `AdjustPopover`، `MovementsDialog` | admin               | شاشة 16                                                                        | `inventory-api.ts`                          | router                               |
| `stock-api.ts` / توسيع `inventory-api.ts`                                 | admin               | استعلامات 16 و15 و18                                                           | —                                           | الصفحات                              |
| `formatStockSummary`                                                      | admin               | نص عمود المخزون في 15                                                          | —                                           | `ProductsPage`                       |

## فحص التكرار

بحث في `docs/registry/registry.json` عن: `listStoreVariants`، `calculateStockStatus`، `listStoreStock`، `listStoreStockLocations`، `listProductStock`، `registerProductStockSource`، `buildVariantStockSum`، `buildCollectionMembershipFilter`، `StockStatus`، `lowStock`، و"low stock" و"stock status" في الأوصاف: **لا نتائج**. `listStoreStockLocations` تختلف عن `listStoreLocations` (إعدادات 44 بصلاحية `settings`): هذه بطاقات المخزون بصلاحية `products` ومعها الوحدات.

## المخاطر الأمنية وحالات الحافة

- **حدود الوحدات:** شرط `inventory_stock` يحتاج بيانات المخزون داخل استعلام الكتالوج. الحل: الكتالوج يبني استعلام معرّفات متغيرات المنتج، والمخزون يبني المجموع على جدوله فقط، عبر مصدر مسجَّل. إن لم يُسجَّل المصدر يُرفض الشرط برسالة واضحة.
- **العزل:** كل الاستعلامات داخل `runInTenantContext` للمتجر. صفوف المستودع المشترك محصورة بـ `store_id` لهذا المتجر، فلا تظهر كميات متجر آخر.
- **الصلاحيات:** القراءة بـ `products: view`، والتعديل بـ `products: edit` (كما في P2-07). رابط Transfers يظهر فقط مع `warehouses: view`.
- **التزامن:** التعديل يُرسل الفرق محسوبًا من القيمة المعروضة. إن تغيّرت الكمية بين العرض والحفظ يبقى الفرق صحيحًا كحركة، ويُعاد تحميل الصف بعد الحفظ.
- **الحدود:** حد التنبيه 0 حتى `INVENTORY_LIMITS.quantity`. البحث حتى 120 حرفًا مع تهريب `%` و`_`. الصفحة حتى 100.
- **الحجم:** فلترة الحالة تتطلب المتاح لكل متغيّر قبل التقسيم إلى صفحات. يُقرأ المتاح للموقع مرة واحدة (صف لكل متغيّر فيه مخزون)، ثم تُقسم الصفحة في الذاكرة. يكفي لآلاف المتغيرات، ويُراجَع عند الحاجة.

## الاختبارات

- core: `listStoreStock` (الحالة، البحث، المجموعة، الصفحة، عزل متجر آخر في مستودع مشترك)، و`listProductStock`، وشرط `inventory_stock` في المجموعات، وحد التنبيه في حفظ المنتج، ومسح العزل للحقول الجديدة.
- admin: `formatStockSummary`، وصفحة 16 (البطاقات، الفلاتر، التعديل، السجل، إخفاء التعديل بلا صلاحية)، وعمود 15، وأعمدة 18.
- e2e: تعديل كمية من 16 بالسبب، وظهورها في السجل وفي قائمة المنتجات.

## النتيجة (2026-12-12)

**ما بُني:**

- **16 · المخزون** (`/s/<store>/inventory`، وفي القائمة الجانبية وصفحة "المزيد"):
  - بطاقات مواقع المتجر بوحداته فيها، و"مشترك مع N متاجر"، ومشترك/خاص.
  - البحث بـ SKU أو المنتج، وفلتر الحالة، وفلتر المجموعة، و"المنخفض فقط"، وصفحات من 50.
  - المحجوز، والقادم، والمتاح، والحالة لكل متغيّر.
  - التعديل: من → إلى والفرق، والسبب، والملاحظة. يُحفظ بالفرق عبر `adjustInventory`.
  - السجل: آخر 100 حركة للموقع. ورابط "التحويلات" لمن يملك `warehouses: view`.
- **15 · قائمة المنتجات:** عمود "المخزون" بدل "المتغيرات": "412 متوفر · 3 مواقع"، أو "3 متوفر · منخفض" بالأحمر، أو "غير متتبَّع".
- **18 · المحرر:**
  - حد التنبيه لكل متغيّر في جدول المتغيرات، وللمنتج بلا خيارات في بطاقة المخزون.
  - المتاح لكل موقع للقراءة فقط.
- **11 · المستودعات المشتركة:** عمود "مخزون منخفض" لكل متجر، و"حسب المتجر / حسب SKU".
- **65 · المجموعات:** شرط "المخزون المتاح" (أكبر من / أقل من / يساوي).

**الخلفية:**

- **الجدول:** عمود `low_stock_threshold` على المتغيّر (migration 0025، الافتراضي 5).
- **الكتالوج:** `listStoreVariants` و`buildCollectionMembershipFilter`.
- **المخزون:** `listStoreStockLocations` و`listStoreStock` و`listProductStock` و`listLocationStock` و`calculateStockStatus`.
- **GraphQL:** أربعة حقول جديدة: `storeStockLocations` و`storeStock` و`productStock` و`locationStock`.
- **حدود الوحدات:** شرط المخزون يمرّ عبر `registerProductStockSource` / `connectInventoryToCatalog`. الكتالوج يبني معرّفات متغيرات المنتج، والمخزون يجمع من جدوله فقط.

**انحرافات صغيرة عن التصميم:**

- **التعديل:** نافذة صغيرة بدل popover، فلا مكوّن popover في مكتبة الواجهة.
- **عمود "AI forecast":** مكانه عمود "الحالة" (متوفر / منخفض / نافد) حتى المرحلة 7.
- **بطاقات 16:** الزر يُسمّى بنصه الظاهر، كما يطلب axe (`label-content-name-mismatch`).

**تنظيف التكرار:**

- **`readStoreInitials` (P2-07):** كانت تكرّر `readInitials` في مكتبة الواجهة. حُذفت، وصارت `readInitials` تقرأ الأحرف المركّبة كاملة (`Intl.Segmenter`).
- **`escapeLikePattern`:** دالة واحدة في `catalog/service.ts` بدل ثلاث نسخ.
- **`buildInventoryQueryKey`:** نُقلت إلى `stock-api.ts`، فلا تحمّل قائمة المنتجات كود شاشات المخزون.
- **`createInventoryAccount`:** صارت في `test/inventory-harness.ts`.
- **`createProductAsNewUser`:** صارت في `e2e/session.ts`.

**الاختبارات:**

- **core:** `test/inventory-stock.test.ts` (6): الحالات والفلاتر والصفحة، وعزل متجر آخر في مستودع مشترك، وملخص المنتجات، و11، وشرط المجموعات. مسح العزل يغطي الحقول الأربعة الجديدة، وGraphQL ذهابًا وإيابًا.
- **admin:** `test/stock.test.tsx` (6)، ودوال التعديل وحد التنبيه وشرط المخزون في النماذج.
- **e2e:** `e2e/stock.e2e.ts`: تعديل من 16، والسجل، وقائمة المنتجات، عبر المصفوفة مع axe.
