/**
 * `pnpm budget`: builds the admin and fails when its first load passes the budget (P2-01).
 * @module bundle-budget
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIRST_LOAD_BUDGET_BYTES, measureFirstLoad } from './measure.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
// The manifest maps chunks to sources; only this build writes it, so it is never served.
execFileSync('pnpm', ['--filter', '@zkzok/admin', 'exec', 'vite', 'build', '--manifest'], {
  cwd: root,
  stdio: 'ignore',
});
const size = measureFirstLoad(`${root}apps/admin/dist`);
const left = FIRST_LOAD_BUDGET_BYTES - size.totalBytes;
const line = `first load ${size.totalBytes.toLocaleString('en')} bytes gzipped (JS ${size.scriptBytes.toLocaleString('en')} + ${size.messagesLocale ?? '?'} messages ${size.messagesBytes.toLocaleString('en')}) of ${FIRST_LOAD_BUDGET_BYTES.toLocaleString('en')}`;
if (left < 0) {
  console.error(`✗ Admin ${line}: ${(-left).toLocaleString('en')} over.`);
  process.exitCode = 1;
} else {
  console.warn(`✓ Admin ${line}: ${left.toLocaleString('en')} left.`);
}
