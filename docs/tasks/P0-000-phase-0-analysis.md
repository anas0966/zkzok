# P0-000 · تحليل المرحلة 0 — الأساس والقواعد

- **التاريخ:** 2026-12-07
- **المراجع:** [خطة العمل](https://claude.ai/artifact/ULdpUd1qmRWcpaMS9ojZJv) · [المستند المعماري](https://claude.ai/artifact/9xcWUoVvBSMmLAEjbqHfEY) · ملف Figma `nu8i5rDJVRnMuyv0UzYATe`
- **الاسم المؤقت:** zkzok · النطاق المؤقت: zkzok.com

## 1. الوضع الحالي

| البند | الحالة |
|---|---|
| المستودع | `anas0966/zkzok` خاص، فرع `main`، ملف واحد `README.md` (commit واحد) |
| كود موجود يُعاد استخدامه | لا يوجد |
| سجل الكود | غير موجود بعد — يُبنى في هذه المرحلة (P0-04) |
| الأدوات في بيئة العمل | Node 22.23، pnpm 10.28، Docker 29، عميل PostgreSQL 16 |
| مصدر متغيرات التصميم | Figma: مجموعة الألوان (Light/Dark)، الخطوط (English/Arabic → Noto Sans Arabic)، Primitives |

لا يوجد ما يتكرر حاليًا. ابتداءً من P0-04 كل مهمة تفحص السجل قبل كتابة أي دالة.

## 2. هدف المرحلة

بنية يكتب فيها كل كود لاحق وهو محكوم بالقواعد الخمس آليًا، مع نظام تصميم مطابق لـ Figma بالاتجاهين.
**معيار الإنجاز:** تطبيق فارغ (لوحة + API) يعمل محليًا، وكل فحوص CI تعمل وترفض المخالفات، والسجل يُولَّد آليًا، ونظام التصميم يطابق Figma بالعربية والإنجليزية.

## 3. المهام

| # | المهمة | المخرجات | تعتمد على |
|---|---|---|---|
| P0-01 | هيكل الـ monorepo | pnpm workspaces، Turborepo، `tsconfig` صارم (ESM)، `.editorconfig`، `.nvmrc` | — |
| P0-02 | `CLAUDE.md` ومجلد `docs/` | القواعد وبروتوكول الجلسة، `status.md`، قالب ADR، قالب تحليل المهمة، قالب تقرير البوابة، `traceability.md` | P0-01 |
| P0-03 | قواعد الكود | ESLint (typescript-eslint، jsdoc لفرض TSDoc، naming-convention)، Prettier | P0-01 |
| P0-04 | مولّد سجل الكود | `tools/registry` بـ ts-morph: يستخرج كل دالة مُصدّرة وتعليقها و`@see` ومن يستدعيها وما تستدعيه → `docs/registry/*.md` + `registry.json`؛ وضع `--check` لـ CI؛ كاشف الأسماء المتشابهة | P0-03 |
| P0-05 | فحوص التكرار والحدود | jscpd (حد 3%)، knip، dependency-cruiser (حدود الوحدات + `graph.svg`) | P0-04 |
| P0-06 | فحوص الأمان | gitleaks (pre-commit + CI)، Semgrep، OSV-Scanner، Renovate | P0-01 |
| P0-07 | بنية الاختبارات | Vitest + التغطية، Playwright (Chromium/WebKit/Firefox/جوال × RTL/LTR × فاتح/داكن)، axe | P0-01 |
| P0-08 | بيئة التطوير المحلية | `docker-compose`: PostgreSQL 17، Valkey، Meilisearch، Mailpit؛ `.env.example`؛ `pnpm dev` | P0-01 |
| P0-09 | متغيرات التصميم | تصدير متغيرات Figma → `packages/ui/tokens.css` + سمة Tailwind 4؛ Inter + Noto Sans Arabic | P0-01 |
| P0-10 | مكوّنات نظام التصميم | `packages/ui`: Button، Badge، Input، Select، Textarea، Checkbox، Radio، Switch، Alert، Toast، Card، Table، Tabs، Avatar، Icon، Sidebar item — بخصائص CSS منطقية | P0-09 |
| P0-11 | الترجمة | `packages/i18n`: FormatJS (ICU)، ملفات ar/en، أرقام غربية، أداة اتجاه | P0-01 |
| P0-12 | هياكل التطبيقات | `apps/api` (Fastify + `/health`)، `apps/admin` (Vite + React + معرض المكوّنات)، `packages/db` (إعداد Drizzle) | P0-08، P0-10، P0-11 |
| P0-13 | CI | GitHub Actions: الأنواع، ESLint، الاختبارات، السجل `--check`، jscpd، knip، الحدود، الأمان، Playwright | P0-03 → P0-12 |
| P0-14 | البنية التحتية كـ كود | Terraform لبيئة staging (ECS Fargate، RDS، Valkey، S3) — مكتوبة دون تطبيق | P0-12 |
| P0-15 | بوابة المرحلة | `docs/gates/phase-0.md` بنتائج الفئات الخمس | الكل |

## 4. القرارات التي ستُسجّل كـ ADR

1. ADR-0001 · monorepo بـ pnpm + Turborepo.
2. ADR-0002 · TypeScript صارم بصيغة ESM، Node 22 LTS.
3. ADR-0003 · سجل الكود يُولَّد من الكود بـ ts-morph، لا يُكتب يدويًا.
4. ADR-0004 · قواعد التسمية والتعليق وفرضها بـ ESLint.
5. ADR-0005 · الترجمة بـ ICU عبر FormatJS، وخصائص CSS منطقية فقط.
6. ADR-0006 · Tailwind 4 + shadcn/ui ومتغيرات Figma كمصدر وحيد للألوان والخطوط.
7. ADR-0007 · لغة التوثيق: مستندات الفريق بالعربية، والكود والتعليقات بالإنجليزية.

## 5. المخاطر

| الخطر | التخفيف |
|---|---|
| بيئة العمل تُحذف بعد الجلسة | push بعد كل مهمة إلى فرع، ولا شيء مهم يبقى غير مدفوع |
| اختلاف المكوّنات عن Figma | مقارنة لقطات Playwright مع لقطات Figma لكل مكوّن بالاتجاهين |
| فحوص صارمة تبطئ العمل | الحدود تبدأ واقعية وتُشدّد في البوابة |
| staging يحتاج حساب AWS | Terraform تُكتب في P0-14، والنشر الفعلي عند توفر الحساب |

## 6. أسئلة مفتوحة

1. طريقة الدمج: PR لكل مهمة تراجعونه وتدمجونه، أم أدمج بنفسي بعد نجاح CI وتراجعون لاحقًا؟
2. حساب AWS: متاح الآن لنشر staging في المرحلة 0، أم ننقل النشر لبداية المرحلة 1؟
