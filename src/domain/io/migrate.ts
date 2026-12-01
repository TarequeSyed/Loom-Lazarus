/**
 * Pure schema migrations (design.md, "JSON serialization", Migration).
 * Each entry of a migration table turns a parsed deck file of version `n` into one of version `n + 1`.
 */
import { SUPPORTED_SCHEMA_VERSIONS } from "../limits";
import { err, makeError, ok } from "../result";
import type { Result } from "../result";

/** Migration table keyed by source schema version. Version 1 is current, so the table is empty at release. */
export const MIGRATIONS: Readonly<Record<number, (json: unknown) => unknown>> = {};

export interface MigrationOutcome {
  readonly json: unknown;
  readonly sourceSchemaVersion: number;
  /** Names of the applied migrations, in order. */
  readonly applied: readonly string[];
}

const CURRENT_SCHEMA_VERSION = Math.max(...SUPPORTED_SCHEMA_VERSIONS);

function unsupported(supplied: string): Result<never> {
  return err(
    makeError(
      "UNSUPPORTED_SCHEMA_VERSION",
      `Supplied schemaVersion ${supplied}; supported: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}.`,
      "schemaVersion",
    ),
  );
}

/**
 * Migrate a parsed deck file to the current schema version, step by step. `migrations` defaults to `MIGRATIONS`
 * and exists so a test can inject a synthetic migration. After each step the result's top-level `schemaVersion`
 * is set to the step's target version, so a migration only has to reshape the content.
 *
 * Errors: `UNSUPPORTED_SCHEMA_VERSION` (not an integer, newer than current, or no migration for a lower version).
 */
export function migrateToCurrent(
  json: unknown,
  migrations?: Readonly<Record<number, (json: unknown) => unknown>>,
): Result<MigrationOutcome> {
  const table = migrations ?? MIGRATIONS;
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return err(makeError("INVALID_FORMAT", "Expected a deck file object."));
  }
  const supplied = (json as Record<string, unknown>)["schemaVersion"];
  if (typeof supplied !== "number" || !Number.isInteger(supplied)) {
    return unsupported(supplied === undefined ? "(absent)" : JSON.stringify(supplied) ?? String(supplied));
  }
  if (supplied > CURRENT_SCHEMA_VERSION) return unsupported(String(supplied));
  let current: unknown = json;
  const applied: string[] = [];
  for (let version = supplied; version < CURRENT_SCHEMA_VERSION; version += 1) {
    const step = Object.hasOwn(table, version) ? table[version] : undefined;
    if (step === undefined) return unsupported(String(supplied));
    const migrated = step(current);
    if (typeof migrated !== "object" || migrated === null || Array.isArray(migrated)) {
      return err(makeError("INVALID_FORMAT", `Migration ${version}->${version + 1} did not return an object.`));
    }
    current = { ...(migrated as Record<string, unknown>), schemaVersion: version + 1 };
    applied.push(`${version}->${version + 1}`);
  }
  return ok({ json: current, sourceSchemaVersion: supplied, applied });
}