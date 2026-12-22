/**
 * `pnpm regions`: writes the Arab countries' first-level regions (ISO 3166-2, Arabic and
 * English names) from a pinned CLDR release to `packages/core/src/modules/stores/
 * country-regions.json` (P4-03a, owner's decision: all Arab countries). `--check` compares
 * instead of writing. Needs github.com: run by hand when CLDR is upgraded, not in `pnpm check`.
 * @module country-regions
 */
import { readFile, writeFile } from 'node:fs/promises';
import { buildCountryRegions, parseSubdivisionGroups, parseSubdivisionNames } from './cldr.ts';

/** The CLDR release read (a Git tag of unicode-org/cldr); upgraded deliberately (ADR-0010). */
const CLDR_RELEASE = 'release-49';

/** The 22 member states of the Arab League, ISO 3166-1 alpha-2. */
const ARAB_COUNTRIES = [
  'AE',
  'BH',
  'DJ',
  'DZ',
  'EG',
  'IQ',
  'JO',
  'KM',
  'KW',
  'LB',
  'LY',
  'MA',
  'MR',
  'OM',
  'PS',
  'QA',
  'SA',
  'SD',
  'SO',
  'SY',
  'TN',
  'YE',
];

/** Kurdistan groups three governorates: shipping needs the governorates (IQ-AR, IQ-DA, IQ-SU). */
const EXPANDED_REGIONS = ['iqkr'];

/** Where the data file is written, from the repository root. */
const OUTPUT = new URL(
  '../../../packages/core/src/modules/stores/country-regions.json',
  import.meta.url,
);

/**
 * Fetches one file of the pinned CLDR release.
 *
 * @param path - Its path in the repository.
 * @returns Its text.
 * @throws Error when GitHub does not answer with it.
 */
async function fetchCldrFile(path: string): Promise<string> {
  const response = await fetch(
    `https://raw.githubusercontent.com/unicode-org/cldr/${CLDR_RELEASE}/${path}`,
  );
  if (!response.ok) throw new Error(`CLDR ${path}: HTTP ${String(response.status)}`);
  return response.text();
}

const [groups, arabic, english] = await Promise.all([
  fetchCldrFile('common/supplemental/subdivisions.xml'),
  fetchCldrFile('common/subdivisions/ar.xml'),
  fetchCldrFile('common/subdivisions/en.xml'),
]);
const regions = buildCountryRegions({
  countries: ARAB_COUNTRIES,
  expand: EXPANDED_REGIONS,
  groups: parseSubdivisionGroups(groups),
  arabic: parseSubdivisionNames(arabic),
  english: parseSubdivisionNames(english),
});
const text = `${JSON.stringify({ source: `CLDR ${CLDR_RELEASE}`, regions }, null, 2)}\n`;
if (process.argv.includes('--check')) {
  const current = await readFile(OUTPUT, 'utf8').catch(() => '');
  if (current !== text) {
    console.error('✗ country-regions.json differs from CLDR: run pnpm regions.');
    process.exitCode = 1;
  } else process.stdout.write('✓ country-regions.json matches CLDR.\n');
} else {
  await writeFile(OUTPUT, text);
  const count = Object.values(regions).reduce((total, list) => total + list.length, 0);
  process.stdout.write(
    `✓ Wrote ${String(count)} regions of ${String(ARAB_COUNTRIES.length)} countries.\n`,
  );
}
