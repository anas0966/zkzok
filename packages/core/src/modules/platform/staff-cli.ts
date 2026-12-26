/**
 * The `pnpm platform:staff` command (P5-04, ADR-0029): adds or suspends platform staff over
 * the owner's connection, the only way to change who is staff. Each change is logged.
 *
 *   pnpm platform:staff add <email> <ops|risk|finance>
 *   pnpm platform:staff suspend <email>
 * @module platform
 */
import { closeDatabaseClient, createDatabaseClient, readDatabaseConfig } from '@zkzok/db';
import { PLATFORM_ROLES, type PlatformRole } from './catalog.ts';
import { PlatformError } from './errors.ts';
import { addPlatformStaff, revokePlatformStaff } from './service.ts';

/**
 * Narrows the command's role argument.
 *
 * @param value - What was typed.
 * @returns The role, or `null` when it is not one.
 */
function parsePlatformRole(value: string | undefined): PlatformRole | null {
  return PLATFORM_ROLES.find((role) => role === value) ?? null;
}

/**
 * Runs the command.
 *
 * @param args - The command's arguments: the verb, the email, and for `add` the role.
 * @returns The line to print.
 * @throws Error on a wrong usage, or for a person without an account or not staff.
 * @see addPlatformStaff - adding.
 * @see revokePlatformStaff - suspending.
 */
export async function runPlatformStaffCommand(args: readonly string[]): Promise<string> {
  const [verb, email, roleArgument] = args;
  const role = parsePlatformRole(roleArgument);
  if (!email || (verb === 'add' ? !role : verb !== 'suspend')) {
    throw new Error(
      `Usage: platform:staff add <email> <${PLATFORM_ROLES.join('|')}> | suspend <email>`,
    );
  }
  const owner = createDatabaseClient(readDatabaseConfig(process.env).DATABASE_OWNER_URL, {
    applicationName: 'platform-staff',
  });
  try {
    if (verb === 'add' && role) {
      await addPlatformStaff(owner, email, role);
      return `✓ ${email} is platform staff (${role}).`;
    }
    await revokePlatformStaff(owner, email);
    return `✓ ${email} is suspended.`;
  } catch (error) {
    if (!(error instanceof PlatformError) || error.code !== 'NOT_FOUND') throw error;
    throw new Error(
      verb === 'add'
        ? `No account uses ${email}: they sign up and add a passkey first.`
        : `${email} is not platform staff.`,
      { cause: error },
    );
  } finally {
    await closeDatabaseClient(owner);
  }
}

if (import.meta.main) {
  try {
    process.stdout.write(`${await runPlatformStaffCommand(process.argv.slice(2))}\n`);
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message || error.name : String(error)}`);
    process.exitCode = 1;
  }
}
