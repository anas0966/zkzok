# P6-01 · أساس تطبيق الجوال

- **التاريخ:** 2027-01-02
- **المرحلة:** 6
- **الشاشات (Figma):** لا شاشة بعينها. الأساس الذي تقوم عليه 213–225: الألوان، وأنماط النص، والاتجاه، والإطار.
- **القرار:** ADR-0037

## المطلوب وشروط القبول

- [x] **التطبيق:** `apps/mobile` بـ Expo SDK 58 وexpo-router، يعمل على iOS وAndroid والويب من الكود نفسه. أول شاشة ترحيب حتى يصل الدخول (P6-02).
- [x] **الـ tokens من Figma:** `pnpm tokens` يكتب tokens التطبيق من ملف الويب نفسه، و`tokens:check` يفشل إن عُدّل يدويًا.
  - الألوان مطابقة لـ `tokens.css` في الوضعين.
  - الأحجام لكل لغة مطابقة لقيم rem.
- [x] **اللغة والاتجاه:** لغة الهاتف تختار العربية أو الإنجليزية (العربية افتراضيًا). العربية تعكس التخطيط، والنص يبدأ من بداية السطر.
- [x] **الوضعان:** الفاتح والداكن حسب الهاتف، وشريط الحالة يتبعه.
- [x] **مكوّنات أساسية:** `AppText` (نمط Figma ولون دلالي، والعناوين معلنة عناوين) و`Screen` (المنطقة الآمنة والخلفية والهوامش).
- [x] **الفحوص:** الأنواع، وESLint، والسجل، وjscpd، وknip، والحدود، وأحدث الإصدارات تشمل التطبيق.
- [x] **الاختبارات:**
  - Jest بتغطية ≥ 80%، داخلة في `pnpm test:coverage`.
  - Playwright على نسخة الويب، في مصفوفة المتصفحات.

## الموجود ويُعاد استخدامه

| الموجود                                                                                                | الاستعمال                                     |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `I18nProvider`، `useI18n`، `resolveLocale`، `getTextDirection`، `compareCatalogs`                      | الترجمة واختيار اللغة والاتجاه وتطابق الرسائل |
| `buildColorVariables`، `convertLineHeight`، `convertLetterSpacing`، `mapFontWeight`، `formatStyleSlug` | tokens التطبيق من الحسابات نفسها              |
| `expectNoAccessibilityViolations`، `readTestMatrix`                                                    | e2e نسخة الويب                                |
| أيقونة موقع المنصة (`apps/site/public/favicon.svg`)                                                    | أيقونة نسخة الويب بلون العلامة                |

## الجديد وعلاقاته

| الدالة / الملف                            | العمل                                                | العلاقات                                                 |
| ----------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| `readLanguageFontScale`                   | أحجام لغة وخطها بالبكسل                              | يستعملها `buildTypographyVariables` و`buildNativeTokens` |
| `readSpacingPixels`                       | قيم Spacing بالبكسل تحت بادئة                        | يستعملها `buildRadiusVariables` و`buildNativeTokens`     |
| `buildNativeTokens`                       | tokens التطبيق أرقامًا                                | ← `renderNativeTokensModule`                             |
| `renderNativeTokensModule`                | وحدة `tokens.ts`                                     | ← `runDesignTokensCli`                                   |
| `resolveDeviceLocale`                     | لغة التطبيق من لغات الهاتف                           | → `resolveLocale`                                        |
| `applyLayoutDirection`                    | اتجاه التخطيط الأصلي، وهل يلزم إعادة تشغيل           | → `getTextDirection`                                     |
| `convertTokenTextStyle`، `buildTextStyle` | نمط نص بلغة (حجم العربية، بلا تباعد أحرف في العربية) | ← `ThemeProvider`                                        |
| `ThemeProvider`، `useTheme`               | الألوان والأنماط للوضع واللغة                        | → `useI18n`                                              |
| `AppProviders`                            | المنطقة الآمنة واللغة والسمة وشريط الحالة            | → `I18nProvider`، `ThemeProvider`                        |
| `AppText`، `Screen`                       | المكوّنان الأساسيان                                   | → `useTheme`                                             |
| `RootLayout`، `WelcomeScreen`             | المسار الجذر وأول شاشة                               | → `AppProviders`                                         |
| `fetchNpmReleases` (توسيع)                | يتجاهل deprecated وما فوق `latest`                   | ADR-0010                                                 |
| `findDependencyException` (جديد)          | استثناء لملف واحد قبل الاستثناء العام                | ← `checkDependencyFreshness`                             |

## المخاطر وحالات الحافة

- **نسختان من React:** تُكسر الـ hooks. الحل في Metro وJest، وفحص أن الحزمة المبنية فيها 19.3.0 وحدها.
- **الاتجاه:** React Native يعكس التخطيط من التشغيل التالي. `applyLayoutDirection` يقول إن كان يلزم ذلك.
- **الخطوط:** لا يُطلب خط غير محمَّل (تحذير iOS). خط النظام حتى P6-03.
- **بلا أسرار:** لا شيء في `app.json` أو الكود سوى معرّف التطبيق ومخططه.

## الاختبارات

- **Jest (15، تغطية الفروع 100%):**
  - `theme.test.tsx`: أحجام اللغتين، وتباعد العربية، وارتفاع السطر، والوضع الثابت ووضع الهاتف، والرفض خارج المزوّد.
  - `i18n.test.ts`: تطابق الرسائل، واختيار اللغة، والاتجاه على الهاتف والويب.
  - `welcome.test.tsx`: الشاشة باللغتين والوضعين.
  - `layout.test.tsx`: المسار الجذر بـ expo-router، عربيًا معكوسًا وإنجليزيًا.
- **design-tokens (14):** tokens التطبيق مطابقة للـ CSS، و`--check` يكشف تعديلها يدويًا.
- **dependency-freshness (20):** تجاهل deprecated وما فوق `latest`، والاستثناء المقيد بملف.
- **e2e:** `apps/mobile/e2e/mobile.e2e.ts`: اللغة و`dir` ولون العنوان وفحص الوصول وخلو الـ console من الأخطاء.
