/**
 * Loom configuration (design.md, "Weft colour layer and loom configuration").
 * Hook mapping and mirror have no default. Only `threadsPerHook` defaults, from the profile.
 *
 * UNVERIFIED A5, A11: the hook mappings and the default threads per hook are not verified against the paper.
 * See .kiro/steering/jacquard-card-format.md (VERIFY list).
 */
import type { MachineProfile } from "../profile/machineProfile";
import { warpCount } from "../profile/hookMapping";
import type { HookMappingConfig } from "../profile/hookMapping";
import type { Result } from "../result";
import { err, makeError, ok } from "../result";
import type { LoomConfigInput, LoomConfiguration, WeftColourLayer } from "../types";

function build(
  profile: MachineProfile,
  fields: HookMappingConfig,
  colourLayer: WeftColourLayer | undefined,
): Result<LoomConfiguration> {
  const checked = warpCount(profile, fields);
  if (!checked.ok) return checked;
  const base = {
    schemaVersion: 1 as const,
    profileId: profile.profileId,
    threadsPerHook: fields.threadsPerHook,
    // warpCount has proven both are present and permitted by the profile.
    hookMapping: fields.hookMapping as NonNullable<HookMappingConfig["hookMapping"]>,
    mirror: fields.mirror as NonNullable<HookMappingConfig["mirror"]>,
  };
  return ok(colourLayer === undefined ? base : { ...base, colourLayer });
}

/**
 * Build a LoomConfiguration. Errors, first failure returned, in check order:
 * `INVALID_THREADS_PER_HOOK` (after defaulting from the profile), `HOOK_MAPPING_NOT_CONFIGURED`,
 * `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`.
 */
export function makeLoomConfig(input: LoomConfigInput, profile: MachineProfile): Result<LoomConfiguration> {
  const fields: { threadsPerHook: number; hookMapping?: LoomConfigInput["hookMapping"]; mirror?: LoomConfigInput["mirror"] } = {
    threadsPerHook: input.threadsPerHook ?? profile.defaultThreadsPerHook,
  };
  if (input.hookMapping !== undefined) fields.hookMapping = input.hookMapping;
  if (input.mirror !== undefined) fields.mirror = input.mirror;
  return build(profile, fields, input.colourLayer);
}

/**
 * Run the checks on a configuration that did not come through `makeLoomConfig` (for example from JSON).
 * The input is never defaulted.
 *
 * Errors, in check order: `INVALID_FORMAT` (wrong shape or `profileId` mismatch; checked first, since the other
 * checks cannot run on a wrong shape), `INVALID_THREADS_PER_HOOK`, `HOOK_MAPPING_NOT_CONFIGURED`,
 * `UNSUPPORTED_HOOK_MAPPING`, `MIRROR_NOT_CONFIGURED`, `UNSUPPORTED_MIRROR`.
 */
export function validateLoomConfig(cfg: unknown, profile: MachineProfile): Result<LoomConfiguration> {
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg)) {
    return err(makeError("INVALID_FORMAT", "Expected a loom configuration object."));
  }
  const r = cfg as Record<string, unknown>;
  if (r["schemaVersion"] !== 1) {
    return err(makeError("INVALID_FORMAT", `Loom configuration schemaVersion ${String(r["schemaVersion"])}.`, "schemaVersion"));
  }
  if (r["profileId"] !== profile.profileId) {
    return err(
      makeError(
        "INVALID_FORMAT",
        `Loom configuration profileId ${String(r["profileId"])} does not match profile ${profile.profileId}.`,
        "profileId",
      ),
    );
  }
  // The loose cast is deliberate: checkConfig inside warpCount type-checks each value at runtime.
  const fields = {
    threadsPerHook: r["threadsPerHook"] as number,
    hookMapping: r["hookMapping"] as HookMappingConfig["hookMapping"],
    mirror: r["mirror"] as HookMappingConfig["mirror"],
  };
  const layer = r["colourLayer"] as WeftColourLayer | undefined;
  return build(profile, fields, layer);
}
