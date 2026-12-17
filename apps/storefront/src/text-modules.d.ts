// Theme files are imported as text: wrangler's `Text` rule in the Worker, and the `?raw`
// resolution of `createTextImportPlugin` in tests (P3-04a).
declare module '*.liquid' {
  const source: string;
  export default source;
}
declare module '*.css' {
  const source: string;
  export default source;
}
