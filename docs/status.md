# الحالة

- **المرحلة الحالية:** 1 · الهوية والحسابات والمتاجر (التحليل: `docs/tasks/P1-000-phase-1-analysis.md`)
- **المرحلة السابقة:** 0، بوابتها ناجحة (`docs/gates/phase-0.md`)، ودمجها في anas0966/zkzok#1
- **الفرع:** `phase-1`
- **آخر تحديث:** 2026-12-07

## المنجز

- P1-04 · الحسابات والمتاجر ومعالج الإعداد (03–06):
  - الحساب مع أول متجر والمستخدم مالكه، وعنوان فرعي فريد عبر المنصة.
  - أول GraphQL (Yoga + Pothos، الافتراضي رفض، حدود العمق والتكلفة، POST فقط).
  - المعالج بخطواته الأربع مع الاستئناف و"حفظ وخروج".
  - 281 اختبارًا.
- P1-03 · التحقق بخطوتين ومفاتيح المرور:
  - **التحقق بخطوتين بتطبيق المصادقة:** الشاشات 53 و54 وبطاقة الأمان في 84، و10 رموز احتياطية مشفّرة، وقفل بعد 10 أخطاء، و"الوثوق بالجهاز" 30 يومًا.
  - **مفاتيح المرور (50b، 84b، بموافقة صاحب المشروع):** دخول بلا بريد ولا كلمة مرور، وتُعدّ عاملين.
  - **الاختبارات:** مصادِق برمجي لاختبارات الخادم، و e2e بمصادِق Chromium الافتراضي؛ 241 اختبارًا و 89 e2e.
- P1-02 · الهوية: Better Auth بجداول `users` و`auth_*`، التسجيل برمز بريد من 6 أرقام (مُجزّأ، 3 محاولات)، الدخول (30 يومًا)، الخروج، نسيت/إعادة كلمة المرور (رابط 30 دقيقة، ينهي الجلسات)، رسائل بلغة الواجهة عبر Mailpit، حد محاولات ذري على Valkey لكل IP ولكل بريد، CSRF مفعّل صراحة، الشاشات 01، 02، 50–52 مع حراسة المسارات؛ 202 اختبارًا و 77 e2e
- P1-01 · أساس العزل: `runInTenantContext` وسياسات RLS الجاهزة و FORCE، وحدتا `accounts` و`stores`، وأداة اختبار العزل (بنيوي + سلوكي)؛ ADR-0012، 0013، 0014
- P1-000 · تحليل المرحلة 1؛ صاحب المشروع وافق على نقل 11 (→ 2) و 12 (→ 8) و 49 (→ 4)، وتأجيل 2FA بالرسائل والدخول الاجتماعي و SSO، وتصميم مفاتيح المرور في Figma قبل تنفيذها
- P0-15 · بوابة المرحلة 0 ناجحة: 17/17 مخالفة مقصودة رُفضت، المصفوفة الكاملة في CI خضراء، أمان (Trivy، OSV، تراخيص، طلبات عدائية)، أداء (ready p99 19ms، LCP جوال 1.8s)؛ أُصلح أثناءها: قاعدة الألوان الحرفية، اتصال Valkey تحت الضغط، npm في صورة الـ API
- P0-13 · CI على GitHub Actions: Checks (نفس `pnpm check` بخدمات حقيقية)، Security (+ OSV-Scanner)، E2E (Chromium دائمًا، الخمسة على main وليلًا)، Visual (لقطات CI المرجعية محفوظة من CI)، API image (healthy)؛ Actions مثبّتة بالـ SHA ومفحوصة بـ `deps:fresh`؛ أول تشغيل أخضر بالكامل
- P0-12 · هياكل التطبيقات: `@zkzok/config` (Zod بلا قيم في الأخطاء)، `@zkzok/db` (Drizzle، دور التطبيق، ترحيلات بالمالك)، `apps/api` (Fastify، helmet، CORS بقائمة، صحة live/ready، إغلاق نظيف، صورة Docker healthy بلا root)، `apps/admin` (React + Vite + TanStack، القائمة والرأس وحالة الـ API، بالعربية والإنجليزية)، `useToast`؛ ADR-0011
- P0-16 · أحدث إصدار آمن (ADR-0010): `pnpm deps:fresh` في `pnpm check` (npm، Node، pnpm، Docker، أدوات الأمان)، مدة تهدئة 3 أيام في pnpm و Renovate؛ ترقية PostgreSQL 19، Valkey 9.2، Meilisearch 1.59، Mailpit 1.34، gitleaks 8.30.1، Semgrep 1.188، pnpm 12، TypeScript 6.0.3، Playwright 1.65.2؛ ملف القفل يجتاز سياسة سلسلة التوريد
- P0-11 · الترجمة `@zkzok/i18n`: ICU عبر FormatJS (الجمع العربي الست)، أرقام غربية وتقويم ميلادي في كل الأسواق، منازل العملات من CLDR، عزل اتجاه تلقائي للمتغيرات، `resolveLocale` و`Accept-Language`، `compareCatalogs`، ربط React؛ قاعدة ESLint تمنع النص الثابت؛ المعرض على ملفات الترجمة؛ ADR-0005
- ADR-0009 · الانتقال إلى Node 26 LTS (دعم حتى 2029-04-30) بدل Node 22 (ينتهي 2027-04-30)؛ كل الفحوص ناجحة عليه
- P0-000 · تحليل المرحلة 0
- P0-01 · هيكل الـ monorepo (pnpm، Turborepo، TypeScript 5.9.3 صارم)
- P0-02 · `CLAUDE.md` وقوالب `docs/` و ADR-0001، 0002، 0007
- P0-03 · قواعد الكود: ESLint (TSDoc + أسماء بفعل) و Prettier، ADR-0004
- P0-04 · مولّد سجل الكود `tools/registry` (31 دالة، 7 اختبارات)، ADR-0003
- P0-10e · معرض المكوّنات (`packages/ui/gallery`، عربي/إنجليزي، فاتح/داكن) واختبارات Playwright: الاتجاه، المظهر، axe، فحوص RTL بالمواضع الفعلية، Dialog/Dropdown/Tooltip، 16 لقطة مرجعية، ومقارنة بصرية مع Figma؛ أصلح تذييل Card
- P0-10d · التنقل والحاويات: Tabs، Dropdown menu (أيقونة، اختصار، Destructive)، Dialog (حبس التركيز، Esc، مسمّى بعنوانه)، Sidebar item (`aria-current`، يلفّ رابط الموجّه)، Card، Empty state، Table (`text-start`)؛ أصناف الأسطح المشتركة في `lib/surfaces.ts`
- P0-10c · العرض والتنبيه: Badge (8 أنماط)، Avatar (صورة مع بديل الأحرف)، Alert (`alert`/`status` حسب الخطورة)، Toast (السحب للإغلاق باتجاه الصفحة)، Tooltip، Skeleton، Progress (يمتلئ بـ `inline-size` في الاتجاهين)؛ ألوان الحالات موحّدة في `STATUS_TONE_CLASSES`
- P0-10b · عناصر النماذج: Button وIconButton (6 أنماط Figma، `asChild` للروابط)، FormField (ربط التسمية والمساعدة والخطأ بـ ARIA عبر context)، Input وTextarea وSelect وCheckbox (مع indeterminate) وRadio وSwitch (ينعكس في RTL)؛ السجل صار يسجّل الثوابت القابلة للاستدعاء مثل `cva(...)`
- P0-10a · أساس حزمة الواجهة: React 19، الخطوط ذاتية الاستضافة، `mergeClassNames` (يعرف أنماط النص)، مكوّن `Icon` بأسماء Figma الـ 79، قاعدة ESLint تمنع أصناف الاتجاه الفيزيائية
- P0-09 · متغيرات التصميم: لقطة Figma (39 لونًا × وضعين، خطوط بلغتين، 17 نمط نص، 3 ظلال) → `tokens.css` لـ Tailwind 4، فحص تباين 34 زوجًا، ADR-0006
- P0-08 · بيئة التطوير: Docker Compose (PostgreSQL 17 بدوري owner/app بدون BYPASSRLS، Valkey، Meilisearch، Mailpit)، `dev:up` و`dev:verify` (11 فحصًا)
- P0-07 · بنية الاختبارات: Vitest جذري بتغطية ≥80% (حاليًا 99.5% أسطر، 82.6% فروع)، Playwright بمصفوفة 20 مشروعًا (محليًا Chromium)، حزمة `@zkzok/testing` (axe + الاتجاه)
- P0-06 · فحوص الأمان: gitleaks (خطاف pre-commit + التاريخ)، Semgrep بقواعد المشروع، `pnpm audit`، Renovate؛ `pnpm security`
- P0-05 · فحوص التكرار (jscpd: أي كتلة مكررة ≥10 أسطر تفشل)، knip، حدود الوحدات (dependency-cruiser)، `pnpm check`

## الجاري

- P1-05 · الصلاحيات (85)

## التالي

- P1-06 · الفريق والدعوات (09، 10، 55، 171)

## ملاحظات مفتوحة

- OSV-Scanner محجوب في بيئة العمل (ghcr.io)، فيعمل في CI (مهمة Security).
- على صاحب المستودع:
  - تفعيل branch protection على `main`: تشترط Checks و Security و E2E و Visual و API image.
  - تثبيت تطبيق Renovate على المستودع.
- غطاء Dialog يستخدم `bg-black/50` مؤقتًا: يُضاف متغير `overlay` في Figma ثم `pnpm tokens`.
- Tooltip لا يظهر إن نقل التركيز زرَّه من خارج الشاشة (Radix يغلقه عند التمرير). موثّق؛ لا معلومة ضرورية في تلميح.
- Toast فيه زر إغلاق غير موجود في Figma (مقصود): يُضاف إلى Figma.
- pnpm 12 يُثبَّت عامًّا (`npm install -g pnpm@12.27.0`)، لا عبر التحويل التلقائي من pnpm 10.
- بيئة العمل السحابية `zkzok` (شخصية) تثبّت Node 26 وتتحقق منه بالـ checksum، ثم `pnpm install`، في بداية كل جلسة. إن ظهر `node -v` غير 26 فالجلسة على بيئة أخرى (Default).
- بناء صورة الـ API في بيئة العمل السحابية يحتاج `--network host --build-arg HTTPS_PROXY --secret id=ca_bundle,src=/root/.ccr/ca-bundle.crt` (proxy بشهادة خاصة). على الأجهزة الأخرى و CI: `docker build -f apps/api/Dockerfile .` فقط.
- المستند المعماري ما زال يذكر Node 22 في جدول التقنيات؛ القرار الحالي Node 26 (ADR-0009).
- Docker في بيئة العمل يحتاج تشغيل `dockerd` في بداية كل جلسة.
- e2e محليًا بـ `--workers=2`: التشغيل الكامل بالعمّال الافتراضيين استنفد ذاكرة بيئة العمل مرة.
- الإنتاج يحتاج `STOREFRONT_DOMAIN` (الافتراضي `zkzok.com`).
- Better Auth يقبل رمز TOTP مكررًا داخل نافذته (~90 ثانية). مخفّف بكلمة المرور والقفل وحد IP، ويُعالج عندنا أو في المكتبة (P1-03).
- عدد الرموز الاحتياطية المتبقية لا يظهر في بطاقة الأمان (لا مسار له في Better Auth).
- - الإنتاج يحتاج `TRUST_PROXY` بعناوين الموزّع (المرحلة 12)، و`AUTH_SECRET` من Secrets Manager، و`SMTP_URL` لـ SES.
- `.env` المحلي: `APP_URL=http://localhost:4320` (لا 127.0.0.1، لأن مفاتيح المرور لا تقبل IP) و`AUTH_SECRET` من `.env.example`. من عنده `.env` قديم يعدّله يدويًا.

- الاستضافة: Docker الآن و AWS عند الإطلاق (ADR-0008). P0-14 (Terraform) مؤجّلة لما قبل الإطلاق.
- المستودع أُعيد إنشاؤه بنفس الاسم `anas0966/zkzok` ورُفع عليه كل الشغل (2026-12-07).
