# P0-09 · متغيرات التصميم من Figma

- **التاريخ:** 2026-12-07
- **المرحلة:** 0
- **المصدر:** ملف Figma `nu8i5rDJVRnMuyv0UzYATe` (مجموعات المتغيرات وأنماط النص والظلال)

## ما في Figma (مُصدَّر في 2026-12-07)

| المجموعة   | الأوضاع          | المحتوى                                                                                             |
| ---------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| Primitives | Value            | 51 لونًا (zinc، red، green، amber، blue، violet، teal)                                               |
| Color      | Light / Dark     | 39 لونًا دلاليًا، كلها aliases على Primitives (background، primary، destructive، brand، ai…)          |
| Spacing    | Value            | 14 مسافة (0–64px بخطوة 4، تطابق مقياس Tailwind) و 7 أنصاف أقطار (0، 6، 8، 10، 12، 16، 9999)         |
| Typography | English / Arabic | الخط (Inter / Noto Sans Arabic)، الاتجاه، 10 أحجام (العربية أكبر بـ 1px في xs و sm و base)، 4 أوزان |
| أنماط النص | —                | 17 نمطًا: Heading H1–H5، Body، Label، Overline، Display                                              |
| الظلال     | —                | Shadow xs / md / lg                                                                                 |

## المطلوب وشروط القبول

- [ ] لقطة التصدير تُحفظ كما هي في `packages/ui/src/tokens/figma-export.json`، فيكون مصدر الحقيقة في المستودع ويُرى أي تغيير في Figma كـ diff.
- [ ] أداة `pnpm tokens` تولّد `packages/ui/src/tokens/tokens.css` من اللقطة:
  - متغيرات CSS للألوان الدلالية: الفاتح في `:root`، والداكن في `[data-theme="dark"]`.
  - ربط Tailwind 4 عبر `@theme inline` (`bg-background`، `text-muted-foreground`، `rounded-lg`، `shadow-md`…).
  - الخط والأحجام تتبدل بـ `:lang(ar)` (Noto Sans Arabic وأحجام Arabic من Figma).
  - كل نمط نص يصبح utility (`text-heading-h1`، `text-body-default`…) بنفس الحجم والوزن وارتفاع السطر.
  - **التباعد بين الحروف صفر في العربية دائمًا،** لأن تباعد الحروف يقطع اتصالها. Figma يضع تباعدًا سالبًا للعناوين الإنجليزية.
- [ ] وضع `--check` يفشل إن كان `tokens.css` لا يطابق اللقطة (لـ CI).
- [ ] **فحص التباين:** كل زوج نص/خلفية دلالي يُحسب تباينه بمعادلة WCAG في الوضعين، والأداة تفشل إن نزل عن 4.5:1 للنص العادي.
  - الأزواج: foreground/background، muted-foreground على background و muted، و X-foreground على X لكل من primary و secondary و destructive و brand.
  - الألوان الحالة (success و warning و info و ai) على subtle الخاصة بها.

## الموجود ويُعاد استخدامه

| الدالة / الملف                                            | كيف يُستخدم                                                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/registry/src/cli.ts` → `findOutdatedRegistryFiles` | نفس فكرة `--check`. لا نعيد استخدام الدالة لأنها خاصة بمجلد السجل؛ نكتب مقارنة ملف واحد. سنراجع في P0-15 إن ظهر تكرار يستحق دالة مشتركة. |

فحص السجل (36 دالة): لا يوجد ما يتعلق بالألوان أو الخطوط أو CSS.

## الجديد (`tools/design-tokens`)

| الدالة                     | الوصف                                  | تستدعي                                                      |
| -------------------------- | -------------------------------------- | ----------------------------------------------------------- |
| `parseFigmaExport`         | يتحقق من بنية اللقطة ويرجعها بأنواع    | —                                                           |
| `resolveVariableValue`     | يتبع سلسلة الـ aliases حتى القيمة      | —                                                           |
| `buildColorVariables`      | يبني متغيرات الألوان للوضعين           | `resolveVariableValue`                                      |
| `buildTypographyVariables` | يبني الخط والأحجام لكل لغة             | —                                                           |
| `buildTextStyleUtilities`  | يحوّل أنماط النص إلى `@utility`         | `convertLineHeight`, `convertLetterSpacing`                 |
| `buildShadowVariables`     | يحوّل أنماط الظلال إلى قيم `box-shadow` | —                                                           |
| `calculateContrastRatio`   | معادلة WCAG للتباين بين لونين          | —                                                           |
| `checkContrastPairs`       | يفحص الأزواج الدلالية في الوضعين       | `calculateContrastRatio`                                    |
| `renderTokensCss`          | يجمع كل ما سبق في ملف CSS واحد         | كل `build*`                                                 |
| `runDesignTokensCli`       | توليد أو `--check`                     | `parseFigmaExport`, `renderTokensCss`, `checkContrastPairs` |

## المخاطر وحالات الحافة

- **التحميل الفعلي لملفات الخطوط** (Inter و Noto Sans Arabic) في P0-10 مع المكوّنات. هنا نحدد أسماء الخطوط وبدائلها فقط.
- **الوضع الداكن:** يحدده التطبيق بإضافة `data-theme` على `<html>`، وخيار "حسب النظام" يُترجم إلى قيمة فعلية في JavaScript. هذا يبقي CSS بسيطًا ويطابق إعداد "المظهر" في شاشة الإعدادات الشخصية.
- **تغيير في Figma:** يمر بإعادة التصدير ثم `pnpm tokens`، ويظهر في الـ diff. لا يُعدَّل `tokens.css` يدويًا.

## الاختبارات

- **وحدة:**
  - تتبّع alias متداخل.
  - تحويل ارتفاع السطر والتباعد (PERCENT و PIXELS).
  - معادلة التباين: أبيض/أسود = 21، ولون مع نفسه = 1.
- **لقطة كاملة:**
  - التوليد ينتج القيم المتوقعة لعينة: `--background` فاتح = `#ffffff` وداكن = `#09090b`، و`text-heading-h1`.
  - التباعد صفر تحت `:lang(ar)`.
- **التباين:** كل الأزواج الحالية تنجح، وزوج مصطنع ضعيف يفشل.
- **وضع `--check`:** يفشل بعد تعديل يدوي لـ `tokens.css`.
