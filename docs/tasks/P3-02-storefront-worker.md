# P3-02 · تطبيق المتجر على Workers

- **التاريخ:** 2026-12-16
- **المرحلة:** 3
- **الشاشات (Figma):** لا شاشة جديدة.
  - صفحة "المتجر غير موجود" وصفحة "قريبًا" هنا صفحات منصة بسيطة.
  - تصميمهما الكامل (75، 76) يأتي مع القالب في P3-04.
- **القرار المعماري:** ADR-0020

## المطلوب وشروط القبول

- [ ] تطبيق `apps/storefront` يعمل على بيئة Cloudflare Workers نفسها محليًا (workerd عبر wrangler)، على المنفذ 4330.
- [ ] **تحديد المتجر من النطاق وحده:**
  - **المصدر:** اسم المضيف من عنوان الطلب، يُطبَّع ثم يُبحث في جدول `STORE_HOSTS` (Workers KV).
  - **مُتجاهَل عمدًا:** `X-Forwarded-Host` وأي ترويسة أخرى.
  - **نطاق غير مسجّل أو عنوان IP أو مضيف غير صالح:** صفحة 404 عامة، لا تكشف شيئًا عن المتاجر.
  - **نطاق مسجّل غير أساسي:** تحويل 301 إلى النطاق الأساسي، مع المسار والاستعلام.
  - **عنوان التحويل:** من الجدول وحده، فلا تحويل مفتوح.
- [ ] **محرك Liquid آمن (LiquidJS):**
  - كل مخرَج مهرَّب افتراضيًا (`outputEscape: 'escape'`).
  - الخصائص الذاتية وحدها (`ownPropertyOnly`)، والفلاتر المعرّفة وحدها (`strictFilters`).
  - حدود لزمن التحليل والرندر والذاكرة.
  - القوالب من الذاكرة لا من نظام الملفات.
  - فلتر `t` للترجمة من ملفات الرسائل.
- [ ] **ترويسات أمنية على كل استجابة:**
  - CSP صارمة بلا سكربت مضمّن.
  - `nosniff`، و`Referrer-Policy`، و`Permissions-Policy`، و`COOP`، و`X-Frame-Options`.
  - HSTS على HTTPS فقط، بلا `includeSubDomains` لأن نطاقات التجار ليست لنا.
- [ ] `GET`/`HEAD` فقط، وغيرهما 405 (النماذج مع السلة في المرحلة 4).
- [ ] `/health/live` لفحص الجاهزية.
- [ ] **الصفحة لمتجر مسجّل:** "قريبًا" بلغة المتجر الافتراضية، بـ `lang`/`dir` صحيحين، و`noindex`، حتى يأتي القالب (P3-04).
- [ ] **الكاش:** `Cache-Control: no-store` حتى مهمة الكاش (P3-07)، فلا يُخزَّن شيء قبل أن يكون للمفتاح قواعده.
- [ ] **التطوير:** أمر لتسجيل نطاق محلي (`pnpm --filter @zkzok/storefront host:add`). كتابة الجدول من اللوحة في P3-08.

## التصميم

```
طلب ← handleStorefrontRequest(request, env)
        ├─ الطريقة ≠ GET/HEAD ← 405
        ├─ /health/live ← 200
        ├─ normalizeRequestHost(url.hostname) ← null ← 404 (لغة من Accept-Language)
        ├─ readStoreHost(env.STORE_HOSTS, host) ← null ← 404
        ├─ host ≠ primaryHost ← 301 إلى الأساسي
        └─ renderPlatformPage('coming-soon', locale) ← 200
   كل استجابة ← buildStorefrontSecurityHeaders + no-store
```

- **سجل النطاق في KV:**
  - المفتاح `host:<المضيف المطبّع>`.
  - القيمة `{ storeId, primaryHost, defaultLocale }`، مفحوصة بدالة صغيرة (`readStoreHostRecord`) لا بـ zod: أخف للـ Worker، وzod 4 يجرّب `new Function` الممنوعة في Workers. السجل التالف يُعامل كغير موجود.
  - `cacheTtl: 60` ثانية على الـ edge.
- **واجهة الجدول:** `StoreHostTable`، واجهة دنيا (`get`) فوق KV، فيُختبر المعالج في Node بجدول في الذاكرة.
- **القوالب:** صفحات المنصة نصوص Liquid في `src/platform-templates.ts`. قوالب المتجر (P3-04) تأتي من إصدارات منشورة لا من الكود.
- **الرسائل:** `apps/storefront/messages/{ar,en}.json` (كما في اللوحة)، بمفاتيح متطابقة يفحصها `compareCatalogs`.

## الموجود ويُعاد استخدامه

| الدالة / الملف                                                                  | الوحدة       | كيف يُستخدم                              |
| ------------------------------------------------------------------------------- | ------------ | --------------------------------------- |
| `createTranslator`                                                              | i18n         | ترجمة الرسائل في فلتر `t`               |
| `parseAcceptLanguage`, `resolveLocale`, `getTextDirection`, `isSupportedLocale` | i18n/locales | لغة صفحة 404 واتجاهها                   |
| `compareCatalogs`                                                               | i18n         | اختبار تطابق مفاتيح العربية والإنجليزية |

## الجديد

| الدالة / الملف                   | الوحدة                      | الوصف                            | تستدعي                                  | يستدعيها                        |
| -------------------------------- | --------------------------- | -------------------------------- | --------------------------------------- | ------------------------------- |
| `handleStorefrontRequest`        | storefront/handler          | معالج كل طلب                     | الدوال أدناه                            | `worker.ts` (fetch)             |
| `normalizeRequestHost`           | storefront/hosts            | يطبّع المضيف ويرفض IP وغير الصالح | —                                       | المعالج                         |
| `readStoreHost`                  | storefront/hosts            | يقرأ سجل النطاق من الجدول ويفحصه | `StoreHostTable.get`                    | المعالج                         |
| `buildStoreHostKey`              | storefront/hosts            | مفتاح الجدول لمضيف               | —                                       | `readStoreHost`, أمر `host:add` |
| `buildStorefrontSecurityHeaders` | storefront/security-headers | الترويسات الأمنية                | —                                       | المعالج                         |
| `createThemeEngine`              | storefront/theme-engine     | محرك Liquid بالقيود والفلاتر     | LiquidJS                                | `renderPlatformPage`            |
| `renderPlatformPage`             | storefront/platform-pages   | يرندر صفحة منصة بلغة             | `createThemeEngine`, `createTranslator` | المعالج                         |
| `readStorefrontCatalog`          | storefront/messages         | رسائل لغة                        | —                                       | `renderPlatformPage`            |

## فحص التكرار

- لا محرك قوالب ولا تحديد مضيف في السجل (753 دالة).
- **ترويسات اللوحة الأمنية (`buildAdminSecurityHeaders`):** سياسة مختلفة (HSTS، والصور من خدمة الصور دون COEP، وPermissions-Policy بلا WebAuthn)، فلا مشاركة. التشابه في أسماء الترويسات فقط.

## المخاطر الأمنية وحالات الحافة

- **انتحال النطاق:**
  - المضيف من عنوان الطلب وحده.
  - مضيف بحروف كبيرة أو نقطة أخيرة يُطبَّع، فلا يتجاوز الجدول.
  - المضيف الأطول من 253 حرفًا يُرفض.
  - IPv4 وIPv6 مرفوضان.
- **التحويل المفتوح:** الهدف `primaryHost` من الجدول، والمسار من الطلب فقط، فلا يصير المسار `//evil` مضيفًا.
- **XSS في القوالب:** كل قيمة مهرَّبة. اختبار يمرّر `<script>` في البيانات ويتحقق من التهريب.
- **الوصول لخصائص النموذج الأولي:** `constructor`/`__proto__` لا تُقرأ (`ownPropertyOnly`).
- **قالب مكلف:** حدود الرندر والذاكرة توقف الحلقات الضخمة بخطأ، لا بتعليق العامل.
- **سجل تالف في KV:** يُعامل كغير موجود (404) بلا انهيار.
- **الطرق:** أي طريقة غير GET/HEAD تُرفض قبل أي قراءة.

## الاختبارات

- **Node (Vitest، تدخل في التغطية):**
  - التطبيع.
  - السجل.
  - المعالج بجدول في الذاكرة: 404، و301، و200، و405، والصحة، والترويسات، وتجاهل `X-Forwarded-Host`.
  - المحرك: التهريب، وحماية `__proto__`، وحد الرندر، والفلتر المجهول.
  - الرسائل: تطابق المفاتيح.
- **workerd:**
  - `wrangler dev` يشغّل الـ Worker في workerd، على KV محلي ملأه `wrangler kv key put`، وهي نفس أوامر التطوير و`host:add`.
  - المكتبات تعمل في بيئة Workers، والمتجر يُقرأ من KV حقيقي.
  - Miniflare 5 صار يأخذ إعدادات wrangler الداخلية، وشكلها مرشح للتغيّر، فلا يُستدعى مباشرة.
  - `CLOUDFLARE_CF_FETCH_ENABLED=false`: لا تنزيل لبيانات `request.cf` من الإنترنت، فالتشغيل مستقل عن الشبكة.
- **e2e (Playwright، على `wrangler dev`):**
  - صفحة 404 لنطاق مجهول بالعربية والإنجليزية.
  - الترويسات الأمنية.
  - فحص axe لإمكانية الوصول.
