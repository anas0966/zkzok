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

## P0-10c · العرض والتنبيه

### المواصفات من Figma

| المكوّن   | المواصفات                                                                                                                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Badge    | حشوة 2/8، فراغ 4، زوايا `radius/sm` (6px)، نص Label/Small، أيقونة 12px اختيارية في البداية. الألوان لكل نمط: خلفية `*-subtle` ونص اللون وإطار `*-border`                                             |
| Avatar   | sm 24 · md 32 · lg 40، دائري، خلفية `muted`، الأحرف Label/Small (Label/Default للكبير)                                                                                                               |
| Alert    | عرض كامل، حشوة 16، فراغ 12، زوايا `radius/lg`، إطار 1px. عنوان Body/Semibold ووصف Body/Default. الأيقونات: Default/Info → `info`، Success → `ccheck`، Warning/Destructive → `alert`، AI → `sparkles` |
| Toast    | 360px، حشوة 16، فراغ 12، `radius/lg`، خلفية `popover`، إطار `border`، ظل lg. عنوان Body/Semibold ووصف Body/Small باهت. زر إجراء 28px بإطار `input`. Success/Error/Info/Loading                       |
| Tooltip  | حشوة 6/12، `radius/md`، خلفية `primary`، نص Body/Small بلون `primary-foreground`                                                                                                                     |
| Skeleton | Line 12px بزوايا sm · Circle دائري · Block بزوايا lg؛ اللون `skeleton`                                                                                                                               |
| Progress | ارتفاع 8، دائري، المسار `muted` والمؤشر `primary`                                                                                                                                                    |

### القرارات

- **لا تكرار للألوان الدلالية:** Badge و Alert يستخدمان نفس الأنماط (success، warning، destructive، info، ai). تُجمع في ثابت واحد `STATUS_TONE_CLASSES` في `lib/tones.ts` ويستخدمه الاثنان.
- **Radix للسلوك:** Avatar (صورة مع بديل الأحرف عند فشل التحميل)، Toast (المنطقة الحية، السحب للإغلاق، المهلة)، Tooltip (التأخير، Esc، الموضع)، Progress (`role="progressbar"` و`aria-valuenow`).
- **Progress في RTL:** المؤشر يُرسم بالعرض (`inline-size`) لا بـ `translateX`، فيمتلئ من بداية السطر في الاتجاهين دون صنف خاص.
- **Toast Loading:** الأيقونة تدور فقط مع `motion-safe`، احترامًا لإعداد تقليل الحركة.
- **النصوص:** لا نص ثابت داخل المكوّنات (قاعدة i18n). زر إغلاق Toast يأخذ `closeLabel` من المستدعي.
- **Skeleton:** `aria-hidden` لأنه زخرفي؛ الحاوية هي التي تعلن `aria-busy`.
- **مؤجّل:** واجهة استدعاء Toast برمجيًا (`toast(...)` مع طابور) تأتي مع أول تطبيق يحتاجها في P0-12. هنا المكوّنات فقط.

### فحص السجل (80 دالة)

لا مكوّنات عرض ولا خرائط ألوان دلالية. `BUTTON_VARIANT_CLASSES` خاص بالأزرار (خلفيات صلبة) ولا يصلح للأنماط الهادئة، فلا يُعاد استخدامه هنا. `mergeClassNames` و `Icon` يُستخدمان كما هما.

### الاختبارات

- Badge: كل نمط بألوانه، والأيقونة زخرفية.
- Avatar: الأحرف عند غياب الصورة، والمقاس.
- Alert: `role="alert"` للنمط Destructive و`role="status"` لغيره، والأيقونة الافتراضية لكل نمط.
- Toast: يظهر العنوان والوصف، والإغلاق باسمه، وزر الإجراء يستدعي الدالة.
- Tooltip: يظهر عند التركيز بلوحة المفاتيح.
- Skeleton: الشكل و`aria-hidden`.
- Progress: `aria-valuenow`، وعرض المؤشر، وحصر القيمة بين 0 و100.

## P0-10d · التنقل والحاويات

### المواصفات من Figma

| المكوّن        | المواصفات                                                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabs          | الحاوية: خلفية `muted`، حشوة 2، زوايا `radius/lg`. العنصر: حشوة 4/12، زوايا sm، Label/Default. النشط: خلفية `background` وظل xs ونص `foreground`؛ غير النشط نص `muted-foreground`        |
| Dropdown menu | الحاوية 236px، حشوة 4، فراغ 2، زوايا lg، خلفية `popover`، إطار `border`، ظل md، فاصل 1px `border`                                                                                        |
| Dropdown item | ارتفاع 32، حشوة 6/8، فراغ 8، زوايا sm، Body/Default؛ التمرير `accent`؛ Destructive بلون `destructive`؛ اختصار اختياري Body/Small باهت في النهاية                                         |
| Dialog        | 480px، زوايا xl، خلفية `popover`، إطار، ظل lg. الرأس حشوة 24 (السفلية 8): عنوان Heading/H5 ووصف Body/Default باهت وزر إغلاق `x`. المحتوى 16/24. التذييل كتذييل Card. الغطاء أسود 50%     |
| Sidebar item  | 240×32، حشوة 0/8، فراغ 8، زوايا sm. Default شفاف، Hover و Active خلفية `sidebar-accent`. النشط Body/Medium `foreground`، غيره Body/Default `secondary-foreground`. عدّاد Label/Small باهت |
| Card          | زوايا xl، خلفية `card`، إطار، ظل xs. الرأس حشوة 24 بلا سفلية، فراغ 4: عنوان H5 ووصف. المحتوى حشوة 24. التذييل: `muted` 40%، خط علوي، حشوة 16/24، فراغ 8، الأزرار في النهاية              |
| Table cell    | الرأس 40px، خلفية `muted` 50%، Label/Default باهت. الخلية 52px، Body/Default. حشوة أفقية 16 وخط سفلي `border`. الحاوية زوايا lg وإطار                                                    |
| Empty state   | 420px، حشوة 40/32، فراغ 12، زوايا xl، إطار متقطع، محاذاة وسط. دائرة أيقونة 48 `muted` بأيقونة 20. عنوان H5، وصف Body/Default باهت، وأزرار اختيارية                                       |

### القرارات

- **لا تكرار بين الأسطح:** Card و Dialog و Empty state تشترك في أصناف العنوان والوصف، و Card و Dialog في التذييل. تُجمع في `lib/surfaces.ts` (`SURFACE_TITLE_CLASSES`، `SURFACE_DESCRIPTION_CLASSES`، `SURFACE_FOOTER_CLASSES`).
- **Radix للسلوك:** Tabs (الأسهم تتبع الاتجاه)، Dropdown menu (لوحة المفاتيح، Esc، الموضع)، Dialog (حبس التركيز، Esc، إرجاع التركيز، `aria-labelledby` للعنوان).
- **Sidebar item:** رابط في الغالب، فيدعم `asChild` مع `Slot.Slottable` ليُلفّ رابط الموجّه (router) دون فقد الأيقونة والعدّاد. النشط يحمل `aria-current="page"`.
- **Table:** مكوّنات بنيوية فقط (Table، TableHeader، TableBody، TableRow، TableHead، TableCell) بمحاذاة `text-start`. الفرز والصفحات في Data table مؤجّلة للمرحلة 1 كما تقرّر.
- **النصوص:** زر إغلاق Dialog يأخذ `closeLabel` من المستدعي.
- **انحراف مؤقت عن قاعدة الألوان:** غطاء Dialog أسود 50% كما في وصف Figma، ولا متغير له في Figma. يُستخدم `bg-black/50` الآن، ويُضاف متغير `overlay` إلى Figma ثم يُعاد توليد `tokens.css` (ملاحظة مفتوحة في الحالة).

### فحص السجل (90 دالة)

`IconButton` لزر إغلاق Dialog، و`getButtonClasses` غير مطلوبة (الأزرار يمرّرها المستدعي)، و`Icon` و`mergeClassNames` كما هي. لا مكوّنات تنقل أو أسطح سابقة.

### الاختبارات

- Tabs: التبديل بالنقر وبالأسهم، و`aria-selected`، وأصناف النشط.
- Dropdown: الفتح بالزر، وتنفيذ العنصر، والاختصار، ونمط Destructive.
- Dialog: الفتح، والعنوان اسمًا للحوار، والإغلاق بـ Esc وبالزر المسمّى، والتذييل.
- Sidebar item: `aria-current` للنشط، والعدّاد، و`asChild` يحتفظ بالأيقونة.
- Card و Empty state: العنوان والوصف والتذييل/الأزرار.
- Table: الأدوار (table، columnheader، cell) ومحاذاة `text-start`.

## P0-10e · معرض المكوّنات واختبارات المصفوفة

### الهدف

صفحة واحدة تعرض كل مكوّنات P0-10 بكل أنماطها، تعمل بالعربية والإنجليزية وبالوضعين، وتُختبر في Playwright على مصفوفة P0-07 (5 متصفحات × لغتين × وضعين). هذا ما لا تقدر عليه اختبارات jsdom: الاتجاه الفعلي على الشاشة، الألوان، الخطوط، والوصول على الصفحة كاملة.

### القرارات

- **المعرض:** `packages/ui/gallery/` بـ Vite و `@tailwindcss/vite` (نفس `styles.css` التي تستوردها التطبيقات). ليس جزءًا من الحزمة المنشورة، ولا يدخل السجل (السجل يقرأ `src/` فقط).
- **اللغة والمظهر من الرابط والمتصفح:**
  - `?locale=ar|en` يضبط `lang` و`dir` على `<html>`، ويغلّف الصفحة بـ `Direction.Provider` من Radix.
  - `data-theme` يتبع `prefers-color-scheme`، فمشروع Playwright المظلم يفتح المعرض مظلمًا دون معامل إضافي.
- **النصوص:** لا نص ثابت داخل المكوّنات. نصوص المعرض في `gallery/copy.ts` بقاموسين ar/en، مؤقتًا حتى تأتي `packages/i18n` في P0-11.
- **التشغيل:** `webServer` في `playwright.config.ts` يبني المعرض ويشغّل `vite preview` على المنفذ 4310 (127.0.0.1 فقط)، فالاختبار يعمل على نفس الملفات التي تُنشر.
- **اللقطات المرجعية:**
  - لكل قسم لقطة، على Chromium فقط (4 مشاريع: لغتان × وضعان).
  - المتصفحات الأخرى في CI تفحص الاتجاه والوصول والسلوك دون لقطات، لأن رسم الخطوط يختلف بين المحرّكات فتصبح اللقطات ضجيجًا.
  - التسامح `maxDiffPixelRatio: 0.01` لفروق التنعيم بين الأجهزة.
- **فحوص الاتجاه الحقيقية على الشاشة (bounding boxes):**
  - Switch: المقبض يتحرك نحو نهاية السطر، أي لليسار بالعربية.
  - Progress: يمتلئ من بداية السطر.
  - Input بأيقونة: الأيقونة في بداية السطر.
  - Toast: يظهر في زاوية نهاية السطر.
  - Dialog: في المنتصف.
  - الأيقونات الاتجاهية معكوسة بالعربية.
- **المقارنة البصرية مع Figma:**
  - لقطات Figma للمكوّنات تُقارن يدويًا بلقطات المعرض على عينة: Button، Input، Badge، Alert، Card، Dialog.
  - تحتاج Figma MCP متاحًا. إن لم يكن متاحًا تُسجَّل كبند مفتوح في بوابة المرحلة ولا تُعلَن منجزة.

### فحص السجل (114 دالة)

يُعاد استخدام `readTestMatrix` و `expectDocumentDirection` و `expectNoAccessibilityViolations` من `@zkzok/testing`، ولا دوال جديدة في `src/`. المعرض مكوّنات عرض داخلية.

### الاختبارات (`packages/ui/e2e/gallery.e2e.ts`)

1. لكل مشروع في المصفوفة: `lang`/`dir` صحيحان، `data-theme` يطابق المظهر، وaxe بلا مخالفات حرجة أو جدية.
2. فحوص الاتجاه أعلاه بالمواضع الفعلية.
3. السلوك عبر المتصفح: فتح Dialog وإغلاقه بـ Esc مع رجوع التركيز، والتنقل في Dropdown بالأسهم، وظهور Tooltip بالتركيز.
4. اللقطات المرجعية (Chromium).

### المخاطر

- اختلاف رسم الخطوط بين حاوية العمل و CI قد يكسر اللقطات. العلاج: التسامح أعلاه، وإن لزم تُولَّد اللقطات في CI وتُرفع.

### النتيجة (2026-12-07)

- **المعرض:** `pnpm --filter @zkzok/ui gallery` (تطوير)، ويُبنى ويُشغَّل تلقائيًا في `pnpm test:e2e`.
- **المصفوفة محليًا (Chromium × لغتين × وضعين):** 36 اختبارًا ناجحًا، مستقرة في 3 تشغيلات متتالية. axe بلا مخالفات حرجة أو جدية في الأربعة، والصفحة مفتوحة والحوار مفتوح.
- **16 لقطة مرجعية** في `packages/ui/e2e/__screenshots__/`، راجعتُها بالعين.
- **أخطاء كشفها المعرض ولم تكشفها jsdom (أُصلحت):**
  - تذييل Card لا يلتصق بالأسفل حين تتمدد البطاقة في الشبكة. الحل: `mt-auto`.
  - Tooltip لا يظهر حين ينقل التركيز زرًا خارج الشاشة إلى داخلها. هذا سلوك Radix: يغلق التلميح عند التمرير. وُثّق في TSDoc مع قاعدة: لا معلومة ضرورية في تلميح فقط.
- **المقارنة مع Figma** (أقسام Button و Feedback & navigation و Patterns مقابل لقطات المعرض):
  - **مطابق:** ألوان الأزرار وأنماطها والمعطّل بـ 50%، Badge، Alert، Card بتذييله الباهت، Empty state، Table برأسه الباهت، Sidebar item بالعدّاد، Tabs، Tooltip، Progress، Skeleton.
  - **فرق مقصود:** Toast في الكود فيه زر إغلاق وليس في Figma. أُبقي لأن من يستخدم الفأرة لا يملك طريقة أخرى لإغلاقه قبل انتهاء المهلة. يُضاف إلى Figma.
  - **فرق مفتوح:** غطاء Dialog بلا متغير لون في Figma (ملاحظة P0-10d).
