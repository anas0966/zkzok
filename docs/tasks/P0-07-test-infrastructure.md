# P0-07 · بنية الاختبارات

- **التاريخ:** 2026-12-07
- **المرحلة:** 0
- **الشاشات (Figma):** لا يوجد (البنية تُختبر بصفحة تجريبية؛ الشاشات الحقيقية من P0-10 و P0-12)

## المطلوب وشروط القبول

- [ ] **Vitest على مستوى المستودع:** إعداد جذري يجمع اختبارات كل الحزم (`test.projects`)، مع تغطية v8 وحدود: 80% للأسطر والدوال والفروع. الحزم المالية والصلاحيات ترفع الحد إلى 100% في إعدادها لاحقًا.
- [ ] **Playwright بمصفوفة التوافق** من خطة العمل:
  - المتصفحات: Chromium، WebKit (Safari)، Firefox، وجوال (Pixel 7 و iPhone 15).
  - الاتجاه واللغة: `ar` (RTL) و `en` (LTR).
  - المظهر: فاتح وداكن.
  - المجموع 20 مشروعًا (5 × 2 × 2)، تُسمّى `<browser>-<locale>-<scheme>`.
  - محليًا تعمل مشاريع Chromium فقط (المتصفح المثبت)، و CI يشغّل المصفوفة كاملة.
- [ ] **حزمة `packages/testing`** فيها أدوات مشتركة لكل اختبارات الواجهة، لكي لا تتكرر في كل تطبيق:
  - `expectNoAccessibilityViolations(page)`: فحص axe بمعايير WCAG 2.1 AA، ويفشل على المخالفات الحرجة والجدية.
  - `expectDocumentDirection(page, locale)`: يتحقق أن `<html>` يحمل `lang` و`dir` الصحيحين.
  - `readTestMatrix(project)`: يقرأ اللغة والاتجاه والمظهر من اسم المشروع.
- [ ] **صفحة تجريبية** (`packages/testing/harness/`) واختبار دخان يمر على كل المصفوفة، للتأكد أن البنية تعمل قبل وجود التطبيقات.
- [ ] أوامر: `pnpm test` (Vitest)، `pnpm test:e2e` (Playwright)، `pnpm test:coverage`.

## الموجود ويُعاد استخدامه

| الدالة / الملف                           | الوحدة   | كيف يُستخدم                                             |
| ---------------------------------------- | -------- | ------------------------------------------------------ |
| `tools/registry/vitest.config.ts`        | registry | يصبح مشروعًا ضمن الإعداد الجذري                         |
| Playwright 1.63 و Chromium في بيئة العمل | —        | نثبّت `@playwright/test@1.63.0` ليستخدم المتصفح الموجود |

فحص السجل (`registry.json`): لا توجد دوال اختبار أو اتجاه أو وصول. الأسماء الجديدة لا تتشابه مع الموجود.

## الجديد

| الدالة                            | الملف                                | الوصف                                                      | تستدعي                          |
| --------------------------------- | ------------------------------------ | ---------------------------------------------------------- | ------------------------------- |
| `readTestMatrix`                  | `packages/testing/src/matrix.ts`     | يحوّل اسم المشروع إلى `{browser, locale, dir, colorScheme}` | —                               |
| `buildTestMatrixProjects`         | `packages/testing/src/matrix.ts`     | يولّد مشاريع Playwright للمصفوفة                            | `readTestMatrix` (عكسيًا: الاسم) |
| `expectDocumentDirection`         | `packages/testing/src/assertions.ts` | يتحقق من `lang` و`dir`                                     | `readTestMatrix`                |
| `expectNoAccessibilityViolations` | `packages/testing/src/assertions.ts` | فحص axe                                                    | —                               |

## المخاطر وحالات الحافة

- WebKit و Firefox غير مثبتين في بيئة العمل؛ الاعتماد على CI لهما.
- axe قد يبلّغ عن مخالفات "متوسطة" كثيرة في البداية؛ الحد الأدنى للفشل: حرجة وجدية، والباقي يظهر في التقرير.

## الاختبارات

- اختبارات Vitest لـ `readTestMatrix` و `buildTestMatrixProjects` (كل الأسماء، اسم غير صالح).
- اختبار Playwright دخاني على الصفحة التجريبية بالمصفوفة.
- صفحة فيها مخالفة وصول مقصودة (زر بلا اسم) يجب أن تُفشل `expectNoAccessibilityViolations`.
