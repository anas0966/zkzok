# الحالة

- **المرحلة الحالية:** 0 · الأساس والقواعد
- **الفرع:** `phase-0`
- **آخر تحديث:** 2026-12-07

## المنجز

- P0-000 · تحليل المرحلة 0
- P0-01 · هيكل الـ monorepo (pnpm، Turborepo، TypeScript 5.9.3 صارم)
- P0-02 · `CLAUDE.md` وقوالب `docs/` و ADR-0001، 0002، 0007
- P0-03 · قواعد الكود: ESLint (TSDoc + أسماء بفعل) و Prettier، ADR-0004
- P0-04 · مولّد سجل الكود `tools/registry` (31 دالة، 7 اختبارات)، ADR-0003
- P0-06 · فحوص الأمان: gitleaks (خطاف pre-commit + التاريخ)، Semgrep بقواعد المشروع، `pnpm audit`، Renovate؛ `pnpm security`
- P0-05 · فحوص التكرار (jscpd: أي كتلة مكررة ≥10 أسطر تفشل)، knip، حدود الوحدات (dependency-cruiser)، `pnpm check`

## الجاري

- P0-07 · بنية الاختبارات (Playwright و axe)

## التالي

- P0-08 · بيئة التطوير المحلية (Docker Compose)

## ملاحظات مفتوحة

- OSV-Scanner محجوب في بيئة العمل (ghcr.io)، فيعمل في CI فقط؛ محليًا `pnpm audit`.
- Docker في بيئة العمل يحتاج تشغيل `dockerd` في بداية كل جلسة.

- الاستضافة: Docker الآن و AWS عند الإطلاق (ADR-0008). P0-14 (Terraform) مؤجّلة لما قبل الإطلاق.
- المستودع أُعيد إنشاؤه بنفس الاسم `anas0966/zkzok` ورُفع عليه كل الشغل (2026-12-07).
