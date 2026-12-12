/**
 * Keeps a machine's item slots from dropping twice when its UI is its block's
 * own container. While that UI is open, the container holds copies of the
 * items in the item slots, which are stored with the block as well, and the
 * game drops a container's contents when its block is broken. So
 * destroyMachine (machine.ts) asks {@link didBlockContainerShowItemSlots}
 * before dropping the stored items.
 *
 * A UI that is its block's own container is emptied of its elements when the
 * last player closes it (see releaseMachineUi in index.ts). If the world stops
 * while one is open, it is saved holding them. So the open ones are recorded in
 * a world dynamic property, and after a restart each is emptied of its elements
 * once its block is loaded. A UI that stops being tracked while its block is
 * unloaded can't be emptied either, so it is emptied the same way once the
 * block loads again.
 */

import { system, world } from "@minecraft/server";
import { isRegistrationOpen } from "@/public_api/src";
import { parseBlockUniqueId } from "@/public_api/src/machine_data_internal";
import { InternalRegisteredMachine } from "../machine_registry";
import { clearBlockUiElementSlots, openMachineUis } from "./open_uis";

const PROPERTY_ID = "fluffyalien_energisticscore:open_block_uis";

/** How often the recorded UIs are looked for, in ticks. */
const RECOVERY_INTERVAL = 20;

/** Keys of the block UIs open now. */
const openKeys = new Set<string>();

/**
 * Keys of the block UIs whose blocks still hold their elements and haven't
 * been emptied yet: open when the world last stopped, or released while their
 * block was unloaded.
 */
const leftOpenKeys = new Set<string>();

let recoveryRunId: number | undefined;

/** Starts looking for the blocks in {@link leftOpenKeys}, if not already. */
function startRecovery(): void {
  recoveryRunId ??= system.runInterval(recoverBlockUis, RECOVERY_INTERVAL);
}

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
 * Records that a machine UI that is its block's own container stopped being
 * tracked while its block was unloaded, so it couldn't be emptied of its
 * elements. It is emptied once the block loads again.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function recordBlockUiLeftOpen(key: string): void {
  openKeys.delete(key);
  leftOpenKeys.add(key);
  save();
  startRecovery();
}

/**
 * Forgets a block UI that was left open, once its block is gone.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function forgetBlockUiLeftOpen(key: string): void {
  if (leftOpenKeys.delete(key)) save();
}

/**
 * Keys of the machine UIs that were their block's own container and stopped
 * being tracked in the last few ticks because the block was no longer the
 * machine. See {@link didBlockContainerShowItemSlots}.
 */
const blockUisReleasedByBreak = new Set<string>();

/**
 * Records that a machine UI that was its block's own container stopped being
 * tracked because the block was broken or replaced.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function markBlockUiReleasedByBreak(key: string): void {
  blockUisReleasedByBreak.add(key);
  // Long enough for the break's handlers to run, whatever order the block
  // container's close event and the block's onBreak run in.
  system.runTimeout(() => {
    blockUisReleasedByBreak.delete(key);
  }, 2);
}

/**
 * Whether a machine's block container showed its item slots when the game
 * broke the block: its UI is open, stopped being tracked because of the break,
 * or was left holding them (see {@link leftOpenKeys}) and hasn't been emptied
 * since.
 * The game drops those along with the block, so the item slots' stored items
 * must not be dropped again.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function didBlockContainerShowItemSlots(key: string): boolean {
  const ui = openMachineUis.get(key);
  return (
    (ui !== undefined && !ui.entity) ||
    blockUisReleasedByBreak.has(key) ||
    leftOpenKeys.has(key)
  );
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

  clearBlockUiElementSlots(block, definition.uiElements);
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
  startRecovery();
});
