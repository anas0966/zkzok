# ADR-0002 · TypeScript صارم بصيغة ESM على Node 22

- **التاريخ:** 2026-12-07
- **الحالة:** معتمد، وبند Node فيه مستبدل بـ [ADR-0009](0009-node-26-lts.md) (Node 26 LTS)

## السياق

لغة واحدة لكل الأجزاء (المستند المعماري). أحدث إصدار من TypeScript هو 7.0، لكن `typescript-eslint` يدعم حتى `<6.1`.

## القرار

- TypeScript **5.9.3** مثبّت في الجذر، مع `strict` و`noUncheckedIndexedAccess` و`exactOptionalPropertyTypes` و`verbatimModuleSyntax`.
- ESM فقط (`"type": "module"`، `module: NodeNext`).
- ~~Node 22 LTS~~ → Node 26 LTS، انظر ADR-0009.

## البدائل التي رُفضت

- TypeScript 7: يكسر `typescript-eslint` الذي نحتاجه لفرض التسمية والتعليقات.

## العواقب

نراجع الترقية إلى TypeScript 7 عندما يدعمها `typescript-eslint`.
