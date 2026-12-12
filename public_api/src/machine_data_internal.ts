import {
  Block,
  DimensionLocation,
  Entity,
  ScoreboardObjective,
  world,
} from "@minecraft/server";
import { SerializableDimensionLocation } from "./serialize_utils.js";
import { NetworkConnectionType } from "./network_utils.js";
import { logWarn, raisePublic } from "./log.js";
import { PublicErrorType } from "./error.js";

/**
 * @internal
 */
export interface GetMachineSlotPayload {
  loc: SerializableDimensionLocation;
  slot: string;
}

/**
 * Conditions a machine item slot must currently meet, as sent over IPC. An
 * absent field is not checked; see `MachineSlotItemExpectOptions`.
 * @internal
 */
export interface MachineSlotExpectPayload {
  expectType?: string;
  expectAmount?: number;
  expectMinAmount?: number;
  expectMaxAmount?: number;
}

/**
 * @internal
 */
export interface SetMachineSlotPayload
  extends GetMachineSlotPayload, MachineSlotExpectPayload {
  item?: string;
}

/**
 * @internal
 */
export interface TakeMachineSlotPayload
  extends GetMachineSlotPayload, MachineSlotExpectPayload {
  amount?: number;
}

/**
 * @internal
 */
export interface AddMachineSlotPayload
  extends GetMachineSlotPayload, MachineSlotExpectPayload {
  item: string;
}

/**
 * @internal
 */
export interface RemoveMachineDataPayload {
  loc: SerializableDimensionLocation;
  connectionType: NetworkConnectionType;
}

/**
 * @internal
 */
export function getBlockUniqueId(loc: DimensionLocation): string {
  return (
    Math.floor(loc.x).toString() +
    "," +
    Math.floor(loc.y).toString() +
    "," +
    Math.floor(loc.z).toString() +
    "," +
    loc.dimension.id
  );
}

/**
 * Reads a block uid (see {@link getBlockUniqueId}) back into its location.
 * @returns The location, or `undefined` if `uid` isn't a block uid.
 * @internal
 */
export function parseBlockUniqueId(
  uid: string,
): { x: number; y: number; z: number; dimensionId: string } | undefined {
  const match = /^(-?\d+),(-?\d+),(-?\d+),(.+)$/.exec(uid);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
    z: Number(match[3]),
    dimensionId: match[4],
  };
}

/**
 * The block uid (see {@link getBlockUniqueId}) of the machine that a machine
 * entity is attached to.
 * @internal
 * @remarks
 * Machine entities are spawned at their block's `bottomCenter` (see
 * `spawnMachineEntity`, which exists on both sides), and `getBlockUniqueId`
 * floors each coordinate, so this resolves back to the machine block.
 * @throws Throws if the entity is not valid, since its location can't be read.
 */
export function getMachineEntityBlockUniqueId(entity: Entity): string {
  return getBlockUniqueId({
    ...entity.location,
    dimension: entity.dimension,
  });
}

/**
 * The ID of the scoreboard objective that holds machine storage amounts of a
 * storage type. The core pack creates it when the type is registered.
 * @internal
 */
export function getStorageScoreboardObjectiveId(type: string): string {
  return `fluffyalien_energisticscore:storage${type}`;
}

/**
 * @internal
 */
export function getStorageScoreboardObjective(
  type: string,
): ScoreboardObjective | undefined {
  return world.scoreboard.getObjective(getStorageScoreboardObjectiveId(type));
}

/**
 * Validates the arguments of a machine storage write and resolves the
 * scoreboard objective the value belongs in.
 * @internal
 * @remarks
 * Shared by the add-on and the public API. They implement the rest of the write
 * separately, because one resolves the machine synchronously from its own
 * registry while the other has to fetch it over IPC, but the checks and the
 * order they happen in must stay identical.
 * @throws Throws a {@link PublicError} if the block is invalid, the value is
 * negative, or the storage type does not exist.
 */
export function resolveMachineStorageWrite(
  block: Block,
  type: string,
  value: number,
): ScoreboardObjective {
  if (!block.isValid) {
    raisePublic(
      PublicErrorType.InvalidObject,
      "Failed to set machine storage. The block is invalid.",
    );
  }

  if (value < 0) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to set machine storage of type '${type}' to ${value.toString()}. The minimum value is 0.`,
    );
  }

  const objective = getStorageScoreboardObjective(type);
  if (!objective) {
    raisePublic(
      PublicErrorType.NotRegistered,
      `Failed to set machine storage. Storage type '${type}' doesn't exist.`,
    );
  }

  return objective;
}

/**
 * @internal
 */
export function getScore(
  objective: ScoreboardObjective,
  participant: string,
): number | undefined {
  if (!objective.hasParticipant(participant)) {
    return;
  }

  return objective.getScore(participant);
}

/**
 * @internal
 */
export function setScore(
  objective: ScoreboardObjective,
  participant: string,
  value: number,
): boolean {
  try {
    objective.setScore(participant, value);
    return true;
  } catch (e) {
    logWarn(
      `Failed to set objective '${objective.id}' score for '${participant}': ${String(e)}`,
    );
    return false;
  }
}
