/**
 * Reads exported functions and their TSDoc comments with ts-morph.
 * @module registry
 */
import {
  Node,
  Project,
  SyntaxKind,
  ts,
  type FunctionDeclaration,
  type JSDoc,
  type SourceFile,
  type VariableDeclaration,
} from 'ts-morph';
import type { RegistryEntry, RegistryParam, RegistrySeeRef } from './types.ts';
import { resolveModuleName, toRepoPath } from './workspace.ts';

/** A collected function plus the raw data needed to link calls later. */
export interface CollectedFunction {
  /** The registry entry, with empty `calls`/`calledBy` until linked. */
  readonly entry: RegistryEntry;
  /** Unique key of the declaration: `<repo path>#<name>`. */
  readonly key: string;
  /** Keys of the declarations this function calls, possibly unregistered. */
  readonly callKeys: readonly string[];
}

/** A function-like declaration the registry understands. */
type FunctionLike = FunctionDeclaration | VariableDeclaration;

/**
 * Builds the unique key of a declaration from its file and name.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @param declaration - The function or variable declaration.
 * @returns The key, e.g. `packages/ui/src/button.tsx#renderButton`.
 */
export function buildDeclarationKey(repoRoot: string, declaration: FunctionLike): string {
  const file = toRepoPath(repoRoot, declaration.getSourceFile().getFilePath());
  return `${file}#${declaration.getName() ?? '<anonymous>'}`;
}

/**
 * Removes the leading `*` and whitespace that JSDoc lines carry.
 *
 * @param text - Raw comment text.
 * @returns The text on one line with normalised spaces.
 */
export function normalizeCommentText(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s?/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses the text of a `@see` tag into its target name and reason.
 * Accepts `@see name - reason`, `@see {@link name} reason` and `@see name`.
 *
 * @param tagText - Full text of the tag including `@see`.
 * @returns The reference, or undefined when no name can be read.
 */
export function parseSeeTag(tagText: string): RegistrySeeRef | undefined {
  const text = normalizeCommentText(tagText).replace(/^@see\s*/, '');
  const match = /^\{?@?(?:link\s+)?([A-Za-z_$][\w$.]*)\}?\s*(?:[-–—:]\s*)?(.*)$/.exec(text);
  const target = match?.[1];
  if (target === undefined) return undefined;
  return { target, reason: (match?.[2] ?? '').trim() };
}

/**
 * Reads summary, params, returns, throws and see references from TSDoc blocks.
 *
 * @param docs - JSDoc blocks attached to the declaration (last one wins for summary).
 * @returns The parsed documentation fields.
 * @see parseSeeTag - parses each `@see` tag.
 */
export function readDocumentation(
  docs: readonly JSDoc[],
): Pick<RegistryEntry, 'summary' | 'params' | 'returns' | 'throws' | 'see'> {
  const doc = docs.at(-1);
  const summary = normalizeCommentText((doc?.getDescription() ?? '').split(/\n\s*\n/)[0] ?? '');
  const params: RegistryParam[] = [];
  const throws: string[] = [];
  const see: RegistrySeeRef[] = [];
  let returns = '';
  for (const tag of doc?.getTags() ?? []) {
    const name = tag.getTagName();
    const comment = normalizeCommentText(tag.getCommentText() ?? '').replace(/^-\s*/, '');
    if (Node.isJSDocParameterTag(tag)) params.push({ name: tag.getName(), description: comment });
    else if (name === 'returns' || name === 'return') returns = comment;
    else if (name === 'throws') throws.push(comment);
    else if (name === 'see') {
      const ref = parseSeeTag(tag.getText());
      if (ref) see.push(ref);
    }
  }
  return { summary, params, returns, throws, see };
}

/**
 * Builds a readable signature (parameters and return type) without the body.
 *
 * @param declaration - The function or arrow-function variable.
 * @returns The signature, e.g. `(id: string): Promise<Order>`.
 */
export function formatSignature(declaration: FunctionLike): string {
  const fn = declaration.isKind(SyntaxKind.VariableDeclaration)
    ? (declaration.getInitializerIfKind(SyntaxKind.ArrowFunction) ??
      declaration.getInitializerIfKind(SyntaxKind.FunctionExpression))
    : declaration;
  if (!fn) {
    const signature = declaration.getType().getCallSignatures()[0];
    if (!signature) return '';
    const params = signature
      .getParameters()
      .map((p) => p.getName())
      .join(', ');
    return `(${params}): ${normalizeTypeText(signature.getReturnType().getText())}`;
  }
  const params = fn
    .getParameters()
    .map((p) => p.getText().replace(/\s+/g, ' '))
    .join(', ');
  const returnType =
    fn.getReturnTypeNode()?.getText() ?? normalizeTypeText(fn.getReturnType().getText());
  return `(${params}): ${returnType}`;
}

/**
 * Removes machine-specific paths from an inferred type's text, so the registry is the same on
 * every machine: `import("/abs/node_modules/.pnpm/x/node_modules/pkg/file")` becomes
 * `import("pkg/file")`, and any other absolute path keeps only its last two parts.
 *
 * @param text - The type as the compiler prints it.
 * @returns The text without absolute paths.
 * @see formatSignature - the caller.
 */
export function normalizeTypeText(text: string): string {
  return text.replaceAll(/import\("([^"]+)"\)/gu, (_match, path: string) => {
    const marker = '/node_modules/';
    const inModules = path.lastIndexOf(marker);
    const short =
      inModules >= 0 ? path.slice(inModules + marker.length) : path.split('/').slice(-2).join('/');
    return `import("${short}")`;
  });
}

/**
 * Finds the keys of all functions a declaration calls, following imports
 * to the original declaration.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @param declaration - The calling function.
 * @returns Unique call keys, sorted.
 * @see buildDeclarationKey - format of the returned keys.
 */
export function findCalledDeclarationKeys(repoRoot: string, declaration: FunctionLike): string[] {
  const keys = new Set<string>();
  for (const call of declaration.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    let symbol = call.getExpression().getSymbol();
    if (symbol?.isAlias()) symbol = symbol.getAliasedSymbol();
    for (const target of symbol?.getDeclarations() ?? []) {
      if (Node.isFunctionDeclaration(target) || Node.isVariableDeclaration(target)) {
        if (target === declaration) continue;
        keys.add(buildDeclarationKey(repoRoot, target));
      }
    }
  }
  return [...keys].sort();
}

/**
 * Tells whether an exported variable holds a function: an arrow or function expression,
 * or any value whose type can be called (e.g. `cva(...)`, a re-exported component).
 *
 * @param variable - The variable declaration.
 * @returns True when the registry should record it as a function.
 */
export function isCallableVariable(variable: VariableDeclaration): boolean {
  const init = variable.getInitializer();
  if (!init) return false;
  if (Node.isArrowFunction(init) || Node.isFunctionExpression(init)) return true;
  return variable.getType().getCallSignatures().length > 0;
}

/**
 * Lists the exported function-like declarations of a source file with their docs.
 *
 * @param sourceFile - The file to read.
 * @returns Pairs of declaration and its JSDoc blocks.
 * @see isCallableVariable - decides which variables count.
 */
export function listExportedFunctions(
  sourceFile: SourceFile,
): { declaration: FunctionLike; docs: JSDoc[] }[] {
  const found: { declaration: FunctionLike; docs: JSDoc[] }[] = [];
  for (const fn of sourceFile.getFunctions()) {
    if (fn.isExported() && fn.getName()) found.push({ declaration: fn, docs: fn.getJsDocs() });
  }
  for (const statement of sourceFile.getVariableStatements()) {
    if (!statement.isExported()) continue;
    for (const variable of statement.getDeclarations()) {
      if (isCallableVariable(variable)) {
        found.push({ declaration: variable, docs: statement.getJsDocs() });
      }
    }
  }
  return found;
}

/**
 * Loads the given files and collects every exported function with its docs and calls.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @param filePaths - Absolute paths of the source files to read.
 * @returns Collected functions, in file order.
 * @see listExportedFunctions - finds the functions in each file.
 * @see readDocumentation - reads their TSDoc.
 * @see findCalledDeclarationKeys - records what they call.
 */
export function collectExportedFunctions(
  repoRoot: string,
  filePaths: readonly string[],
): CollectedFunction[] {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: false, jsx: ts.JsxEmit.Preserve, strict: true },
  });
  project.addSourceFilesAtPaths([...filePaths]);
  const collected: CollectedFunction[] = [];
  for (const sourceFile of project.getSourceFiles()) {
    const file = toRepoPath(repoRoot, sourceFile.getFilePath());
    const module = resolveModuleName(repoRoot, sourceFile.getFilePath());
    for (const { declaration, docs } of listExportedFunctions(sourceFile)) {
      const name = declaration.getName() ?? '<anonymous>';
      collected.push({
        key: buildDeclarationKey(repoRoot, declaration),
        callKeys: findCalledDeclarationKeys(repoRoot, declaration),
        entry: {
          id: `${module}.${name}`,
          name,
          module,
          file,
          line: declaration.getStartLineNumber(),
          signature: formatSignature(declaration),
          ...readDocumentation(docs),
          calls: [],
          calledBy: [],
        },
      });
    }
  }
  return collected;
}
