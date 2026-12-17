# P3-03 · قراءات المتجر العامة

- **التاريخ:** 2026-12-17
- **المرحلة:** 3
- **الشاشات (Figma):** لا شاشة. البيانات التي تعرضها 26–28 و71 في القالب (P3-04).
- **القرارات:** ADR-0014 (تحديث: سياق القراءة العامة)، وADR-0020.

## المطلوب وشروط القبول

- [ ] **سياق القراءة العامة في قاعدة البيانات (`runInPublicStoreContext`):**
  - معاملة **للقراءة فقط** (`READ ONLY`) تضبط `app.public_store_id` وحده.
  - `app.store_id` و`app.account_id` فارغان، فكل سياسة عادية لا تطابق شيئًا. **كل جدول خاص يرجع صفر صفوف تلقائيًا** (يفشل مغلقًا).
  - الجداول العامة وحدها عليها سياسة قراءة صريحة (`createPublicReadPolicies`) تسمح بالمنشور فقط.
- [ ] **ما يُقرأ علنًا، وشرطه:**

  | الجدول                                                       | يُقرأ إن                                                                         |
  | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
  | `stores`                                                     | غير مؤرشف، وأنهى الإعداد (`setup_step = 'done'`)                                |
  | `products`                                                   | نشط، وحان وقت نشره                                                              |
  | الخيارات، والمتغيرات، والترجمات، وأسعار الأسواق، وصور المنتج | منتجها مقروء                                                                    |
  | `collections`                                                | منشورة، وحان وقتها                                                              |
  | `collection_products`                                        | مجموعتها ومنتجها مقروءان                                                        |
  | `media_assets`                                               | جاهزة، ولمنتج أو مجموعة مقروءين                                                 |
  | `inventory_levels`                                           | للمتجر نفسه ولمتغير مقروء. للتوفر فقط: الواجهة تُخرج "متوفر/غير متوفر" لا الكمية |

- [ ] **وحدة `online-store`:** تجمع قراءات الوحدات الأخرى عبر خدماتها (لا جداولها)، وتُخرج بيانات جاهزة للقالب:
  - **المتجر:** الاسم، واللغات، والعملات، والأسواق، والافتراضي من كل منها.
  - **قائمة المنتجات:** صفحات، وبحث (`normalizeSearchText`)، وترتيب، وتقييد بمجموعة.
  - **المنتج بالـ handle:** نصوصه بلغة الطلب مع الرجوع للغة المتجر، وخياراته المترجمة، ومتغيراته (السعر في السوق، والتوفر)، وصوره بروابط imgproxy (AVIF وWebP بعدة عروض) ونصها البديل المترجم.
  - **المجموعات:** قائمتها، ومجموعة بالـ handle مع صفحة منتجاتها بترتيبها (اليدوي أو التلقائي)، وشروطها كما هي في اللوحة.
- [ ] **السعر حسب السوق:**
  - لكل متغير: سعره الثابت في السوق بعملة السوق، إن وُجد.
  - وإلا سعر المتجر بعملة المتجر (التحويل في المرحلة 4، كما في P2-05).
  - بطاقة المنتج بعملة السوق إن كان لكل متغيراته سعر ثابت فيه، وإلا بعملة المتجر، فلا تُخلط عملتان في "من … إلى".
- [ ] **التوفر:** متغير لا يتتبع الكمية، أو يُباع عند النفاد، أو له مخزون متاح (`calculateAvailable`) في المتجر.
- [ ] **واجهة داخلية في الـ API (`/storefront/v1`):**
  - GET فقط، برمز `Authorization: Bearer` من `STOREFRONT_API_TOKEN` (32 حرفًا على الأقل)، يُقارن بوقت ثابت.
  - بلا رمز في الإعداد لا تُسجَّل المسارات أصلًا.
  - JSON، و`Cache-Control: no-store` حتى P3-07.
  - متجر غير عام أو منتج غير منشور يعطي 404 بلا تمييز.
  - المسارات:
    - `GET /storefront/v1/stores/:storeId`
    - `GET /storefront/v1/stores/:storeId/products?locale&market&q&collection&sort&page&pageSize`
    - `GET /storefront/v1/stores/:storeId/products/:handle?locale&market`
    - `GET /storefront/v1/stores/:storeId/collections?locale`
    - `GET /storefront/v1/stores/:storeId/collections/:handle?locale&market&sort&page&pageSize`
- [ ] **الـ Worker يستعمل الواجهة:**
  - يقرأ المتجر بعد تحديده من النطاق.
  - متجر غير عام (مؤرشف أو لم ينهِ الإعداد) يعطي 404.
  - تعذّر الوصول للـ API يعطي 503 بصفحة "غير متاح مؤقتًا" و`Retry-After`.
  - صفحة "قريبًا" تحمل اسم المتجر.
  - **الإعداد:** `API_ORIGIN` و`STOREFRONT_API_TOKEN` من `.env` الجذر، بسكربت `scripts/dev.ts` يمررهما بـ `--var`. لا يُكشف للـ Worker غيرهما.
- [ ] **خارج المهمة:**
  - الصفحات وقوائم التنقل وإعدادات القالب: جداولها مع P3-04/P3-06، وتُقرأ بنفس السياق.
  - ترجمة المجموعات: لا جدول لها بعد، فتُعرض بلغة المتجر.

## التصميم

```
Worker ── GET /storefront/v1/... (Bearer) ──▶ API: storefront-routes.ts
                                               └─ online-store (core)
                                                   runInPublicStoreContext(storeId)  ← READ ONLY
                                                   ├─ stores.readPublicStore
                                                   ├─ catalog.listPublishedProducts / findPublishedProduct / …
                                                   ├─ inventory.readStoreStock
                                                   └─ media.urls (imgproxy)
```

- **إعادة الاستخدام عبر RLS:**
  - داخل السياق العام لا يرى أي استعلام إلا المنشور.
  - فتعمل منطقيات الكتالوج الحالية كما هي، والأعداد تشمل المنشور فقط:
    - شروط المجموعات التلقائية (`buildCollectionFilter`، وفيها المخزون).
    - ترتيب المجموعة (`buildCollectionOrder`).
    - تفاصيل المنتج (`requireProductDetails`).
- **ما لا يُخرج أبدًا:** التكلفة، وHS، والوزن، وبلد المنشأ، والمواقع، والكميات، ومن أنشأ.
  - المخرج يُبنى حقلًا حقلًا في `online-store`، لا بتمرير الصف.

## الموجود ويُعاد استخدامه

| الدالة / الملف                                                     | الوحدة    | كيف يُستخدم                                 |
| ------------------------------------------------------------------ | --------- | ------------------------------------------ |
| `requireProductDetails`                                            | catalog   | تفاصيل المنتج (بعد إيجاد id من الـ handle) |
| `buildCollectionFilter`, `buildCollectionOrder`, `readCoverImages` | catalog   | منتجات المجموعة وترتيبها وغلافها           |
| `matchSearchText`, `normalizeSearchText`                           | catalog   | البحث                                      |
| `listReadyMedia`                                                   | media     | صور المجموعات                              |
| `MediaUrlBuilder` (`createImgproxyUrlBuilder`), `MEDIA_WIDTHS`     | media     | روابط الصور                                |
| `readStoreStock`, `calculateAvailable`                             | inventory | التوفر                                     |
| `runInTenantContext` (نمطه)                                        | db        | السياق العام على نفس النمط                 |
| `isSupportedLocale`                                                | i18n      | لغة الطلب                                  |

## الجديد

| الدالة / الملف                                                                                                                                                      | الوحدة               | الوصف                                     | يستدعيها      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------- | ------------- |
| `createPublicReadPolicies`                                                                                                                                          | db/policies          | سياسة قراءة لـ `app.public_store_id` بشرط | المخططات      |
| `runInPublicStoreContext`                                                                                                                                           | db/tenant-context    | معاملة قراءة فقط بالمتجر العام            | online-store  |
| `readPublicStore`                                                                                                                                                   | stores               | إعدادات المتجر العامة                     | online-store  |
| `findPublishedProductId`, `listPublishedProducts`, `listVisibleCollections`, `findVisibleCollection`, `listVisibleCollectionProducts`, `listVariantMarketPrices`    | catalog/public-reads | قراءات المنشور داخل السياق العام          | online-store  |
| `readOnlineStore`, `listOnlineStoreProducts`, `findOnlineStoreProduct`, `listOnlineStoreCollections`, `findOnlineStoreCollection`                                   | online-store/service | الخدمات العامة                            | API           |
| `chooseStorefrontLocale`, `chooseStorefrontMarket`, `chooseVariantPrice`, `calculatePriceRange`, `isVariantAvailable`, `buildImageSources`, `translateProductTexts` | online-store/rules   | قواعد صافية                               | الخدمة        |
| `registerStorefrontRoutes`                                                                                                                                          | api                  | المسارات الداخلية والتحقق من الرمز        | `buildServer` |
| `createPlatformApiClient`                                                                                                                                           | storefront (Worker)  | قراءة المتجر من الواجهة                   | المعالج       |

## فحص التكرار

- **لا قراءة عامة في السجل:** كل قراءات الكتالوج تشترط `requireCatalogAccess`.
- **ما يُعاد استخدامه ولا يُنسخ:**
  - المنطق الداخلي للمجموعات (`buildCollectionOrder`، `readCollectionProducts`) يُصدَّر داخل الوحدة لملف القراءات العامة، ولا يُنسخ.
  - `readCollectionProducts` يأخذ `offset` للصفحات.
- **`listVariantMarketPrices` جديدة:** الموجود `saveVariantMarketPrices` (كتابة)، وقراءة اللوحة ضمن `readProductDetails` لمنتج واحد. القائمة تحتاجها لعدة منتجات.

## المخاطر الأمنية وحالات الحافة

- **تسرّب المسودات أو المجدول أو المؤرشف:** سياسات RLS تمنعه حتى لو أخطأ الاستعلام. اختبار يقرأ مباشرة كل جدول في السياق العام.
- **تسرّب بين المتاجر:** `app.public_store_id` يطابق `store_id` في كل سياسة. اختبار بمتجرين.
- **جداول خاصة (فريق، تدقيق، مواقع، حركات، مستودعات):** صفر صفوف في السياق العام. اختبار عليها كلها.
- **الكتابة:** المعاملة `READ ONLY`، فتُرفض أي كتابة حتى لو وُجدت سياسة. اختبار.
- **الرمز:**
  - مقارنة بوقت ثابت على بصمات SHA-256.
  - رمز ناقص أو خاطئ يعطي 401 قبل أي قراءة، والرمز لا يظهر في السجل.
- **المدخلات:**
  - `storeId` بصيغة UUID، والـ handle نص محدود الطول، و`page` و`pageSize` بحدود (48 كحد أقصى).
  - البحث بحد 100 حرف، و`locale` و`market` من قوائم المتجر وإلا الافتراضي.
- **المتجر غير العام:** 404 من الواجهة، و404 من الـ Worker.

## الاختبارات

- **db:** `runInPublicStoreContext` يرفض غير UUID، ويقرأ فقط، والإعداد محلي للمعاملة.
- **عزل (core):**
  - منتجات بكل حالة: مسودة، ونشط، ومجدول، ومؤرشف.
  - مجموعات مخفية ومجدولة.
  - صور منتج مسودة.
  - متجر آخر.
  - متجر مؤرشف، ومتجر لم ينهِ الإعداد.
  - جداول خاصة.
  - محاولة كتابة.
- **قواعد online-store (صافية):** اللغة، والسوق، والسعر، وملخص السعر، والتوفر، ومصادر الصور، والترجمة مع الرجوع.
- **خدمات online-store:**
  - القائمة: بحث بالعربية، وترتيب، وصفحات، ومجموعة.
  - المنتج: ترجمة، وسعر سوق، وتوفر، وصور.
  - المجموعة: يدوية وتلقائية.
- **API:** 401 بلا رمز أو برمز خاطئ، و404 لمتجر غير عام، والإخراج بلا حقول داخلية، و`no-store`.
- **Worker:**
  - اسم المتجر من الواجهة، و404 لمتجر غير عام، و503 عند تعذّر الواجهة.
  - اختبار workerd بواجهة مزيّفة.
