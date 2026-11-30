/**
 * A UI is the container of its backing entity: a machine's entity (see
 * machine.ts), or the entity of a standalone UI that a dependent add-on spawns.
 * Each UI element (storage bar, item slot, progress indicator, button, text)
 * occupies one or more container slots and is (re)rendered from the current
 * state on every UI update. Filler slots hold tagged "UI items" so real items placed by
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
  UiButtonElementDefinition,
  UiButtonElementUpdateOptions,
  UiElementDefinition,
  UiProgressIndicatorElementDefinition,
  UiProgressIndicatorElementUpdateOptions,
  UiTextElementDefinition,
  UiTextElementUpdateOptions,
} from "@/public_api/src";
import { getMachineEntityBlockUniqueId } from "@/public_api/src/machine_data_internal";
import { logWarn, raise } from "../log";
import {
  getMachineIdFromEntityId,
  InternalRegisteredMachine,
} from "../machine_registry";
import { InternalRegisteredStandaloneUi } from "../standalone_ui_registry";
import { checkButtonPress, forgetDrawnButtons, handleButton } from "./buttons";
import { openMachineUi, updateItemSlots } from "./item_slots";
import {
  addUiViewer,
  checkUiContainerSize,
  closeUiForViewer,
  getUiContainer,
  isUiElementInContainer,
  OpenMachineUi,
  OpenStandaloneUi,
  openMachineUis,
  openStandaloneUis,
  pruneUiViewers,
  UiViewers,
} from "./open_uis";
import { handleProgressIndicator } from "./progress_indicators";
import { handleBarItems } from "./storage_bars";
import { handleText } from "./text";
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
 * its interval: a button was pressed (see {@link redrawAfterPress}), or a
 * redraw was asked for while another was still in progress.
 */
const redrawRequests = new Set<string>();

/**
 * Ids of the entities whose UI has failed to update since it was opened.
 * @see {@link logUiErrorOnce}
 */
const failedUiEntities = new Set<string>();

/**
 * Logs an error from updating an entity's UI, the first time one happens
 * since the UI was opened.
 * @remarks
 * A UI is updated every few ticks, so an error that doesn't go away would
 * otherwise fill the content log.
 */
function logUiErrorOnce(entity: Entity, error: unknown): void {
  if (failedUiEntities.has(entity.id)) return;
  failedUiEntities.add(entity.id);
  logWarn(
    `Failed to update the UI of the entity '${entity.isValid ? entity.typeId : entity.id}': ${String(error)}`,
  );
}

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
 *
 * An error, such as an `updateUi` handler timing out, is logged with
 * {@link logUiErrorOnce}.
 */
function redrawUi(entity: Entity, render: () => Promise<void>): void {
  const entityId = entity.id;
  if (entitiesUpdatingUi.has(entityId)) {
    redrawRequests.add(entityId);
    return;
  }

  entitiesUpdatingUi.add(entityId);
  void (async (): Promise<void> => {
    try {
      await render();
    } catch (e) {
      logUiErrorOnce(entity, e);
    } finally {
      entitiesUpdatingUi.delete(entityId);
    }
  })();
}

/**
 * Redraws a UI once the `onButtonPressed` event for a press on it has
 * finished, so that the redraw shows whatever the event changed.
 * @remarks
 * The event's callback runs in the add-on that registered the UI, so it may
 * be several ticks before it finishes. The button itself was already put back
 * when the press was found. If the callback takes longer than the IPC timeout,
 * the UI is redrawn then, and anything it changes afterwards shows at the next
 * interval redraw.
 * @param isStillOpen Whether the UI is still open, and not since reopened, so
 * a closed UI isn't left with a redraw request.
 */
function redrawAfterPress(
  entityId: string,
  event: Promise<unknown>,
  isStillOpen: () => boolean,
): void {
  void event
    .catch(() => {
      // Only a timeout gets here: an error the add-on's callback throws is
      // logged by its IPC router, which still answers. Either way the press
      // is over.
    })
    .finally(() => {
      if (isStillOpen()) redrawRequests.add(entityId);
    });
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
  viewers: UiViewers,
  elementDescription: string,
  raw: unknown,
): void {
  const updateOptions = toProgressIndicatorUpdateOptions(raw);

  handleProgressIndicator(
    inventory,
    options,
    viewers,
    elementDescription,
    updateOptions?.value ?? options.defaults?.value,
    updateOptions?.label ?? options.defaults?.label,
  );
}

/**
 * Normalizes a text element's `updateUi` value: a string is shorthand for
 * `{ text }`.
 * @remarks
 * Checked at runtime, like {@link toProgressIndicatorUpdateOptions}: anything
 * that isn't a string or an object falls back to the element's defaults.
 */
function toTextUpdateOptions(
  raw: unknown,
): UiTextElementUpdateOptions | undefined {
  if (typeof raw === "string") return { text: raw };
  if (typeof raw === "object" && raw !== null) return raw;
  return undefined;
}

function drawTextElement(
  inventory: Container,
  options: UiTextElementDefinition,
  viewers: UiViewers,
  elementDescription: string,
  raw: unknown,
): void {
  const updateOptions = toTextUpdateOptions(raw);

  handleText(
    inventory,
    options,
    viewers,
    elementDescription,
    updateOptions?.text ?? options.defaults?.text,
  );
}

function drawButtonElement(
  inventory: Container,
  entity: Entity,
  viewers: UiViewers,
  options: UiButtonElementDefinition,
  updateOptions: UiButtonElementUpdateOptions | undefined,
  elementDescription: string,
  onPress: (presser: Player) => void,
): void {
  handleButton(
    inventory,
    entity.id,
    options.index,
    viewers,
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
  viewers: UiViewers,
  elements: Iterable<[string, UiElementDefinition]>,
  onPress: (elementId: string, presser: Player) => void,
): void {
  // Not getUiContainer: this runs every tick, and the redraw already warns
  // about an entity with no container.
  const inventory = entity.getComponent("inventory")?.container;
  if (!inventory) return;

  for (const [id, element] of elements) {
    if (element.type !== "button") continue;
    if (!isUiElementInContainer(element, inventory)) continue;
    checkButtonPress(
      inventory,
      entity.id,
      element.index,
      viewers,
      (presser) => {
        onPress(id, presser);
      },
    );
  }
}

// -- machine UIs --

function onMachineButtonPressed(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
  presser: Player,
  elementId: string,
): void {
  const { entity } = ui;
  if (!definition.hasCallback("onButtonPressed")) {
    redrawRequests.add(entity.id);
    return;
  }

  redrawAfterPress(
    entity.id,
    definition.callOnButtonPressedEvent(
      { ...Vector3Utils.floor(entity.location), dimension: entity.dimension },
      entity.id,
      presser.id,
      elementId,
    ),
    () =>
      entity.isValid &&
      openMachineUis.get(getMachineEntityBlockUniqueId(entity)) === ui,
  );
}

function checkMachineButtonPresses(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
): void {
  if (!definition.uiElements) return;

  checkButtonPresses(
    ui.entity,
    ui.viewers,
    definition.uiElements,
    (elementId, presser) => {
      onMachineButtonPressed(definition, ui, presser, elementId);
    },
  );
}

/**
 * Redraws a machine's storage bars, progress indicators, buttons and text into
 * its entity container. Calls the machine's optional `updateUi` handler (over
 * IPC) for dynamic per-element options, then dispatches each configured
 * element to its handler.
 * @remarks
 * Start this with {@link redrawUi}, so that concurrent redraws of the same
 * entity are prevented.
 *
 * Item slots are not drawn here; {@link updateItemSlots} handles them
 * synchronously, off the `updateUi` await.
 */
async function renderMachineUi(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
): Promise<void> {
  const { entity, viewers } = ui;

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

  // The UI may have closed, or been opened again, while updateUi ran.
  if (
    !entity.isValid ||
    openMachineUis.get(getMachineEntityBlockUniqueId(entity)) !== ui
  ) {
    return;
  }

  const progressIndicators = updateUiResult?.progressIndicators ?? {};
  const buttons = updateUiResult?.buttons ?? {};
  const storageBars = updateUiResult?.storageBars ?? {};
  const texts = updateUiResult?.texts ?? {};

  const inventory = getUiContainer(entity);
  if (!inventory) return;

  for (const [id, options] of definition.uiElements) {
    if (!isUiElementInContainer(options, inventory)) continue;

    const elementDescription = `the '${id}' element of '${definition.id}'`;

    switch (options.type) {
      case "storageBar": {
        const updateOptions = storageBars[id];

        handleBarItems(
          block,
          inventory,
          options.startIndex,
          viewers,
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
          viewers,
          elementDescription,
          progressIndicators[id],
        );
        break;
      case "button":
        drawButtonElement(
          inventory,
          entity,
          viewers,
          options,
          buttons[id],
          elementDescription,
          (presser) => {
            onMachineButtonPressed(definition, ui, presser, id);
          },
        );
        break;
      case "text":
        drawTextElement(
          inventory,
          options,
          viewers,
          elementDescription,
          texts[id],
        );
        break;
    }
  }
}

// A machine's UI is its entity's container. Track who has it open so the
// interval below can keep the UI up to date, and stop tracking once the last of
// them closes it. The Minecraft engine-side filters ensure the callbacks only
// run for machine entities opened by a player, avoiding per-event checks in
// script.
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

    const { ui, isFirstViewer } = openMachineUi(entity, player);
    // Someone else already has the UI open, so it is already drawn.
    if (!isFirstViewer) return;

    forgetUi(entity.id);
    redrawUi(entity, () => renderMachineUi(definition, ui));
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
    const ui = openMachineUis.get(uid);
    if (ui?.entity.id !== entity.id) return;

    // Capture anything done right before closing: an item slot change
    // (otherwise only synced back to the block during an update) or a button
    // press (otherwise only checked on the next tick).
    if (pruneUiViewers(ui.viewers)) {
      updateItemSlots(entity, ui.viewers, false);

      const machineId = getMachineIdFromEntityId(entity.typeId);
      if (machineId) {
        checkMachineButtonPresses(
          InternalRegisteredMachine.forceGetInternal(machineId),
          ui,
        );
      }
    }

    // Other players may still have it open.
    if (!closeUiForViewer(ui.viewers, e.closeSource.entity)) return;

    openMachineUis.delete(uid);
    forgetUi(entity.id);
  },
  {
    entityFilter: {
      families: ["fluffyalien_energisticscore:machine_entity"],
    },
  },
);

function tickMachineUis(): void {
  for (const [uid, ui] of openMachineUis) {
    tickUiSafely(ui.entity, () => {
      tickMachineUi(uid, ui);
    });
  }
}

function tickMachineUi(uid: string, ui: OpenMachineUi): void {
  const { entity, viewers } = ui;

  // entityContainerClosed handles the common case, but the entity may despawn
  // (non-persistent machines) or the players may leave while the UI is open, so
  // drop any stale entries here as well.
  if (
    !entity.isValid ||
    !pruneUiViewers(viewers) ||
    entity.hasTag(MACHINE_ENTITY_NO_UPDATE_UI_TAG)
  ) {
    openMachineUis.delete(uid);
    forgetUi(entity.id);
    return;
  }

  const machineId = getMachineIdFromEntityId(entity.typeId)!;
  const definition = InternalRegisteredMachine.forceGetInternal(machineId);

  checkMachineButtonPresses(definition, ui);

  if (system.currentTick % ITEM_SLOT_SYNC_INTERVAL === 0) {
    updateItemSlots(entity, viewers, false);
  }

  const requested = redrawRequests.delete(entity.id);
  if (!requested && !isRedrawDue(definition.updateInterval)) return;

  redrawUi(entity, () => renderMachineUi(definition, ui));
}

// -- standalone UIs --

function onStandaloneButtonPressed(
  session: OpenStandaloneUi,
  elementId: string,
  presser: Player,
): void {
  const { definition, entity } = session;
  if (!definition.hasCallback("onButtonPressed")) {
    redrawRequests.add(entity.id);
    return;
  }

  redrawAfterPress(
    entity.id,
    definition.callOnButtonPressedEvent(entity.id, presser.id, elementId),
    () => openStandaloneUis.get(entity.id) === session,
  );
}

function checkStandaloneButtonPresses(session: OpenStandaloneUi): void {
  checkButtonPresses(
    session.entity,
    session.viewers,
    session.definition.uiElements,
    (elementId, presser) => {
      onStandaloneButtonPressed(session, elementId, presser);
    },
  );
}

/**
 * Redraws a standalone UI's progress indicators, buttons and text into its
 * entity container, with the options from its `updateUi` handler (over IPC).
 * @remarks
 * Start this with {@link redrawUi}, so that concurrent redraws of the same
 * entity are prevented.
 *
 * Everyone viewing the UI shares its container, so it is drawn for one of
 * them: the one who opened it most recently.
 */
async function renderStandaloneUi(session: OpenStandaloneUi): Promise<void> {
  const { definition, entity, viewers } = session;

  const player = viewers.at(-1);
  if (!player) return;

  const updateUiResult = definition.hasCallback("updateUi")
    ? await definition.invokeUpdateUiHandler(entity.id, player.id)
    : null;

  // The UI may have closed, or been opened again, while updateUi ran.
  if (!entity.isValid || openStandaloneUis.get(entity.id) !== session) {
    return;
  }

  const progressIndicators = updateUiResult?.progressIndicators ?? {};
  const buttons = updateUiResult?.buttons ?? {};
  const texts = updateUiResult?.texts ?? {};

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
          viewers,
          elementDescription,
          progressIndicators[id],
        );
        break;
      case "button":
        drawButtonElement(
          inventory,
          entity,
          viewers,
          options,
          buttons[id],
          elementDescription,
          (presser) => {
            onStandaloneButtonPressed(session, id, presser);
          },
        );
        break;
      case "text":
        drawTextElement(
          inventory,
          options,
          viewers,
          elementDescription,
          texts[id],
        );
        break;
      case "storageBar":
      case "itemSlot":
        // Rejected at registration: they need a machine block.
        break;
    }
  }
}

// A standalone UI can use any entity type, so these see every entity container
// a player opens or closes, and most aren't standalone UIs. Telling them apart
// is a map lookup.
world.afterEvents.entityContainerOpened.subscribe(
  (e) => {
    const entity = e.entity;

    const definition = InternalRegisteredStandaloneUi.getByEntityTypeId(
      entity.typeId,
    );
    if (!definition) return;

    const player = e.openSource.entity as Player;

    const session = openStandaloneUis.get(entity.id);
    if (session && pruneUiViewers(session.viewers)) {
      addUiViewer(session.viewers, player);
      // updateUi is given the most recent viewer, which this player now is.
      redrawRequests.add(entity.id);
      return;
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

    const newSession: OpenStandaloneUi = {
      entity,
      viewers: [player],
      definition,
    };
    openStandaloneUis.set(entity.id, newSession);
    forgetUi(entity.id);

    redrawUi(entity, () => renderStandaloneUi(newSession));
  },
  {
    accessSourceFilter: {
      entityFilter: { type: "minecraft:player" },
    },
  },
);

world.afterEvents.entityContainerClosed.subscribe((e) => {
  // An entity's id is readable even once it is no longer valid, such as when
  // the add-on removed the entity to close the UI.
  const session = openStandaloneUis.get(e.entity.id);
  if (!session) return;

  // Capture a button press made right before closing.
  if (session.entity.isValid && pruneUiViewers(session.viewers)) {
    checkStandaloneButtonPresses(session);
  }

  // Other players may still have it open.
  if (!closeUiForViewer(session.viewers, e.closeSource.entity)) return;

  openStandaloneUis.delete(e.entity.id);
  forgetUi(e.entity.id);
});

function tickStandaloneUis(): void {
  for (const [entityId, session] of openStandaloneUis) {
    tickUiSafely(session.entity, () => {
      tickStandaloneUi(entityId, session);
    });
  }
}

function tickStandaloneUi(entityId: string, session: OpenStandaloneUi): void {
  const { entity, viewers, definition } = session;

  // entityContainerClosed handles the common case, but the players may leave
  // while the UI is open, so drop any stale entries here as well.
  if (!entity.isValid || !pruneUiViewers(viewers)) {
    openStandaloneUis.delete(entityId);
    forgetUi(entityId);
    return;
  }

  checkStandaloneButtonPresses(session);

  const requested = redrawRequests.delete(entityId);
  if (!requested && !isRedrawDue(definition.updateInterval)) return;

  redrawUi(entity, () => renderStandaloneUi(session));
}

// -- end standalone UIs --

/**
 * Runs one UI's work for this tick. An error is logged with
 * {@link logUiErrorOnce} rather than thrown.
 * @remarks
 * Every open UI is ticked from one interval callback, so an error escaping one
 * UI's tick would stop every UI after it from updating that tick too.
 */
function tickUiSafely(entity: Entity, tick: () => void): void {
  try {
    tick();
  } catch (e) {
    logUiErrorOnce(entity, e);
  }
}

system.runInterval(() => {
  tickMachineUis();
  tickStandaloneUis();
});
