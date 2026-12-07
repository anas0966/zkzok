/**
 * Finds the source files the registry covers and the module each belongs to.
 * @module registry
 */
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Top-level workspace folders whose packages hold registered code. */
export const WORKSPACE_ROOTS = ['apps', 'packages', 'tools', 'first-party-apps'] as const;

/** Folder names that are never scanned. */
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'coverage', 'fixtures', '__fixtures__']);

/**
 * Tells whether a file name is a source file the registry should read.
 * Tests and type declaration files are excluded.
 *
 * @param fileName - Base name of the file.
 * @returns True for `.ts`/`.tsx` sources that are not tests or `.d.ts`.
 */
export function isRegistrySourceFile(fileName: string): boolean {
  if (!/\.(ts|tsx)$/.test(fileName)) return false;
  if (fileName.endsWith('.d.ts')) return false;
  return !/\.(test|spec)\.(ts|tsx)$/.test(fileName);
}

/**
 * Collects source files under one folder, depth-first, in sorted order.
 *
 * @param folder - Absolute folder to walk.
 * @returns Absolute paths of the source files found.
 * @see isRegistrySourceFile - decides which files count.
 */
export function collectSourceFilesInFolder(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder).sort()) {
    if (SKIPPED_FOLDERS.has(name)) continue;
    const path = join(folder, name);
    if (statSync(path).isDirectory()) found.push(...collectSourceFilesInFolder(path));
    else if (isRegistrySourceFile(name)) found.push(path);
  }
  return found;
}

/**
 * Lists the folder of every workspace package (`apps/*`, `packages/*`, `tools/*`,
 * `first-party-apps/*`), so tools share one definition of the workspace.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @returns Absolute package folders, sorted.
 */
export function listWorkspacePackageFolders(repoRoot: string): string[] {
  const folders: string[] = [];
  for (const workspaceRoot of WORKSPACE_ROOTS) {
    const rootPath = join(repoRoot, workspaceRoot);
    if (!existsSync(rootPath)) continue;
    for (const packageName of readdirSync(rootPath).sort()) {
      const folder = join(rootPath, packageName);
      if (statSync(folder).isDirectory()) folders.push(folder);
    }
  }
  return folders;
}

/**
 * Lists every source file of every workspace package, using each package's `src` folder.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @returns Absolute file paths, sorted for stable output.
 * @see listWorkspacePackageFolders - the packages.
 * @see collectSourceFilesInFolder - walks each `src` folder.
 */
export function listSourceFiles(repoRoot: string): string[] {
  const files: string[] = [];
  for (const folder of listWorkspacePackageFolders(repoRoot)) {
    const srcPath = join(folder, 'src');
    if (existsSync(srcPath) && statSync(srcPath).isDirectory()) {
      files.push(...collectSourceFilesInFolder(srcPath));
    }
  }
  return files;
}

/**
 * Works out which module owns a file.
 * Files under a `modules/<name>/` folder belong to that domain module
 * (for example `packages/core/src/modules/orders/service.ts` → `orders`);
 * any other file belongs to its package folder (`apps/admin/...` → `admin`).
 *
 * @param repoRoot - Absolute path of the repository root.
 * @param filePath - Absolute path of the file.
 * @returns The module name.
 */
export function resolveModuleName(repoRoot: string, filePath: string): string {
  const parts = relative(repoRoot, filePath).split(sep);
  const modulesIndex = parts.indexOf('modules');
  const domainModule = modulesIndex >= 0 ? parts[modulesIndex + 1] : undefined;
  if (domainModule !== undefined && modulesIndex + 2 < parts.length) return domainModule;
  return parts[1] ?? parts[0] ?? 'root';
}

/**
 * Converts an absolute path to a repo-relative path with forward slashes,
 * so the registry reads the same on every operating system.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @param filePath - Absolute path to convert.
 * @returns The repo-relative POSIX path.
 */
export function toRepoPath(repoRoot: string, filePath: string): string {
  return relative(repoRoot, filePath).split(sep).join('/');
}
