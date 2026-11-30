/**
 * A UI is the container of its backing entity: a machine's entity (see
 * machine.ts), or the entity of a standalone UI that a dependent add-on spawns.
 * Each UI element (storage bar, item slot, progress indicator, button) occupies
 * one or more container slots and is (re)rendered from the current state on
 * every UI update. Filler slots hold tagged "UI items" so real items placed by
 * the player can be told apart and removed.
 *
 * This module drives that: it tracks which UIs are open, redraws them on an
 * interval, checks buttons for presses every tick, and dispatches each element
 * to the file that knows how to draw it. Item slots are the exception - they are
 * reconciled synchronously rather than drawn, for the reasons in item_slots.ts.
 */

import { Vector3Utils } from "@minecraft/math";
import { Container, Entity, Player, system, world } from "@minecraft/server";
import {
  MACHINE_ENTITY_NO_UPDATE_UI_TAG,
  PublicErrorType,
  UiButtonElementDefinition,
  UiButtonElementUpdateOptions,
  UiElementDefinition,
  UiProgressIndicatorElementDefinition,
  UiProgressIndicatorElementUpdateOptions,
  UiStorageBarElementUpdateOptions,
} from "@/public_api/src";
import { getMachineEntityBlockUniqueId } from "@/public_api/src/machine_data_internal";
import { STANDALONE_UI_ENTITY_FAMILY } from "@/public_api/src/standalone_ui_registry_internal";
import { logWarn, raise, raisePublic } from "../log";
import {
  getMachineIdFromEntityId,
  InternalRegisteredMachine,
} from "../machine_registry";
import { InternalRegisteredStandaloneUi } from "../standalone_ui_registry";
import { checkButtonPress, forgetDrawnButtons, handleButton } from "./buttons";
import { openMachineUi, updateItemSlots } from "./item_slots";
import {
  checkUiContainerSize,
  getUiContainer,
  isUiElementInContainer,
  OpenStandaloneUi,
  openMachineUis,
  openStandaloneUis,
} from "./open_uis";
import { handleProgressIndicator } from "./progress_indicators";
import { handleBarItems } from "./storage_bars";
import "./ui_items";

export { showItemSlotChange, flushItemSlotsFromContainer } from "./item_slots";

/**
 * How often an open machine UI's item slots are synced back to the block, in
 * ticks. This is separate from the UI's redraw interval: see
 * {@link updateItemSlots}.
 */
const ITEM_SLOT_SYNC_INTERVAL = 4;

const UI_EMPTY_SLOT_ITEM_ID = "fluffyalien_energisticscore:ui_empty_slot";

/**
 * Ids of the entities whose UI is currently being redrawn.
 * @see {@link redrawUi}
 */
const entitiesUpdatingUi = new Set<string>();

/**
 * Ids of the entities whose UI should be redrawn as soon as possible, whatever
 * its interval: a button was pressed, or a redraw was asked for while another
 * was still in progress. A press found by the per-tick check is redrawn in the
 * same tick, since the check runs just before the requests are read.
 */
const redrawRequests = new Set<string>();

/**
 * Ids of the entities whose UI has thrown during a tick since it was opened.
 * @see {@link tickUiSafely}
 */
const failedUiEntities = new Set<string>();

/**
 * Forgets everything kept about an entity's UI. Call this when the UI opens or
 * stops being tracked.
 */
function forgetUi(entityId: string): void {
  forgetDrawnButtons(entityId);
  redrawRequests.delete(entityId);
  failedUiEntities.delete(entityId);
}

/**
 * Whether a UI with this redraw interval is due for a redraw on this tick.
 */
function isRedrawDue(updateInterval: number): boolean {
  return system.currentTick % updateInterval === 0;
}

/**
 * Starts redrawing an entity's UI. If a redraw is already in progress, the UI
 * is redrawn again on the first tick after it finishes instead.
 * @remarks
 * A render awaits an `updateUi` handler over IPC, which can span several
 * ticks, so a redraw can be asked for before the previous one has finished.
 * Letting two interleave would draw each element twice from two different
 * `updateUi` results. Redrawing afterwards rather than dropping the request
 * matters after a button press: the redraw in progress may have asked for its
 * `updateUi` result before the press was handled.
 *
 * Item slots, the one part of the UI a player can write to, are not drawn at
 * all - see {@link updateItemSlots}.
 */
function redrawUi(entityId: string, render: () => Promise<void>): void {
  if (entitiesUpdatingUi.has(entityId)) {
    redrawRequests.add(entityId);
    return;
  }

  entitiesUpdatingUi.add(entityId);
  void (async (): Promise<void> => {
    try {
      await render();
    } finally {
      entitiesUpdatingUi.delete(entityId);
    }
  })();
}

/**
 * Normalizes a progress indicator's `updateUi` value: a number is shorthand
 * for `{ value }`.
 * @remarks
 * The result arrives over IPC as JSON, which turns `NaN` into `null`, so the
 * value is checked at runtime rather than trusted to match its type. Anything
 * that isn't a number or an object falls back to the element's defaults.
 */
function toProgressIndicatorUpdateOptions(
  raw: unknown,
): UiProgressIndicatorElementUpdateOptions | undefined {
  if (typeof raw === "number") return { value: raw };
  if (typeof raw === "object" && raw !== null) return raw;
  return undefined;
}

function drawProgressIndicatorElement(
  inventory: Container,
  options: UiProgressIndicatorElementDefinition,
  player: Player,
  elementDescription: string,
  raw: unknown,
): void {
  const updateOptions = toProgressIndicatorUpdateOptions(raw);

  handleProgressIndicator(
    inventory,
    options,
    player,
    elementDescription,
    updateOptions?.value ?? options.defaults?.value,
    updateOptions?.label ?? options.defaults?.label,
  );
}

function drawButtonElement(
  inventory: Container,
  entity: Entity,
  player: Player,
  options: UiButtonElementDefinition,
  updateOptions: UiButtonElementUpdateOptions | undefined,
  elementDescription: string,
  onPress: () => void,
): void {
  handleButton(
    inventory,
    entity.id,
    options.index,
    player,
    elementDescription,
    {
      itemId:
        updateOptions?.itemId ??
        options.defaults?.itemId ??
        UI_EMPTY_SLOT_ITEM_ID,
      name: updateOptions?.name ?? options.defaults?.name,
      lore: updateOptions?.lore ?? options.defaults?.lore,
      amount: updateOptions?.amount ?? options.defaults?.amount,
    },
    onPress,
  );
}

/**
 * Checks every button of a UI for a press.
 */
function checkButtonPresses(
  entity: Entity,
  player: Player,
  elements: Iterable<[string, UiElementDefinition]>,
  onPress: (elementId: string) => void,
): void {
  // Not getUiContainer: this runs every tick, and the redraw already warns
  // about an entity with no container.
  const inventory = entity.getComponent("inventory")?.container;
  if (!inventory) return;

  for (const [id, element] of elements) {
    if (element.type !== "button") continue;
    if (!isUiElementInContainer(element, inventory)) continue;
    checkButtonPress(inventory, entity.id, element.index, player, () => {
      onPress(id);
    });
  }
}

// -- machine UIs --

/**
 * Whether `entity` is the entity of a machine UI that is still open.
 */
function isMachineUiOpen(entity: Entity): boolean {
  return (
    openMachineUis.get(getMachineEntityBlockUniqueId(entity))?.entity.id ===
    entity.id
  );
}

function onMachineButtonPressed(
  definition: InternalRegisteredMachine,
  entity: Entity,
  player: Player,
  elementId: string,
): void {
  if (definition.hasCallback("onButtonPressed")) {
    definition.callOnButtonPressedEvent(
      { ...Vector3Utils.floor(entity.location), dimension: entity.dimension },
      entity.id,
      player.id,
      elementId,
    );
  }
  redrawRequests.add(entity.id);
}

function checkMachineButtonPresses(
  definition: InternalRegisteredMachine,
  entity: Entity,
  player: Player,
): void {
  if (!definition.uiElements) return;

  checkButtonPresses(entity, player, definition.uiElements, (elementId) => {
    onMachineButtonPressed(definition, entity, player, elementId);
  });
}

/**
 * Redraws a machine's storage bars, progress indicators and buttons into its
 * entity container. Calls the machine's optional `updateUi` handler (over IPC)
 * for dynamic per-element options, then dispatches each configured element to
 * its handler.
 * @remarks
 * Start this with {@link redrawUi}, so that concurrent redraws of the same
 * entity are prevented.
 *
 * Item slots are not drawn here; {@link updateItemSlots} handles them
 * synchronously, off the `updateUi` await.
 */
async function renderMachineUi(
  definition: InternalRegisteredMachine,
  entity: Entity,
  player: Player,
): Promise<void> {
  if (entity.hasTag(MACHINE_ENTITY_NO_UPDATE_UI_TAG)) {
    return;
  }

  if (!definition.uiElements) {
    raise(
      `Failed to update UI for entity '${entity.typeId}' (machine: '${definition.id}'). It does not have 'description.ui' defined.`,
    );
  }

  const block = entity.dimension.getBlock(entity.location);
  if (block?.typeId !== definition.id) {
    raise(
      `Failed to update UI for entity '${entity.typeId}' (machine: '${definition.id}'). The machine block does not exist or is not the expected block type.`,
    );
  }

  const updateUiResult = definition.hasCallback("updateUi")
    ? await definition.invokeUpdateUiHandler(block, entity.id)
    : null;

  // ensure the entity is still valid, and its UI still open, after invoking
  // updateUi
  if (!entity.isValid || !isMachineUiOpen(entity)) {
    return;
  }

  const progressIndicators = updateUiResult?.progressIndicators ?? {};
  const buttons = updateUiResult?.buttons ?? {};
  const storageBars = updateUiResult?.storageBars ?? {};

  const inventory = getUiContainer(entity);
  if (!inventory) return;

  for (const [id, options] of definition.uiElements) {
    if (!isUiElementInContainer(options, inventory)) continue;

    const elementDescription = `the '${id}' element of '${definition.id}'`;

    switch (options.type) {
      case "storageBar": {
        const updateOptions = storageBars[id] as
          UiStorageBarElementUpdateOptions | undefined;

        handleBarItems(
          block,
          inventory,
          options.startIndex,
          player,
          elementDescription,
          options.size,
          updateOptions?.max ?? options.defaults?.max ?? definition.maxStorage,
          updateOptions?.type ?? options.defaults?.type,
          updateOptions?.label ?? options.defaults?.label,
          updateOptions?.textureOverride ?? options.defaults?.textureOverride,
        );
        break;
      }
      case "itemSlot":
        // handled synchronously by updateItemSlots
        break;
      case "progressIndicator":
        drawProgressIndicatorElement(
          inventory,
          options,
          player,
          elementDescription,
          progressIndicators[id],
        );
        break;
      case "button":
        drawButtonElement(
          inventory,
          entity,
          player,
          options,
          buttons[id],
          elementDescription,
          () => {
            onMachineButtonPressed(definition, entity, player, id);
          },
        );
        break;
    }
  }
}

// A machine's UI is its entity's container. Track the player who opened it so
// the interval below can keep the UI up to date, and stop tracking as soon as
// the container closes. The Minecraft engine-side filters ensure the callbacks only run
// for machine entities opened by a player, avoiding per-event checks in script.
world.afterEvents.entityContainerOpened.subscribe(
  (e) => {
    const entity = e.entity;
    const player = e.openSource.entity as Player;

    const machineId = getMachineIdFromEntityId(entity.typeId);
    if (!machineId) {
      raise(
        `The entity '${entity.typeId}' has the 'fluffyalien_energisticscore:machine_entity' type family but it is not attached to a machine block.`,
      );
    }

    const definition = InternalRegisteredMachine.forceGetInternal(machineId);
    const container = getUiContainer(entity);
    if (container && definition.uiElements) {
      checkUiContainerSize(
        entity,
        container,
        definition.uiElements,
        !definition.persistentEntity,
        `the machine '${definition.id}'`,
      );
    }

    openMachineUi(entity, player);
    forgetUi(entity.id);

    redrawUi(entity.id, () => renderMachineUi(definition, entity, player));
  },
  {
    entityFilter: {
      families: ["fluffyalien_energisticscore:machine_entity"],
    },
    accessSourceFilter: {
      entityFilter: { type: "minecraft:player" },
    },
  },
);

world.afterEvents.entityContainerClosed.subscribe(
  (e) => {
    const entity = e.entity;

    // Identifying the machine means reading the entity's location, which throws
    // if it is no longer valid - destroying a machine whose UI is open closes
    // the container exactly that way. Nothing is leaked by giving up here: the
    // update interval drops the registry entry once it notices the entity has
    // gone, and there is no longer a container to sync back from anyway.
    if (!entity.isValid) return;

    const uid = getMachineEntityBlockUniqueId(entity);
    const player = openMachineUis.get(uid)?.player;
    openMachineUis.delete(uid);

    // Capture anything the player did right before closing: an item slot
    // change (otherwise only synced back to the block during an update) or a
    // button press (otherwise only checked on the next tick).
    if (player?.isValid) {
      updateItemSlots(entity, player, false);

      const machineId = getMachineIdFromEntityId(entity.typeId);
      if (machineId) {
        checkMachineButtonPresses(
          InternalRegisteredMachine.forceGetInternal(machineId),
          entity,
          player,
        );
      }
    }

    forgetUi(entity.id);
  },
  {
    entityFilter: {
      families: ["fluffyalien_energisticscore:machine_entity"],
    },
  },
);

function tickMachineUis(): void {
  for (const [uid, { entity, player }] of openMachineUis) {
    tickUiSafely(entity, () => {
      tickMachineUi(uid, entity, player);
    });
  }
}

function tickMachineUi(uid: string, entity: Entity, player: Player): void {
  // entityContainerClosed handles the common case, but the entity may despawn
  // (non-persistent machines) or the player may leave while the UI is open, so
  // drop any stale entries here as well.
  if (
    !entity.isValid ||
    !player.isValid ||
    entity.hasTag(MACHINE_ENTITY_NO_UPDATE_UI_TAG)
  ) {
    openMachineUis.delete(uid);
    forgetUi(entity.id);
    return;
  }

  const machineId = getMachineIdFromEntityId(entity.typeId)!;
  const definition = InternalRegisteredMachine.forceGetInternal(machineId);

  checkMachineButtonPresses(definition, entity, player);

  if (system.currentTick % ITEM_SLOT_SYNC_INTERVAL === 0) {
    updateItemSlots(entity, player, false);
  }

  const requested = redrawRequests.delete(entity.id);
  if (!requested && !isRedrawDue(definition.updateInterval)) return;

  redrawUi(entity.id, () => renderMachineUi(definition, entity, player));
}

// -- standalone UIs --

function onStandaloneButtonPressed(
  session: OpenStandaloneUi,
  elementId: string,
): void {
  const { definition, entity, player } = session;
  if (definition.hasCallback("onButtonPressed")) {
    definition.callOnButtonPressedEvent(entity.id, player.id, elementId);
  }
  redrawRequests.add(entity.id);
}

function checkStandaloneButtonPresses(session: OpenStandaloneUi): void {
  checkButtonPresses(
    session.entity,
    session.player,
    session.definition.uiElements,
    (elementId) => {
      onStandaloneButtonPressed(session, elementId);
    },
  );
}

/**
 * Redraws a standalone UI's progress indicators and buttons into its entity
 * container, with the options from its `updateUi` handler (over IPC).
 * @remarks
 * Start this with {@link redrawUi}, so that concurrent redraws of the same
 * entity are prevented.
 */
async function renderStandaloneUi(session: OpenStandaloneUi): Promise<void> {
  const { definition, entity, player } = session;

  const updateUiResult = definition.hasCallback("updateUi")
    ? await definition.invokeUpdateUiHandler(entity.id, player.id)
    : null;

  // The UI may have closed, or been opened again, while updateUi ran.
  if (!entity.isValid || openStandaloneUis.get(entity.id) !== session) {
    return;
  }

  const progressIndicators = updateUiResult?.progressIndicators ?? {};
  const buttons = updateUiResult?.buttons ?? {};

  const inventory = getUiContainer(entity);
  if (!inventory) return;

  for (const [id, options] of definition.uiElements) {
    if (!isUiElementInContainer(options, inventory)) continue;

    const elementDescription = `the '${id}' element of the standalone UI '${definition.id}'`;

    switch (options.type) {
      case "progressIndicator":
        drawProgressIndicatorElement(
          inventory,
          options,
          player,
          elementDescription,
          progressIndicators[id],
        );
        break;
      case "button":
        drawButtonElement(
          inventory,
          entity,
          player,
          options,
          buttons[id],
          elementDescription,
          () => {
            onStandaloneButtonPressed(session, id);
          },
        );
        break;
      case "storageBar":
      case "itemSlot":
        // Rejected at registration: they need a machine block.
        break;
    }
  }
}

world.afterEvents.entityContainerOpened.subscribe(
  (e) => {
    const entity = e.entity;
    const player = e.openSource.entity as Player;

    const definition = InternalRegisteredStandaloneUi.getByEntityTypeId(
      entity.typeId,
    );
    if (!definition) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `The entity '${entity.typeId}' has the '${STANDALONE_UI_ENTITY_FAMILY}' type family but it is not attached to a standalone UI.`,
      );
    }

    const container = getUiContainer(entity);
    if (container) {
      checkUiContainerSize(
        entity,
        container,
        definition.uiElements,
        true,
        `the standalone UI '${definition.id}'`,
      );
    }

    const session: OpenStandaloneUi = { entity, player, definition };
    openStandaloneUis.set(entity.id, session);
    forgetUi(entity.id);

    redrawUi(entity.id, () => renderStandaloneUi(session));
  },
  {
    entityFilter: {
      families: [STANDALONE_UI_ENTITY_FAMILY],
    },
    accessSourceFilter: {
      entityFilter: { type: "minecraft:player" },
    },
  },
);

world.afterEvents.entityContainerClosed.subscribe(
  (e) => {
    // An entity's id is readable even once it is no longer valid, such as when
    // the add-on removed the entity to close the UI.
    const session = openStandaloneUis.get(e.entity.id);
    if (!session) return;
    openStandaloneUis.delete(e.entity.id);

    // Capture a button press made right before closing.
    if (session.entity.isValid && session.player.isValid) {
      checkStandaloneButtonPresses(session);
    }

    forgetUi(e.entity.id);
  },
  {
    entityFilter: {
      families: [STANDALONE_UI_ENTITY_FAMILY],
    },
  },
);

function tickStandaloneUis(): void {
  for (const [entityId, session] of openStandaloneUis) {
    tickUiSafely(session.entity, () => {
      tickStandaloneUi(entityId, session);
    });
  }
}

function tickStandaloneUi(entityId: string, session: OpenStandaloneUi): void {
  const { entity, player, definition } = session;

  // entityContainerClosed handles the common case, but the player may leave
  // while the UI is open, so drop any stale entries here as well.
  if (!entity.isValid || !player.isValid) {
    openStandaloneUis.delete(entityId);
    forgetUi(entityId);
    return;
  }

  checkStandaloneButtonPresses(session);

  const requested = redrawRequests.delete(entityId);
  if (!requested && !isRedrawDue(definition.updateInterval)) return;

  redrawUi(entityId, () => renderStandaloneUi(session));
}

// -- end standalone UIs --

/**
 * Runs one UI's work for this tick. An error is logged, once per opening of
 * the UI, rather than thrown.
 * @remarks
 * Every open UI is ticked from one interval callback, so an error escaping one
 * UI's tick would stop every UI after it from updating that tick too.
 */
function tickUiSafely(entity: Entity, tick: () => void): void {
  try {
    tick();
  } catch (e) {
    if (failedUiEntities.has(entity.id)) return;
    failedUiEntities.add(entity.id);
    logWarn(
      `Failed to update the UI of the entity '${entity.isValid ? entity.typeId : entity.id}': ${String(e)}`,
    );
  }
}

system.runInterval(() => {
  tickMachineUis();
  tickStandaloneUis();
});
