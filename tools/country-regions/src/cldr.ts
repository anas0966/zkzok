/**
 * Reads CLDR's subdivision data (P4-03a): which first-level subdivisions each country has
 * (`common/supplemental/subdivisions.xml`) and their names (`common/subdivisions/{ar,en}.xml`),
 * into ISO 3166-2 regions with Arabic and English names.
 * @module country-regions
 */

/** A country's region, as the platform stores it. */
export interface CountryRegion {
  /** ISO 3166-2, e.g. `JO-AM`. */
  readonly code: string;
  readonly ar: string;
  readonly en: string;
}

/**
 * Reads the subdivision groups: a country (`JO`) or a grouping region (`iqkr`) and the
 * subdivisions it contains, in CLDR's order.
 *
 * @param xml - `common/supplemental/subdivisions.xml`.
 * @returns The groups by their CLDR type.
 */
export function parseSubdivisionGroups(xml: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const match of xml.matchAll(/<subgroup type="([A-Za-z0-9]+)" contains="([^"]+)"/gu)) {
    const [, type = '', contains = ''] = match;
    groups.set(type, contains.split(/\s+/u).filter(Boolean));
  }
  return groups;
}

/**
 * Reads one language's subdivision names; the first one for a type wins (CLDR lists a
 * subdivision once, with alternatives after it).
 *
 * @param xml - `common/subdivisions/<language>.xml`.
 * @returns Each subdivision's name by its CLDR type (`joam`).
 */
export function parseSubdivisionNames(xml: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const match of xml.matchAll(
    /<subdivision type="([a-z0-9]+)"[^>]*>([^<]+)<\/subdivision>/gu,
  )) {
    const [, type = '', name = ''] = match;
    if (!names.has(type)) names.set(type, name.trim());
  }
  return names;
}

/**
 * Turns a CLDR subdivision type into its ISO 3166-2 code: the two-letter country, a dash, and
 * the rest in capitals (`joam` → `JO-AM`).
 *
 * @param type - The CLDR type.
 * @returns The code.
 */
function convertToRegionCode(type: string): string {
  return `${type.slice(0, 2).toUpperCase()}-${type.slice(2).toUpperCase()}`;
}

/** What `buildCountryRegions` reads. */
export interface CountryRegionSources {
  /** The countries, ISO 3166-1 alpha-2. */
  readonly countries: readonly string[];
  /** Grouping regions replaced by their members (`iqkr`: Kurdistan's governorates). */
  readonly expand: readonly string[];
  readonly groups: ReadonlyMap<string, readonly string[]>;
  readonly arabic: ReadonlyMap<string, string>;
  readonly english: ReadonlyMap<string, string>;
}

/**
 * Builds each country's first-level regions, sorted by English name; a region CLDR has no
 * Arabic name for keeps its English one (none in CLDR 49 once Kurdistan is expanded).
 *
 * @param sources - The countries, the regions to expand, and CLDR's data.
 * @returns The regions by country.
 * @throws Error naming a country CLDR does not divide, or a region without an English name.
 */
export function buildCountryRegions(
  sources: CountryRegionSources,
): Record<string, CountryRegion[]> {
  const result: Record<string, CountryRegion[]> = {};
  for (const country of sources.countries) {
    const first = sources.groups.get(country);
    if (!first?.length) throw new Error(`CLDR has no subdivisions for ${country}`);
    const types = first.flatMap((type) =>
      sources.expand.includes(type) ? (sources.groups.get(type) ?? []) : [type],
    );
    result[country] = types
      .map((type) => {
        const en = sources.english.get(type);
        if (!en) throw new Error(`CLDR has no English name for ${type} (${country})`);
        return { code: convertToRegionCode(type), ar: sources.arabic.get(type) ?? en, en };
      })
      .sort((a, b) => a.en.localeCompare(b.en, 'en'));
  }
  return result;
}
