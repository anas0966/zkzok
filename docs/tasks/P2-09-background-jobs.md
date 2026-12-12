# P2-09 · مهام الخلفية (Temporal)

- **التاريخ:** 2026-12-11
- **المرحلة:** 2
- **الشاشات (Figma):** لا شاشة. شاشة الاستيراد (66) تبني على جدول المهام في P2-10.
- **القرار:** ADR-0019

## قرارات صاحب المشروع (2026-12-11)

| السؤال                             | القرار                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| وصول العامل لقاعدة البيانات        | **لكل متجر بحدث:** كل workflow يحمل سياق من بدأه (المستخدم، الحساب، المتجر). لا دور يتجاوز RLS. |
| جدول مهام الخلفية (الحالة والتقدّم) | **الآن:** جدول عام لكل متجر، مع الاستعلام والإلغاء في GraphQL.                                  |

## المطلوب وشروط القبول

- [ ] **الإصدارات (ADR-0010):**
  - Temporal للتطوير في `compose.yaml` (`temporalio/temporal:1.10.2`)، بفحص صحة، ومشمول في `dev:verify`.
  - الحزم `@temporalio/*` بالإصدار 1.28.0 (عمره يومان يوم التحليل، فبدأنا بـ 1.27.0، ثم رُفع حين بلغ 3 أيام).
- [ ] **الإعدادات:** `TEMPORAL_ADDRESS` و`TEMPORAL_NAMESPACE` و`TEMPORAL_TASK_QUEUE` في `.env.example`، وقراءتها مُتحقَّقة في الـ API والعامل.
- [ ] **وحدة `jobs` (core):**
  - جدول `background_jobs` للمتجر بـ FORCE RLS: النوع، والحالة، والتقدّم (`done` / `total`)، والنتيجة، والخطأ، ومعرّف الـ workflow، ومن بدأها، والأوقات.
  - **الخدمات:**
    - البدء: يسجّل المهمة ويبدأ الـ workflow، أو يسجّلها `failed` إن تعذّر.
    - القراءة والقائمة بصلاحية مجال النوع.
    - الإلغاء: يرسل طلب إلغاء للـ workflow، ويُرفض لمهمة منتهية.
    - من جهة العامل: بدء التنفيذ، والتقدّم، والإنهاء بنتيجة أو خطأ أو إلغاء.
  - **GraphQL:** `backgroundJob` و`backgroundJobs` و`cancelBackgroundJob`.
  - **أسماء الـ workflows وأنواع مُدخلاتها** هنا، وواجهة `JobStarter` وتنفيذها بعميل Temporal (اتصال كسول).
- [ ] **تطبيق `apps/worker`:**
  - **الـ workflows:**
    - `removeExpiredUpload`: ينتظر 24 ساعة ثم يحذف الرفعة إن بقيت معلّقة.
    - `removeReleasedMedia`: مهمة في الجدول تحذف الصور التي لم يعد يستعملها منتج أو مجموعة.
  - **الـ activities:** تفتح سياق المتجر وتستدعي خدمات الوحدات.
  - إعادة محاولة محدودة، وإيقاف نظيف عند SIGTERM.
- [ ] **الربط:**
  - `requestMediaUpload` (عبر GraphQL) يبدأ `removeExpiredUpload` بأفضل جهد.
  - `deleteProducts` و`deleteCollections` تُرجع الصور التي حرّرتها، وGraphQL يبدأ مهمة التنظيف.
- [ ] **الحدود:** لا حلقات بين الوحدات (`jobs` لا تستورد media ولا catalog). كل نص للمستخدم من الترجمة (لا واجهة جديدة هنا).

## الموجود ويُعاد استخدامه

| الدالة / الملف                                    | الوحدة      | كيف يُستخدم                                   |
| ------------------------------------------------- | ----------- | -------------------------------------------- |
| `runInTenantContext`، `createStoreScopedPolicies` | db          | سياق المتجر في الـ activities، وسياسة الجدول |
| `resolveStoreAreaScope`                           | permissions | صلاحية قراءة المهمة وإلغائها                 |
| `MediaStorage.deleteObject`                       | media       | حذف الملفات بعد حذف السجل                    |
| `loadConfig`                                      | config      | إعدادات Temporal                             |
| `rethrowAsGraphqlError`، `requireViewer`          | graphql     | الحقول الجديدة                               |

## الجديد

| الدالة / الملف                                                   | الوحدة         | الوصف                                     | تستدعي                  | يستدعيها         |
| ---------------------------------------------------------------- | -------------- | ----------------------------------------- | ----------------------- | ---------------- |
| `backgroundJobs` + migrations 0026/0027                          | jobs           | جدول المهام                               | —                       | خدمات jobs       |
| `JOB_KINDS`، `JOB_STATUSES`، `isJobFinished`                     | jobs/rules     | الأنواع والحالات                          | —                       | الخدمات وGraphQL |
| `JOB_WORKFLOWS`، أنواع المُدخلات                                  | jobs/workflows | أسماء الـ workflows                       | —                       | البادئ والعامل   |
| `JobStarter`، `createTemporalJobStarter`                         | jobs/starter   | بدء workflow وإلغاؤه                      | `@temporalio/client`    | API              |
| `startStoreJob`                                                  | jobs/service   | تسجيل مهمة وبدؤها                         | `JobStarter`            | GraphQL الكتالوج |
| `findBackgroundJob`، `listBackgroundJobs`، `cancelBackgroundJob` | jobs/service   | القراءة والإلغاء                          | `resolveStoreAreaScope` | GraphQL          |
| `markJobRunning`، `updateJobProgress`، `recordJobOutcome`        | jobs/service   | من جهة العامل                             | `runInTenantContext`    | activities       |
| `listMediaAssets`، `deleteMediaRecords`                          | media          | قراءة وحذف سجلات الصور في معاملة المتجر   | —                       | activities       |
| `listUsedMediaIds`                                               | catalog        | الصور التي ما زال يستعملها منتج أو مجموعة | —                       | activities       |
| `apps/worker`: `createJobActivities`، workflows، `main.ts`       | worker         | العامل                                    | كل ما سبق               | —                |

## فحص التكرار

بحث في السجل عن: `startStoreJob`، `findBackgroundJob`، `listBackgroundJobs`، `cancelBackgroundJob`، `markJobRunning`، `updateJobProgress`، `recordJobOutcome`، `createTemporalJobStarter`، `JobStarter`، `listUsedMediaIds`، `deleteMediaRecords`، `listMediaAssets`. **لا نتائج.**

## المخاطر الأمنية وحالات الحافة

- **العزل:** الـ activity لا تثق إلا بسياق مسجَّل وقت البدء، والسياسة `store_id = app.store_id` تمنع لمس متجر آخر. جدول المهام يدخل مسح العزل.
- **الصلاحية:** القراءة والإلغاء بصلاحية مجال النوع (`products` لتنظيف الصور). البدء من خدمات تحققت من الصلاحية أصلًا.
- **التكرار:** معرّف الـ workflow ثابت لكل كيان (`media-expiry-<mediaId>`، `job-<jobId>`)، فلا يبدأ مرتين. والـ activities تتحمّل التكرار: حذف ما حُذف لا يفشل.
- **التوفر:**
  - Temporal معطّل لا يُسقط الـ API: المؤقّت بأفضل جهد ويُسجَّل خطأ، ومهام الجدول تُسجَّل `failed` بخطأ `unavailable`.
  - الـ API يبدأ بلا اتصال، ويتصل عند أول حاجة.
- **الحتمية:** كود الـ workflows يستورد `@temporalio/workflow` والأنواع فقط (حزمة العامل تفشل بغير ذلك).
- **الأسرار:** لا أسرار جديدة. Temporal للتطوير بلا مصادقة، والإنتاج يحتاج mTLS لاحقًا (ملاحظة مفتوحة).

## الاختبارات

- **core:** دورة المهمة (بدء، تشغيل، تقدّم، إنهاء، إلغاء، فشل البدء)، وصلاحية القراءة، وعزل متجر آخر، و`listUsedMediaIds`، وإرجاع الصور المحرَّرة من الحذف، ومسح العزل للجدول وللحقول الثلاثة.
- **worker:** على خادم Temporal الحقيقي:
  - الرفعة المعلّقة تُحذف بعد المؤقّت (قصير في الاختبار)، والجاهزة تبقى.
  - مهمة التنظيف تحذف غير المستعمل وتُبقي المستعمل، وتنتهي `succeeded` بالنتيجة.
  - الإلغاء ينهي المهمة `cancelled`.

## النتيجة (2026-12-12)

**ما بُني:**

- **Temporal للتطوير:** `temporalio/temporal:1.10.2` في `compose.yaml`، بفحص صحة وفحصين في `dev:verify`. الواجهة على 8233.
- **وحدة `jobs`:**
  - جدول `background_jobs` (migrations 0026 و0027 بـ FORCE RLS).
  - الخدمات: `startStoreJob`، `findBackgroundJob`، `listBackgroundJobs`، `cancelBackgroundJob`، ومن جهة العامل: `markJobRunning`، `updateJobProgress`، `recordJobOutcome`.
  - المساعدان: `scheduleMediaExpiry` و`startMediaCleanup`.
  - البادئ `createTemporalJobStarter` (اتصال كسول)، و`readTemporalConfig`.
  - GraphQL: `backgroundJob`، `backgroundJobs`، `cancelBackgroundJob`.
- **`packages/core/src/worker`** (مجلد تجميعي مثل `graphql/`، يجمع الوحدات دون حلقات):
  - الـ activities: `createJobActivities`.
  - الـ workflows: `removeExpiredUpload` و`removeReleasedMedia`.
  - المُنشئ: `createJobWorker`.
- **`apps/worker`:** نقطة التشغيل، وإيقاف نظيف عند SIGTERM، وصورة Docker على Debian: Temporal وswc بلا نسخ musl، فلا تصلح Alpine. وظيفة CI تبنيها وتحزم الـ workflows وتفحصها بـ Trivy.
- **الربط:**
  - `requestMediaUpload` (عبر GraphQL) يجدول حذف الرفعة بعد يوم إن بقيت معلّقة.
  - حذف المنتجات أو المجموعات يبدأ مهمة تنظيف للصور التي حرّرتها (`runCatalogDeletion`).
  - `deleteProducts` و`deleteCollections` تُرجعان `{ deleted, releasedMediaIds }`.
  - دوال جديدة: `listUsedMediaIds` (catalog) و`deleteMediaRecords` (media).
- **الإعدادات:** `readMediaConfig` انتقلت من `apps/api` إلى وحدة media، فيقرؤها الـ API والعامل معًا.

**انحرافات عن التحليل:**

- **مكان الـ workflows والـ activities:** في `packages/core/src/worker` بدل `apps/worker`، لتُختبر بأدوات اختبار core، ولأن التطبيق لا يُستورد من حزمة. `apps/worker` نقطة تشغيل فقط.
- **أسماء الـ workflows:** `removeExpiredUpload` و`removeReleasedMedia`، لأن قاعدة الأسماء تشترط فعلًا من القائمة.

**الاختبارات:**

- **core `jobs.test.ts` (4):**
  - دورة المهمة، وثبات أول نتيجة.
  - تعذّر الوصول للعامل، والإلغاء والصلاحيات وعزل متجر آخر.
  - الصور المحرَّرة والمستعملة، وحذف السجلات.
- **core `worker.test.ts` (3) على خادم Temporal الحقيقي:**
  - الرفعة المعلّقة تُحذف والجاهزة تبقى.
  - مهمة التنظيف تحذف غير المستعمل وتسجّل `{ deleted: 1, kept: 1 }`.
  - المهمة الملغاة قبل وصول العامل تنتهي `cancelled`.
- **مسح العزل:** يغطي الجدول والحقول الثلاثة. ورحلة GraphQL تتحقق من الجدولة وبدء المهمة.
- **يدويًا:** العامل يبدأ (`RUNNING`) ويتوقف نظيفًا بـ SIGTERM، والصورة تحمّل نواة Temporal وتحزم الـ workflows.

**ملاحظات مفتوحة:**

- **Temporal في الإنتاج:** mTLS أو Temporal Cloud، قرار مع النشر.
- **صورة أُزيلت من منتج دون حذفه:** تبقى حتى تُحذف من المحرر (ADR-0019).
