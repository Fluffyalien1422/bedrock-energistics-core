/**
 * A machine UI that is its block's own container is emptied of its elements
 * when the last player closes it (see releaseMachineUi in index.ts). If the
 * world stops while one is open, it is saved holding them, including copies of
 * the items in its item slots, which are stored with the block as well. Breaking
 * the block would then drop those items twice. So the open ones are recorded in
 * a world dynamic property, and after a restart each is emptied of its elements
 * once its block is loaded.
 */

import { system, world } from "@minecraft/server";
import { isRegistrationOpen } from "@/public_api/src";
import { InternalRegisteredMachine } from "../machine_registry";
import { clearUiElementSlots, openMachineUis } from "./open_uis";

const PROPERTY_ID = "fluffyalien_energisticscore:open_block_uis";

/** How often the recorded UIs are looked for, in ticks. */
const RECOVERY_INTERVAL = 20;

/** Keys of the block UIs open now. */
const openKeys = new Set<string>();

/**
 * Keys of the block UIs recorded as open when the world last stopped, whose
 * blocks haven't been emptied yet.
 */
const leftOpenKeys = new Set<string>();

let recoveryRunId: number | undefined;

function save(): void {
  const keys = new Set([...openKeys, ...leftOpenKeys]);
  world.setDynamicProperty(
    PROPERTY_ID,
    keys.size ? JSON.stringify([...keys]) : undefined,
  );
}

/**
 * Records that a machine UI that is its block's own container has opened.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function recordBlockUiOpened(key: string): void {
  openKeys.add(key);
  save();
}

/**
 * Records that a machine UI that is its block's own container has stopped
 * being tracked.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function recordBlockUiReleased(key: string): void {
  openKeys.delete(key);
  save();
}

/**
 * Whether a machine's block UI was open when the world last stopped, and its
 * block hasn't been emptied of the UI's elements yet: its container still
 * shows its item slots.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function isBlockUiLeftOpen(key: string): boolean {
  return leftOpenKeys.has(key);
}

/**
 * Forgets a block UI that was left open, once its block is gone.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function forgetBlockUiLeftOpen(key: string): void {
  if (leftOpenKeys.delete(key)) save();
}

/**
 * Reads a block uid (see getBlockUniqueId) back into its location, or
 * `undefined` if it isn't one.
 */
function parseBlockUniqueId(
  key: string,
): { x: number; y: number; z: number; dimensionId: string } | undefined {
  const match = /^(-?\d+),(-?\d+),(-?\d+),(.+)$/.exec(key);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
    z: Number(match[3]),
    dimensionId: match[4],
  };
}

/**
 * Empties a recorded block's UI elements, if its block is loaded.
 * @returns Whether the key is done with: emptied, opened again since (which
 * draws its elements over the old ones), or no longer a block UI machine.
 */
function recoverBlockUi(key: string): boolean {
  if (openMachineUis.has(key)) return true;

  const location = parseBlockUniqueId(key);
  if (!location) return true;

  let block;
  try {
    block = world.getDimension(location.dimensionId).getBlock(location);
  } catch {
    // An unknown dimension or a location outside the world.
    return true;
  }
  if (!block?.isValid) return false;

  const definition = InternalRegisteredMachine.getInternal(block.typeId);
  if (definition?.uiContainer !== "block" || !definition.uiElements) {
    return true;
  }

  const container = block.getComponent("inventory")?.container;
  if (container) clearUiElementSlots(container, definition.uiElements);
  return true;
}

function recoverBlockUis(): void {
  // Machines are registered until registration closes.
  if (isRegistrationOpen()) return;

  let changed = false;
  for (const key of leftOpenKeys) {
    if (!recoverBlockUi(key)) continue;
    leftOpenKeys.delete(key);
    changed = true;
  }
  if (changed) save();

  if (!leftOpenKeys.size && recoveryRunId !== undefined) {
    system.clearRun(recoveryRunId);
    recoveryRunId = undefined;
  }
}

world.afterEvents.worldLoad.subscribe(() => {
  const raw = world.getDynamicProperty(PROPERTY_ID);
  if (typeof raw !== "string") return;

  try {
    for (const key of JSON.parse(raw) as unknown[]) {
      if (typeof key === "string") leftOpenKeys.add(key);
    }
  } catch {
    // A broken record can't be recovered from; forget it.
  }

  if (!leftOpenKeys.size) {
    save();
    return;
  }
  recoveryRunId = system.runInterval(recoverBlockUis, RECOVERY_INTERVAL);
});
