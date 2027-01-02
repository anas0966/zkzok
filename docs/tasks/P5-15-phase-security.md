# P5-15 · أمان المرحلة 5

- **التاريخ:** 2027-01-02
- **المرحلة:** 5
- **الشاشات (Figma):** —

## المطلوب وشروط القبول

لكل خطر في §6 من تحليل المرحلة (`P5-000-phase-5-analysis.md`) اختبار يثبته. ما لا اختبار له يُبنى أو يُصلح هنا.

| الخطر (§6)                                                               | الحالة قبل المهمة | الدليل                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **البطاقات:** لا رقم بطاقة يمر بخوادمنا (صفحة المزوّد أو حقوله)           | ✅                | المتجر يحوّل لصفحة المزوّد أو يضمّن حقوله. لا حقل بطاقة في أي نموذج لنا (`payments.test.ts`، `checkout.test.ts`)                                                                                     |
| **البطاقات:** CSP المتجر يسمح بنطاق المزوّد المثبّت فقط                    | ✅                | `checkout.test.ts`: ‏`frame-src` بأصل المزوّد في صفحة الدفع وحدها، ولا `frame-src` في غيرها                                                                                                        |
| **الـ webhooks:** توقيع بزمن ثابت، وطابع زمني ضد الإعادة                 | ✅                | `verifyWebhookSignature` (`timingSafeEqual` ومهلة). `app-sdk/payments.test.ts`: جسم معدّل، سر آخر، طابع قديم ومستقبلي، ترويسة فارغة. `stripe.test.ts`: سر مستبدل. Meta: `whatsapp-numbers.test.ts` |
| **الـ webhooks:** المعالجة مرة واحدة بمعرّف الحدث                         | ✅                | `payments.test.ts` ("the webhook alone makes the order paid, once")، `payouts.test.ts` (النزاع المكرر `duplicate`)، `billing-webhook.test.ts`                                                     |
| **الـ webhooks:** الطلب يُحدَّث من حالة المزوّد لا من المتصفح                | ✅                | `payments.test.ts` ("waits for the provider")، PayPal وTap يُقرآن من المزوّد (`first-party-apps`)                                                                                                   |
| **الـ webhooks:** webhook لمتجر آخر                                      | ✅                | `payments.test.ts` ("ignores a webhook sent to another store’s address")                                                                                                                          |
| **المبالغ:** المبلغ من الطلب المحفوظ ويُقارن بالعائد                      | ✅                | `payments.test.ts` ("leaves an order unpaid when the amount differs, and refunds what was paid")                                                                                                  |
| **المبالغ:** الاسترداد لا يتجاوز المدفوع                                 | ✅                | حدود P4-07 (`order-returns.test.ts`)، و`payments.test.ts` (الاسترداد عبر التطبيق، ورفضه لطلب غير مدفوع ببطاقة)                                                                                    |
| **الخصم المزدوج:** مفتاح idempotency للدفع والتحصيل والاسترداد والاشتراك | ✅                | `idempotencyKey` لكل محاولة واسترداد في `payments/service.ts`. `app-connections.test.ts` ("takes an approved one once")، `billing.test.ts` ("charges once when the same step runs twice")         |
| **مفاتيح التطبيقات:** مشفّرة ولا تعود للمتصفح                             | ✅                | `app-connections.test.ts` ("never reads the secret back"، "never answering a secret")                                                                                                             |
| **مفاتيح التطبيقات:** لا تظهر في السجلات                                 | ⚠️                | السجل يكتب المسار والحالة فقط، وأخطاء المحوّلات بلا الطلب. **لا اختبار يثبت أن جسم الطلب لا يُسجَّل**                                                                                                 |
| **التوثيق:** المستندات خاصة، بروابط مؤقتة للمراجعين فقط                  | ✅                | `platform.test.ts` (رابط خمس دقائق، وكل فتح مسجّل)، والحقل `VerificationDocument` بلا رابط للتاجر                                                                                                  |
| **التوثيق:** التشفير عند التخزين                                         | ⏳ إنتاج          | قرار P5-03: من التخزين نفسه (S3 مع KMS) عند النشر. يُذكر في البوابة                                                                                                                                |
| **التوثيق:** النوع من البايتات والحجم من التخزين                         | ✅                | `verification.test.ts` ("keeps a document only when its bytes are a PDF, JPEG or PNG")                                                                                                            |
| **التوثيق:** حد الطلبات في معاملة الطلب                                  | ✅                | `order-limit.test.ts` ("lets only one of two orders at once take the last place")                                                                                                                 |
| **التوثيق:** لا تطبيق دفع قبل التوثيق                                    | ✅                | `installs.ts` يرفض التثبيت، و`payments.test.ts` ("shows only for a verified store")                                                                                                               |
| **لوحة المنصة:** نطاق منفصل، ومفتاح أمان، وصلاحيات منفصلة، وسجل          | ✅                | `platform-graphql-route.test.ts` (الأصل، وجلسة المفتاح)، `platform.test.ts` (الأدوار، والجدول محجوب عن دور التطبيق، والسجل)، `platform-admin.e2e.ts`                                              |
| **الفوترة:** تحصيل واحد لكل فترة                                         | ✅                | `billing.test.ts` ("charges once…")                                                                                                                                                               |
| **الفوترة:** الفرق النسبي على الخادم                                     | ✅                | `billing-changes.test.ts`                                                                                                                                                                         |
| **الفوترة:** القفل لا يحذف ويُفتح بالدفع                                  | ✅                | `billing.test.ts` (القفل ثم الفتح بالبطاقة). القفل حقلان في `stores` فقط (`recordStoreLock`)                                                                                                      |
| **البحث:** مفتاح مقيّد لكل متجر، والحذف يصل للفهرس                        | ✅                | `search.test.ts` ("gives each store its own products only, through its token"، "forgets a deleted one")                                                                                           |
| **واتساب:** توقيع Meta، ولا تسويق من رقم المنصة                          | ✅                | `whatsapp-numbers.test.ts`، `whatsapp-routes.test.ts`                                                                                                                                             |
| **العزل:** جداول المرحلة في المسح، وحقولها في مسح GraphQL                | ✅                | `isolation-sweep.test.ts` (كل الجداول، و`storeBilling` و`storeApps` و`appConnections` و`storePayouts` و`storeVerification` و`whatsapp*` و`searchSynonyms`)                                        |
| **نموذج المبيعات (P5-13):** حد، وفخ، وعودة للموقع فقط، وسطر موضوع واحد   | ✅                | `site-routes.test.ts`، `sales-requests.test.ts`، والبريد يحذف أسطر الموضوع (`mailer.ts`)                                                                                                          |

- [x] **السجلات:** اختبار يرسل مفاتيح تطبيق في جسم طلب، فلا تظهر هي ولا الطلب في السجل.

## ملاحظة للبوابة

- **تشفير المستندات عند التخزين** من إعداد التخزين في الإنتاج (S3 مع KMS)، لا من الكود. يُتحقق منه عند النشر.
- **Meta بلا طابع زمني** في توقيعه، فالإعادة ممكنة نظريًا. أثرها لا شيء: حالة الرسالة تُحدَّث لنفس القيمة.

## الموجود ويُعاد استخدامه

| الدالة / الملف              | الوحدة | كيف يُستخدم               |
| --------------------------- | ------ | ------------------------ |
| `buildServer` (`logStream`) | api    | التقاط السجل في الاختبار |
| `sanitizeRequestForLog`     | api    | ما يكتبه السجل           |

## الاختبارات

- **API** (`server.test.ts`): طلب GraphQL بمفتاح سري في متغيراته. السجل فيه المسار، لا المفتاح ولا نص الطلب.

## النتيجة (2027-01-02)

- كل خطر في §6 له دليل، عدا تشفير المستندات عند التخزين، وهو إعداد إنتاج.
- الثغرة الوحيدة كانت اختبارًا ناقصًا لا خللًا: السجل لم يكتب الأجسام أصلًا.
