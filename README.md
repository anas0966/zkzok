# zkzok

منصة تجارة إلكترونية متعددة المتاجر. ابدأ بـ [CLAUDE.md](CLAUDE.md) و [docs/status.md](docs/status.md).

## التشغيل محليًا

المتطلبات: Node 26 LTS (`.nvmrc`)، pnpm 12 (`npm install -g pnpm@12.26.0`)، Docker.

```bash
pnpm install        # الحزم وخطافات git
pnpm dev:up         # ينسخ .env.example إلى .env (أول مرة) ويشغّل الخدمات وينتظر جاهزيتها
pnpm dev:verify     # يتحقق من كل خدمة فعليًا
```

| الخدمة                        | العنوان                                          |
| ----------------------------- | ------------------------------------------------ |
| PostgreSQL 19                 | `127.0.0.1:5432` — قاعدتا `zkzok` و `zkzok_test` |
| Valkey (متوافق مع Redis)      | `127.0.0.1:6379`                                 |
| Meilisearch                   | http://127.0.0.1:7700                            |
| Mailpit (البريد المرسل محليًا) | http://127.0.0.1:8025                            |

أدوار قاعدة البيانات: `zkzok_owner` للـ migrations، و`zkzok_app` للتطبيقات (لا يتجاوز RLS ولا ينشئ جداول).

| الأمر            | الغرض                                  |
| ---------------- | -------------------------------------- |
| `pnpm dev:down`  | إيقاف الخدمات مع الإبقاء على البيانات  |
| `pnpm dev:reset` | حذف كل البيانات وإعادة البناء من الصفر |
| `pnpm check`     | كل الفحوص قبل أي commit                |

## التطبيقات

```bash
pnpm --filter @zkzok/api dev      # الـ API على http://127.0.0.1:3000 (يقرأ .env)
pnpm --filter @zkzok/admin dev    # لوحة التاجر على http://127.0.0.1:4320 (/api يمر إلى الـ API)
pnpm --filter @zkzok/ui gallery   # معرض المكوّنات على http://127.0.0.1:4310
```

صحة الـ API: `/health/live` (العملية حيّة)، و`/health/ready` (PostgreSQL و Valkey يجيبان).

صورة الـ API:

```bash
docker build -f apps/api/Dockerfile -t zkzok-api .
```

## CI (GitHub Actions)

`.github/workflows/ci.yml` على كل push إلى `main` و`phase-*` وعلى كل pull request:

| المهمة    | المحتوى                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| Checks    | نفس `pnpm check`: الأنواع، ESLint، التنسيق، actionlint، الاختبارات بخدمات حقيقية، السجل، jscpd، الحدود، knip، `deps:fresh` |
| Security  | gitleaks (الملفات والتاريخ)، Semgrep، `pnpm audit`، OSV-Scanner                                                            |
| E2E       | Chromium على كل push؛ المتصفحات الخمسة على `main` وليلًا وعند الطلب                                                         |
| Visual    | مقارنة اللقطات المرجعية لـ CI                                                                                              |
| API image | بناء صورة الـ API وانتظار `healthy`                                                                                        |

اللقطات المرجعية:

- **`__screenshots__/ci/`:** تُنشأ وتُحفظ من CI.
- **`__screenshots__/local/`:** لكل جهاز، ولا تدخل git. أنشئها أول مرة بـ `pnpm test:visual:update`.
- **تغيير مقصود في الواجهة:** احذف اللقطة من `ci/`، أو شغّل الـ workflow يدويًا بخيار `update_snapshots`.
