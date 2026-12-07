# التتبّع: الشاشات ← المهام ← الاختبارات

كل شاشة Figma في نطاق مرحلة يجب أن يكون لها صف هنا قبل إغلاق بوابة المرحلة.

| الشاشة                                                                         | المرحلة | المهمة | المسار / المكوّن                                           | الاختبارات                                                  | الحالة |
| ------------------------------------------------------------------------------ | ------- | ------ | --------------------------------------------------------- | ----------------------------------------------------------- | ------ |
| Design System · Button، Icon Button                                            | 0       | P0-10b | `packages/ui/src/components/button.tsx`                   | `form-controls.test.tsx`، المعرض (e2e + لقطات)              | ✅     |
| Design System · Input، Textarea، Select، Checkbox، Radio، Switch               | 0       | P0-10b | `input.tsx`، `select.tsx`، `choice.tsx`، `form-field.tsx` | `form-controls.test.tsx`، المعرض                            | ✅     |
| Design System · Badge، Avatar، Alert، Toast، Tooltip، Skeleton، Progress       | 0       | P0-10c | `badge.tsx` … `progress.tsx`، `toast-queue.tsx`           | `display-feedback.test.tsx`، `toast-queue.test.tsx`، المعرض | ✅     |
| Design System · Tabs، Dropdown، Dialog، Sidebar item، Card، Empty state، Table | 0       | P0-10d | `tabs.tsx` … `table.tsx`                                  | `navigation-surfaces.test.tsx`، المعرض                      | ✅     |
| Design System · Foundations (ألوان، خطوط، ظلال)                                | 0       | P0-09  | `packages/ui/src/tokens/tokens.css`                       | `tokens:check`، تباين 34 زوجًا                               | ✅     |
| صدفة اللوحة (القائمة الجانبية، الرأس)                                          | 0       | P0-12  | `apps/admin/src/shell.tsx`                                | `admin.test.tsx`، `admin.e2e.ts` (المصفوفة)                 | ✅     |
