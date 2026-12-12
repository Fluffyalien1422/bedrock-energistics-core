/**
 * Which UIs are open, who has them open, and how to reach the container behind
 * one. A standalone UI is the inventory of its entity, which the add-on that
 * registered it spawns. A machine UI is either the inventory of the entity
 * spawned at the machine (see machine.ts), or, for a machine registered with
 * `uiContainer: "block"`, its block's own container from a
 * `minecraft:block_entity` component. Anything that draws or reads a UI needs
 * both of these.
 */

import { Block, Container, Entity, Player, system } from "@minecraft/server";
import { UiElementDefinition } from "@/public_api/src";
import { getUiElementSlots } from "@/public_api/src/ui_internal";
import { logWarn } from "../log";
import { isBlockUiLeftOpen } from "./block_ui_recovery";
import { InternalRegisteredStandaloneUi } from "../standalone_ui_registry";

/**
 * The players who have a UI open, in the order they opened it, so the last is
 * the most recent.
 * @remarks
 * A container can be open for several players at once, and a UI stays open
 * until the last of them closes it.
 */
export type UiViewers = Player[];

/**
 * Records that a player has opened a UI, as its most recent viewer.
 */
export function addUiViewer(viewers: UiViewers, player: Player): void {
  removeUiViewer(viewers, player);
  viewers.push(player);
}

function removeUiViewer(viewers: UiViewers, player: Entity): void {
  const index = viewers.findIndex((viewer) => viewer.id === player.id);
  if (index !== -1) viewers.splice(index, 1);
}

/**
 * Drops the viewers who are no longer valid, e.g. because they left the game,
 * which closes the UI for them without a close event.
 * @returns Whether anyone still has the UI open.
 */
export function pruneUiViewers(viewers: UiViewers): boolean {
  for (let i = viewers.length - 1; i >= 0; i--) {
    if (!viewers[i].isValid) viewers.splice(i, 1);
  }
  return viewers.length > 0;
}

/**
 * Records that a player has closed a UI.
 * @param closer Who closed it, from the close event. If the event doesn't say,
 * the UI is treated as closed for everyone, since there is no telling who is
 * left.
 * @returns Whether nobody has the UI open any more, so it should stop being
 * tracked.
 */
export function closeUiForViewer(
  viewers: UiViewers,
  closer: Entity | undefined,
): boolean {
  if (closer) {
    removeUiViewer(viewers, closer);
  } else {
    viewers.length = 0;
  }
  return !pruneUiViewers(viewers);
}

/**
 * An open machine UI.
 */
export interface OpenMachineUi {
  /**
   * Identifies the UI in per-UI state, such as redraw requests and drawn
   * buttons: the machine block's uid (see getBlockUniqueId), which is also
   * its key in {@link openMachineUis}.
   */
  readonly key: string;
  /** The machine block. */
  readonly block: Block;
  /** The machine block's type when the UI was opened. */
  readonly machineId: string;
  /**
   * The entity whose container is the UI, or `undefined` if the UI is the
   * block's own container.
   */
  readonly entity?: Entity;
  viewers: UiViewers;
}

/**
 * The machine UIs that are currently open.
 *
 * key = block uid (see getBlockUniqueId)
 */
export const openMachineUis = new Map<string, OpenMachineUi>();

/**
 * An open standalone UI.
 */
export interface OpenStandaloneUi {
  entity: Entity;
  viewers: UiViewers;
  definition: InternalRegisteredStandaloneUi;
}

/**
 * The standalone UIs that are currently open.
 *
 * key = UI entity id
 */
export const openStandaloneUis = new Map<string, OpenStandaloneUi>();

/**
 * The container that backs a UI, or `undefined` if the UI entity doesn't have
 * one.
 * @remarks
 * A UI entity is defined by the add-on that registered the machine or
 * standalone UI, so an entity without an inventory component is that add-on's
 * mistake. There is no UI to update without a container, so callers skip the
 * entity; warn rather than throw, since this runs every update tick.
 */
export function getUiContainer(entity: Entity): Container | undefined {
  const container = entity.getComponent("inventory")?.container;
  if (!container) {
    logWarn(
      `Failed to update UI for the entity '${entity.typeId}'. It does not have an inventory component with a container.`,
    );
  }
  return container;
}

/**
 * Whether a machine block has its own container, from a `minecraft:block_entity`
 * component.
 * @remarks
 * A machine registered with `uiContainer: "block"` draws its UI into that
 * container, so only a mismatch between the two is checked with this.
 */
export function hasBlockContainer(block: Block): boolean {
  return block.getComponent("inventory") !== undefined;
}

/** The machines that {@link warnUiContainerMismatchOnce} has warned about. */
const uiContainerMismatchWarned = new Set<string>();

/**
 * Warns, once per machine type, that a machine's `uiContainer` doesn't match
 * its block: registered with `"block"` but without a container, or with a
 * container but registered with `"entity"`.
 * @remarks
 * The block and the registration both belong to the add-on, so this is its
 * mistake, and the warning is what tells it so.
 */
export function warnUiContainerMismatchOnce(
  machineId: string,
  hasContainer: boolean,
): void {
  if (uiContainerMismatchWarned.has(machineId)) return;
  uiContainerMismatchWarned.add(machineId);
  logWarn(
    hasContainer
      ? `The machine '${machineId}' has a 'minecraft:block_entity' container, but it isn't registered with 'uiContainer' set to "block", so its container opens as a plain container. Set 'uiContainer' to "block" to use it as the UI, or remove the container.`
      : `The machine '${machineId}' is registered with 'uiContainer' set to "block", but its block has no 'minecraft:block_entity' container, so its UI can't open. Give the block a container.`,
  );
}

/**
 * Empties every slot that a UI's elements draw into, leaving the container's
 * other slots alone.
 * @remarks
 * A machine UI that is its block's own container is emptied this way when the
 * last player closes it: its elements are drawn again the next time it opens,
 * and a slot no element uses belongs to the add-on, which may keep items in it.
 */
export function clearUiElementSlots(
  container: Container,
  elements: Iterable<[string, UiElementDefinition]>,
): void {
  for (const [, element] of elements) {
    if (!isUiElementInContainer(element, container)) continue;
    for (const slot of getUiElementSlots(element)) container.setItem(slot);
  }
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
 * Whether a machine's block container showed its item slots when the block
 * was broken or replaced: its UI is open, stopped being tracked because of
 * the break, or was left open when the world last stopped (see
 * block_ui_recovery.ts). The game drops a block container's contents with the
 * block, so the item slots' stored items must not be dropped again.
 * @param key The machine block's uid (see getBlockUniqueId).
 */
export function didBlockContainerShowItemSlots(key: string): boolean {
  const ui = openMachineUis.get(key);
  return (
    (ui !== undefined && !ui.entity) ||
    blockUisReleasedByBreak.has(key) ||
    isBlockUiLeftOpen(key)
  );
}

/**
 * Whether a machine UI can still be drawn: its block is loaded and still the
 * machine it was opened for, and, if the UI is an entity's container, that
 * entity still exists.
 */
export function isMachineUiValid(ui: OpenMachineUi): boolean {
  if (ui.entity && !ui.entity.isValid) return false;
  return ui.block.isValid && ui.block.typeId === ui.machineId;
}

/**
 * The container behind a machine UI, without the warning that
 * {@link getMachineUiContainer} gives. For checks that run every tick.
 */
export function peekMachineUiContainer(
  ui: OpenMachineUi,
): Container | undefined {
  return ui.entity
    ? ui.entity.getComponent("inventory")?.container
    : ui.block.getComponent("inventory")?.container;
}

/**
 * The container behind a machine UI, or `undefined` if it has none.
 * @remarks
 * Check {@link isMachineUiValid} first: a block that is no longer the machine
 * may have no container, which is not worth a warning.
 */
export function getMachineUiContainer(
  ui: OpenMachineUi,
): Container | undefined {
  if (ui.entity) return getUiContainer(ui.entity);

  const container = peekMachineUiContainer(ui);
  if (!container) {
    logWarn(
      `Failed to update UI for the machine '${ui.machineId}'. Its block does not have a container.`,
    );
  }
  return container;
}

/**
 * Whether every slot an element draws into exists in the container.
 * @remarks
 * `Container` throws for a slot past its end, so anything that draws or reads
 * an element skips one that doesn't fit, rather than failing for the whole UI.
 * {@link checkUiContainerSize} warns about it once.
 */
export function isUiElementInContainer(
  element: UiElementDefinition,
  container: Container,
): boolean {
  return getUiElementSlots(element).every((slot) => slot < container.size);
}

/**
 * What a UI's container belongs to: an entity, or a block with its own
 * container. Named in {@link checkUiContainerSize}'s warnings.
 */
export interface UiContainerOwner {
  kind: "entity" | "block";
  typeId: string;
}

/**
 * The entity and block types whose container {@link checkUiContainerSize} has
 * checked, as `<kind>:<type id>`.
 */
const checkedUiContainerOwners = new Set<string>();

/**
 * Warns, once per entity or block type, if a UI's container doesn't fit the
 * UI's elements.
 * @remarks
 * The entity or block is defined by the add-on that registered the UI, so this
 * is that add-on's mistake, and the warning is what tells it so: elements past
 * the end of the container are skipped (see {@link isUiElementInContainer}),
 * and a slot no element uses holds whatever a player puts in it.
 * @param warnAboutUnusedSlots Whether a slot no element uses is a problem. It
 * is unless the container keeps its items, like a persistent machine entity's
 * or a machine block's own, which the add-on may use directly.
 * @param uiDescription Names the UI in the warning, e.g. "the machine
 * 'example:pulverizer'".
 */
export function checkUiContainerSize(
  owner: UiContainerOwner,
  container: Container,
  elements: Iterable<[string, UiElementDefinition]>,
  warnAboutUnusedSlots: boolean,
  uiDescription: string,
): void {
  const ownerKey = `${owner.kind}:${owner.typeId}`;
  if (checkedUiContainerOwners.has(ownerKey)) return;
  checkedUiContainerOwners.add(ownerKey);

  const isBlock = owner.kind === "block";
  const ownerDescription = `The ${owner.kind} '${owner.typeId}' (${uiDescription})`;

  const usedSlots = new Set<number>();
  for (const [, element] of elements) {
    for (const slot of getUiElementSlots(element)) usedSlots.add(slot);
  }

  const requiredSize = Math.max(-1, ...usedSlots) + 1;
  if (container.size < requiredSize) {
    const sizeField = isBlock
      ? "'minecraft:block_entity' container 'slot_count'"
      : "'minecraft:inventory' 'inventory_size'";
    logWarn(
      `${ownerDescription} has ${container.size.toString()} container slots, but its UI elements use slots up to ${(requiredSize - 1).toString()}. Elements that don't fit are not drawn. Set its ${sizeField} to ${requiredSize.toString()}.`,
    );
    return;
  }

  if (!warnAboutUnusedSlots) return;

  const unusedSlots: number[] = [];
  for (let slot = 0; slot < container.size; slot++) {
    if (!usedSlots.has(slot)) unusedSlots.push(slot);
  }
  if (unusedSlots.length) {
    logWarn(
      `${ownerDescription} has container slots that no UI element uses: ${unusedSlots.join(", ")}. A player can put items in them, and those items are lost when the ${owner.kind} is removed. Give it exactly as many slots as its elements use, ${usedSlots.size.toString()}, numbered from 0.`,
    );
  }
}
