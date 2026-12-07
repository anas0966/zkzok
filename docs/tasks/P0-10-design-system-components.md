# P0-10 · مكوّنات نظام التصميم

- **التاريخ:** 2026-12-07
- **المرحلة:** 0
- **الشاشات (Figma):** صفحة Design System — 17 مكوّنًا بخيارات (component sets)، 10 مكوّنات مركّبة، 79 أيقونة.

## ما في Figma

| المكوّن                        | الخصائص (variants)                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| Button                        | Variant: Default، Secondary، Outline، Ghost، Destructive، AI، Brand · State · أيقونة اختيارية   |
| Icon Button                   | Variant: Default، Outline، Ghost، AI · Size: sm، md، lg                                         |
| Badge                         | Variant: Default، Secondary، Outline، Success، Warning، Destructive، Info، AI · أيقونة اختيارية |
| Avatar                        | Size: sm، md، lg · Initials                                                                     |
| Checkbox                      | Checked: Off، On، Indeterminate · Disabled · Label                                              |
| Radio                         | Checked · Disabled · Label                                                                      |
| Switch                        | Checked · Disabled                                                                              |
| Input                         | Label، Value، Helper، أيقونة · State: Default، Focus، Error، Disabled                           |
| Textarea                      | Label، Placeholder · Focus                                                                      |
| Select                        | Value · Focus، Disabled                                                                         |
| Dropdown item / Dropdown menu | Label، Shortcut، أيقونة · Destructive                                                           |
| Alert                         | Variant: Default، Info، Success، Warning، Destructive، AI · Title، Description، أيقونة          |
| Toast                         | Variant: Success، Error، Info، Loading · Action اختياري                                         |
| Tab item / Tabs               | Active، Inactive                                                                                |
| Sidebar item                  | Label، أيقونة، Count · Default، Hover، Active                                                   |
| Skeleton                      | Shape: Line، Circle، Block                                                                      |
| Table cell                    | Header، Cell                                                                                    |
| مركّبة                         | Card، KPI card، Empty state، Dialog، Data table، Sidebar، Tooltip، Progress                     |

خاصية **Direction (LTR/RTL)** في Figma لا تصبح prop في الكود: الاتجاه يأتي من `dir` على الصفحة، والمكوّنات تستخدم خصائص CSS المنطقية فتنقلب وحدها.

## القرارات

- **مكتبة الأساس:** مكوّنات بأسلوب shadcn/ui (كود داخل المستودع لا حزمة)، فوق **Radix UI** للسلوك والوصول (لوحة المفاتيح، ARIA، إدارة التركيز)، و **class-variance-authority** للخيارات، و **tailwind-merge** لدمج الأصناف.
- **الأيقونات:**
  - **lucide-react** (نفس أسلوب أيقونات Figma).
  - مكوّن `Icon` يأخذ اسم الأيقونة كما هو في Figma (`arrowR`، `ccheck`…)، فالأسماء موحّدة بين التصميم والكود.
  - الأيقونات الاتجاهية (`arrowL`، `arrowR`، `left`، `right`، `undo`، `logout`، `send`) تنقلب تلقائيًا في RTL.
- **الخطوط:** تُستضاف ذاتيًا عبر Fontsource: Inter Variable و Noto Sans Arabic Variable. لا طلبات لـ Google Fonts، أفضل للأداء والخصوصية.
- **النطاق:**
  - **داخل P0-10:** الـ 17 مكوّنًا، ومعها Card و Dialog و Dropdown menu و Tabs و Tooltip و Progress و Empty state و Table.
  - **مؤجّل:** KPI card و Data table و Sidebar الكامل مكوّنات تطبيق، تأتي مع شاشاتها في المرحلة 1.

## المهام الفرعية

| #      | المحتوى                                                                                     |
| ------ | ------------------------------------------------------------------------------------------- |
| P0-10a | إعداد الحزمة: React 19، Tailwind 4، الخطوط، `cn()`، مكوّن `Icon` وخريطة الأيقونات الـ 79     |
| P0-10b | عناصر النماذج: Button، Icon Button، Input، Textarea، Select، Checkbox، Radio، Switch        |
| P0-10c | العرض والتنبيه: Badge، Avatar، Alert، Toast، Skeleton، Progress، Tooltip                    |
| P0-10d | التنقل والطبقات: Tabs، Dropdown menu، Dialog، Sidebar item، Card، Table، Empty state        |
| P0-10e | معرض المكوّنات (Vite) واختبارات المصفوفة: الاتجاه، axe، لقطات مرجعية، ومقارنة بصرية مع Figma |

## الموجود ويُعاد استخدامه

| الملف                                       | كيف يُستخدم                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| `packages/ui/src/tokens/tokens.css` (P0-09) | كل الألوان والخطوط وأنماط النص، ولا ألوان hex في المكوّنات                       |
| `@zkzok/testing` (P0-07)                    | `expectDocumentDirection`, `expectNoAccessibilityViolations` في اختبارات المعرض |
| `playwright.config.ts` (P0-07)              | مصفوفة المتصفحات واللغات والمظهر                                                |

فحص السجل (58 دالة): لا مكوّنات واجهة ولا دوال أصناف CSS. `formatStyleSlug` في design-tokens خاصة بأسماء Figma ولا تُستخدم هنا.

## المخاطر وحالات الحافة

- **قاعدة التسمية:** مكوّنات React بـ PascalCase مسموحة أصلًا (ADR-0004)، والـ hooks تبدأ بـ `use`.
- **الأصناف الاتجاهية:** أصناف مثل `ml-*` و `left-*` ممنوعة. يُضاف فحص في ESLint يرفض الأصناف الاتجاهية الفيزيائية داخل `className`.
- **المقارنة البصرية مع Figma:** تتم يدويًا على عينة من المكوّنات بلقطات من الطرفين. اللقطات المرجعية في Playwright تمنع الانحراف لاحقًا.

## الاختبارات

- **Vitest + Testing Library (jsdom):**
  - السلوك: الضغط، التعطيل، `aria-invalid` للخطأ، Indeterminate، فتح Dialog وإغلاقه بـ Esc.
  - صنف الانقلاب في RTL لكل أيقونة اتجاهية.
- **Playwright على المعرض بالمصفوفة:**
  - `lang` و `dir`.
  - axe بلا مخالفات حرجة.
  - لقطة مرجعية لكل قسم، بالوضعين واللغتين.
