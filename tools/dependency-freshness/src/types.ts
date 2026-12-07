/**
 * Shapes shared by the dependency-freshness tool (ADR-0010).
 * @module dependency-freshness
 */

/** One published version and when it was published. */
export interface Release {
  /** Semver version, e.g. `19.3.1`. */
  readonly version: string;
  /** Publish time. */
  readonly publishedAt: Date;
}

/** A Node.js release with its LTS flag. */
export interface NodeRelease extends Release {
  /** True for LTS releases. */
  readonly lts: boolean;
}

/** Where a tracked version comes from. */
export type DependencyKind = 'npm' | 'node' | 'docker';

/** A version the repository pins. */
export interface TrackedDependency {
  /** npm package, `node`, or Docker image (without tag). */
  readonly name: string;
  /** What kind of registry holds it. */
  readonly kind: DependencyKind;
  /** The pinned version or tag. */
  readonly current: string;
  /** Repo-relative file that pins it. */
  readonly source: string;
}

/** An accepted reason to stay below the newest version (`dependency-exceptions.json`). */
export interface DependencyException {
  /** Package or image name. */
  readonly name: string;
  /** Semver range the target must stay in, e.g. `<6.1.0`. */
  readonly range: string;
  /** Why (the incompatibility). */
  readonly reason: string;
  /** The decision record, e.g. `ADR-0010`. */
  readonly decision: string;
  /** ISO date after which the exception must be reviewed (the check fails). */
  readonly reviewBy: string;
}

/** Reads releases from the registries; replaced by fakes in tests. */
export interface RegistryReaders {
  /** All releases of an npm package. */
  readonly readNpmReleases: (name: string) => Promise<Release[]>;
  /** All tags of a Docker image. */
  readonly readDockerTags: (image: string) => Promise<string[]>;
  /** All Node.js releases. */
  readonly readNodeReleases: () => Promise<NodeRelease[]>;
}

/** One problem the check found. */
export interface FreshnessFinding {
  /** Package, image or `node`. */
  readonly name: string;
  /** Registry kind. */
  readonly kind: DependencyKind;
  /** Pinned version. */
  readonly current: string;
  /** Latest secure version, when known. */
  readonly latest?: string;
  /** File that pins it. */
  readonly source: string;
  /**
   * `outdated` (behind), `too-new` (published inside the cooldown, so not yet trusted), an
   * expired exception, or not found in the registry.
   */
  readonly status: 'outdated' | 'too-new' | 'exception-expired' | 'unknown';
  /** Extra explanation (exception reason, review date). */
  readonly detail?: string;
}

/** Result of a full check. */
export interface FreshnessReport {
  /** Problems, sorted by name; empty when everything is current. */
  readonly findings: FreshnessFinding[];
  /** How many pinned versions were checked. */
  readonly checked: number;
}

/** Options of the check. */
export interface FreshnessOptions {
  /** The current time (injected for tests). */
  readonly now: Date;
  /** Releases younger than this are ignored (supply-chain cooldown). */
  readonly minAgeDays: number;
}
