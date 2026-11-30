/**
 * Which UIs are open, who has them open, and how to reach the container behind
 * one. A UI is the inventory of its backing entity (see machine.ts for
 * machines; a standalone UI's entity is spawned by the add-on that registered
 * it), so anything that draws or reads a UI needs both of these.
 */

import { Container, Entity, Player } from "@minecraft/server";
import { UiElementDefinition } from "@/public_api/src";
import { getUiElementSlots } from "@/public_api/src/ui_internal";
import { logWarn } from "../log";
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
  entity: Entity;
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
 * The entity types whose container {@link checkUiContainerSize} has checked.
 */
const checkedUiEntityTypes = new Set<string>();

/**
 * Warns, once per entity type, if a UI entity's container doesn't fit the UI's
 * elements.
 * @remarks
 * A UI entity is defined by the add-on that registered the UI, so this is
 * that add-on's mistake, and the warning is what tells it so: elements past
 * the end of the container are skipped (see {@link isUiElementInContainer}),
 * and a slot no element uses holds whatever a player puts in it.
 * @param warnAboutUnusedSlots Whether a slot no element uses is a problem. It
 * is unless the entity keeps its container's items, like a persistent machine
 * entity, whose container may be used directly.
 * @param uiDescription Names the UI in the warning, e.g. "the machine
 * 'example:pulverizer'".
 */
export function checkUiContainerSize(
  entity: Entity,
  container: Container,
  elements: Iterable<[string, UiElementDefinition]>,
  warnAboutUnusedSlots: boolean,
  uiDescription: string,
): void {
  if (checkedUiEntityTypes.has(entity.typeId)) return;
  checkedUiEntityTypes.add(entity.typeId);

  const usedSlots = new Set<number>();
  for (const [, element] of elements) {
    for (const slot of getUiElementSlots(element)) usedSlots.add(slot);
  }

  const requiredSize = Math.max(-1, ...usedSlots) + 1;
  if (container.size < requiredSize) {
    logWarn(
      `The entity '${entity.typeId}' (${uiDescription}) has ${container.size.toString()} inventory slots, but its UI elements use slots up to ${(requiredSize - 1).toString()}. Elements that don't fit are not drawn. Set its 'minecraft:inventory' 'inventory_size' to ${requiredSize.toString()}.`,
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
      `The entity '${entity.typeId}' (${uiDescription}) has inventory slots that no UI element uses: ${unusedSlots.join(", ")}. A player can put items in them, and those items are lost when the entity is removed. Give it exactly as many slots as its elements use, ${usedSlots.size.toString()}, numbered from 0.`,
    );
  }
}
