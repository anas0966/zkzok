/**
 * Semantic status colours shared by Badge and Alert (Figma: subtle fill, coloured text,
 * matching border), so a "success" looks the same wherever it appears.
 * @module ui
 */

/** Classes per status tone; each uses only the `*-subtle`, `*` and `*-border` tokens. */
export const STATUS_TONE_CLASSES = {
  success: 'border border-success-border bg-success-subtle text-success',
  warning: 'border border-warning-border bg-warning-subtle text-warning',
  destructive: 'border border-destructive-border bg-destructive-subtle text-destructive',
  // eslint-disable-next-line id-denylist -- Figma variant name, kept identical to the design.
  info: 'border border-info-border bg-info-subtle text-info',
  ai: 'border border-ai-border bg-ai-subtle text-ai',
} as const;

/** Name of a status tone, e.g. `success`. */
export type StatusTone = keyof typeof STATUS_TONE_CLASSES;
