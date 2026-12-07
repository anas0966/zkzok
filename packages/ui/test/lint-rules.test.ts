import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const eslint = new ESLint({ cwd: ROOT });

let sampleNumber = 0;

// Type-aware linting needs a real file in the project, so the sample is written next to the
// components, linted, and removed again.
async function lintComponent(code: string): Promise<string[]> {
  sampleNumber += 1;
  const file = join(ROOT, `packages/ui/src/components/lint-sample-${String(sampleNumber)}.tsx`);
  await writeFile(file, code);
  try {
    const [result] = await eslint.lintFiles([file]);
    const messages = result?.messages ?? [];
    expect(messages.filter((m) => m.fatal)).toEqual([]);
    return messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message);
  } finally {
    await rm(file, { force: true });
  }
}

describe('UI lint rules (ADR-0005, ADR-0006)', () => {
  it('rejects hard-coded text in JSX and in text props', async () => {
    const messages = await lintComponent(
      [
        '/** Sample. @returns The sample. */',
        'export function Sample(): React.JSX.Element {',
        '  return <button type="button" aria-label="Close">حفظ</button>;',
        '}',
      ].join('\n'),
    );
    expect(messages).toHaveLength(2);
    expect(messages.every((m) => m.includes('ADR-0005'))).toBe(true);
  }, 60_000);

  it('accepts translated text, symbols and numbers', async () => {
    const messages = await lintComponent(
      [
        '/** Sample. @param props - Label. @returns The sample. */',
        'export function Sample({ label }: { readonly label: string }): React.JSX.Element {',
        '  return <span aria-label={label}>{label} · 42 →</span>;',
        '}',
      ].join('\n'),
    );
    expect(messages).toEqual([]);
  }, 60_000);

  it('rejects literal colours in classes and styles, but not a sample order number', async () => {
    const messages = await lintComponent(
      [
        '/** Sample. @returns The sample. */',
        'export function Sample(): React.JSX.Element {',
        "  const order = '#1042';",
        "  return <span className=\"bg-[#ff0000]\" style={{ color: '#fff', backgroundColor: 'rgb(0 0 0)' }}>{order}</span>;",
        '}',
      ].join('\n'),
    );
    expect(messages).toHaveLength(3);
    expect(messages.every((m) => m.includes('ADR-0006'))).toBe(true);
  }, 60_000);

  it('rejects physical-direction classes', async () => {
    const messages = await lintComponent(
      [
        '/** Sample. @returns The sample. */',
        'export function Sample(): React.JSX.Element {',
        '  return <span className="ml-2" />;',
        '}',
      ].join('\n'),
    );
    expect(messages).toEqual([expect.stringContaining('RTL')]);
  }, 60_000);
});
