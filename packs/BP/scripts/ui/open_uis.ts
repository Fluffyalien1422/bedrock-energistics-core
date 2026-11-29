/**
 * Which UIs are open, and how to reach the container behind one. A UI is the
 * inventory of its backing entity (see machine.ts for machines; a standalone
 * UI's entity is spawned by the add-on that registered it), so anything that
 * draws or reads a UI needs both of these.
 */

import { Container, Entity, Player } from "@minecraft/server";
import { logWarn } from "../log";
import { InternalRegisteredStandaloneUi } from "../standalone_ui_registry";

/**
 * The machine UIs that are currently open.
 *
 * key = block uid (see getBlockUniqueId)
 * value = the machine entity and the last player to open it
 */
export const openMachineUis = new Map<
  string,
  { entity: Entity; player: Player }
>();

/**
 * An open standalone UI.
 */
export interface OpenStandaloneUi {
  entity: Entity;
  /** The last player to open it. */
  player: Player;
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
