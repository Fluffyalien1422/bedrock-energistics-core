/**
 * A UI is a container: a machine block's own container, for a machine
 * registered with `ui.container: "block"`; otherwise the container of a backing
 * entity, either a machine's entity (see machine.ts) or the entity of a
 * standalone UI that a dependent add-on spawns.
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

import {
  Block,
  Container,
  Entity,
  Player,
  system,
  world,
} from "@minecraft/server";
import {
  BaseUpdateUiHandlerRes,
  MACHINE_ENTITY_NO_UPDATE_UI_TAG,
  UiElementDefinition,
  UiProgressIndicatorElementUpdateOptions,
  UiTextElementUpdateOptions,
} from "@/public_api/src";
import { getMachineEntityBlockUniqueId } from "@/public_api/src/machine_data_internal";
import { getBlockUniqueId, UI_EMPTY_SLOT_ITEM_ID } from "../data";
import { logWarn, raise } from "../log";
import {
  getMachineIdFromEntityId,
  InternalRegisteredMachine,
} from "../machine_registry";
import { InternalRegisteredStandaloneUi } from "../standalone_ui_registry";
import {
  markBlockUiReleasedByBreak,
  recordBlockUiLeftOpen,
  recordBlockUiOpened,
  recordBlockUiReleased,
} from "./block_ui_drops";
import { checkButtonPress, forgetDrawnButtons, handleButton } from "./buttons";
import { openMachineUi, updateItemSlots } from "./item_slots";
import {
  addUiViewer,
  checkUiContainerSize,
  clearBlockUiElementSlots,
  closeUiForViewer,
  getMachineUiContainer,
  getUiContainer,
  isMachineUiValid,
  isUiElementInContainer,
  OpenMachineUi,
  OpenStandaloneUi,
  openMachineUis,
  openStandaloneUis,
  peekMachineUiContainer,
  pruneUiViewers,
  UiViewers,
  warnContainerWithoutBlockUiOnce,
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

// Per-UI state below is keyed by a UI key: a standalone UI's entity id, or a
// machine UI's key (see OpenMachineUi).

/**
 * Keys of the UIs currently being redrawn.
 * @see {@link redrawUi}
 */
const redrawingUis = new Set<string>();

/**
 * Keys of the UIs that should be redrawn as soon as possible, whatever their
 * interval: a button was pressed (see {@link redrawAfterPress}), or a redraw
 * was asked for while another was still in progress.
 */
const redrawRequests = new Set<string>();

/**
 * Keys of the UIs that have failed to update since they were opened.
 * @see {@link logUiErrorOnce}
 */
const failedUis = new Set<string>();

/**
 * Logs an error from updating a UI, the first time one happens since the UI
 * was opened.
 * @remarks
 * A UI is updated every few ticks, so an error that doesn't go away would
 * otherwise fill the content log.
 * @param uiName Names the UI in the warning, e.g. "the machine
 * 'example:pulverizer'".
 */
function logUiErrorOnce(uiKey: string, uiName: string, error: unknown): void {
  if (failedUis.has(uiKey)) return;
  failedUis.add(uiKey);
  logWarn(`Failed to update the UI of ${uiName}: ${String(error)}`);
}

/**
 * Names a standalone UI's entity in warnings. Its type can't be read once the
 * entity is no longer valid, so its id is used then.
 */
function standaloneUiName(entity: Entity): string {
  return `the entity '${entity.isValid ? entity.typeId : entity.id}'`;
}

/**
 * Names a machine UI in warnings.
 */
function machineUiName(ui: OpenMachineUi): string {
  return `the machine '${ui.machineId}'`;
}

/**
 * Forgets everything kept about a UI. Call this when the UI opens or stops
 * being tracked.
 */
function forgetUi(uiKey: string): void {
  forgetDrawnButtons(uiKey);
  redrawRequests.delete(uiKey);
  failedUis.delete(uiKey);
}

/**
 * Whether a UI with this redraw interval is due for a redraw on this tick.
 */
function isRedrawDue(updateInterval: number): boolean {
  return system.currentTick % updateInterval === 0;
}

/**
 * Starts redrawing a UI. If a redraw is already in progress, the UI is redrawn
 * again on the first tick after it finishes instead.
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
function redrawUi(
  uiKey: string,
  uiName: string,
  render: () => Promise<void>,
): void {
  if (redrawingUis.has(uiKey)) {
    redrawRequests.add(uiKey);
    return;
  }

  redrawingUis.add(uiKey);
  void (async (): Promise<void> => {
    try {
      await render();
    } catch (e) {
      logUiErrorOnce(uiKey, uiName, e);
    } finally {
      redrawingUis.delete(uiKey);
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
  uiKey: string,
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
      if (isStillOpen()) redrawRequests.add(uiKey);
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

/**
 * Draws an element of a type that machines and standalone UIs both have: a
 * progress indicator, a button or text.
 * @param updates The UI's `updateUi` result, or `null` if it has no handler.
 * @param onButtonPressed Called with the presser when a button is pressed.
 */
function drawSharedElement(
  inventory: Container,
  uiKey: string,
  viewers: UiViewers,
  id: string,
  element: UiElementDefinition,
  updates: BaseUpdateUiHandlerRes | null,
  elementDescription: string,
  onButtonPressed: (presser: Player) => void,
): void {
  switch (element.type) {
    case "progressIndicator": {
      const options = toProgressIndicatorUpdateOptions(
        updates?.progressIndicators?.[id],
      );
      handleProgressIndicator(
        inventory,
        element,
        viewers,
        elementDescription,
        options?.value ?? element.defaults?.value,
        options?.label ?? element.defaults?.label,
      );
      break;
    }
    case "button": {
      const options = updates?.buttons?.[id];
      handleButton(
        inventory,
        uiKey,
        element.index,
        viewers,
        elementDescription,
        {
          itemId:
            options?.itemId ??
            element.defaults?.itemId ??
            UI_EMPTY_SLOT_ITEM_ID,
          name: options?.name ?? element.defaults?.name,
          lore: options?.lore ?? element.defaults?.lore,
          amount: options?.amount ?? element.defaults?.amount,
        },
        onButtonPressed,
      );
      break;
    }
    case "text": {
      const options = toTextUpdateOptions(updates?.texts?.[id]);
      handleText(
        inventory,
        element,
        viewers,
        elementDescription,
        options?.text ?? element.defaults?.text,
      );
      break;
    }
    case "storageBar":
    case "itemSlot":
      // Machine-only: renderMachineUi draws storage bars, and updateItemSlots
      // syncs item slots.
      break;
  }
}

/**
 * Checks every button of a UI for a press.
 * @param inventory The UI's container. Not read through getUiContainer or
 * getMachineUiContainer: this runs every tick, and the redraw already warns
 * about a UI with no container.
 */
function checkButtonPresses(
  uiKey: string,
  inventory: Container | undefined,
  viewers: UiViewers,
  elements: Iterable<[string, UiElementDefinition]>,
  onPress: (elementId: string, presser: Player) => void,
): void {
  if (!inventory) return;

  for (const [id, element] of elements) {
    if (element.type !== "button") continue;
    if (!isUiElementInContainer(element, inventory)) continue;
    checkButtonPress(inventory, uiKey, element.index, viewers, (presser) => {
      onPress(id, presser);
    });
  }
}

// -- machine UIs --

function onMachineButtonPressed(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
  presser: Player,
  elementId: string,
): void {
  if (!definition.hasCallback("onButtonPressed")) {
    redrawRequests.add(ui.key);
    return;
  }

  redrawAfterPress(
    ui.key,
    definition.callOnButtonPressedEvent(
      { ...ui.block.location, dimension: ui.block.dimension },
      ui.entity?.id,
      presser.id,
      elementId,
    ),
    () => isMachineUiValid(ui) && openMachineUis.get(ui.key) === ui,
  );
}

function checkMachineButtonPresses(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
): void {
  if (!definition.uiElements) return;

  checkButtonPresses(
    ui.key,
    peekMachineUiContainer(ui),
    ui.viewers,
    definition.uiElements,
    (elementId, presser) => {
      onMachineButtonPressed(definition, ui, presser, elementId);
    },
  );
}

/**
 * Redraws a machine's storage bars, progress indicators, buttons and text into
 * its UI container. Calls the machine's optional `updateUi` handler (over IPC)
 * for dynamic per-element options, then dispatches each configured element to
 * its handler.
 * @remarks
 * Start this with {@link redrawUi}, so that concurrent redraws of the same UI
 * are prevented.
 *
 * Item slots are not drawn here; {@link updateItemSlots} handles them
 * synchronously, off the `updateUi` await.
 */
async function renderMachineUi(
  definition: InternalRegisteredMachine,
  ui: OpenMachineUi,
): Promise<void> {
  const { block, viewers } = ui;

  if (ui.entity?.hasTag(MACHINE_ENTITY_NO_UPDATE_UI_TAG)) {
    return;
  }

  if (!definition.uiElements) {
    raise(
      `Failed to update UI for the machine '${definition.id}'. It does not have 'description.ui' defined.`,
    );
  }

  if (!isMachineUiValid(ui)) {
    raise(
      `Failed to update UI for the machine '${definition.id}'. The machine block does not exist or is not the expected block type, or its entity no longer exists.`,
    );
  }

  const updateUiResult = definition.hasCallback("updateUi")
    ? await definition.invokeUpdateUiHandler(block, ui.entity?.id)
    : null;

  // The UI may have closed, or been opened again, while updateUi ran.
  if (!isMachineUiValid(ui) || openMachineUis.get(ui.key) !== ui) {
    return;
  }

  const inventory = getMachineUiContainer(ui);
  if (!inventory) return;

  for (const [id, options] of definition.uiElements) {
    if (!isUiElementInContainer(options, inventory)) continue;

    const elementDescription = `the '${id}' element of '${definition.id}'`;

    if (options.type !== "storageBar") {
      drawSharedElement(
        inventory,
        ui.key,
        viewers,
        id,
        options,
        updateUiResult,
        elementDescription,
        (presser) => {
          onMachineButtonPressed(definition, ui, presser, id);
        },
      );
      continue;
    }

    const updateOptions = updateUiResult?.storageBars?.[id];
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
  }
}

/**
 * Records that a player has opened a machine's UI, and draws it if nobody else
 * already has it open.
 * @param entity The entity whose container is the UI, or `undefined` if the UI
 * is the block's own container.
 */
function onMachineUiOpened(
  definition: InternalRegisteredMachine,
  block: Block,
  entity: Entity | undefined,
  container: Container | undefined,
  player: Player,
): void {
  if (container && definition.uiElements) {
    checkUiContainerSize(
      entity
        ? { kind: "entity", typeId: entity.typeId }
        : { kind: "block", typeId: block.typeId },
      container,
      definition.uiElements,
      // A persistent entity's container and a block's own keep their items,
      // so the add-on may keep its own in slots no element uses.
      !!entity && !definition.persistentEntity,
      `the machine '${definition.id}'`,
    );
  }

  const { ui, isFirstViewer } = openMachineUi(
    block,
    definition.id,
    entity,
    player,
  );
  // Someone else already has the UI open, so it is already drawn.
  if (!isFirstViewer) return;

  if (!entity) recordBlockUiOpened(ui.key);
  forgetUi(ui.key);
  redrawUi(ui.key, machineUiName(ui), () => renderMachineUi(definition, ui));
}

/**
 * Stops tracking a machine UI. If the UI is the block's own container, also
 * empties the slots its elements draw into, so that a machine nobody has open
 * doesn't hold them: breaking it drops nothing extra, and the next time it
 * opens, its item slots are seeded from the block. Its other slots belong to
 * the add-on and keep their items.
 * @remarks
 * Call this after syncing the UI's item slots back to the block one last time,
 * where that is still possible.
 */
function releaseMachineUi(ui: OpenMachineUi): void {
  openMachineUis.delete(ui.key);
  forgetUi(ui.key);
  if (ui.entity) return;

  if (!ui.block.isValid) {
    // The block is unloaded, so its container can't be emptied until it loads
    // again.
    recordBlockUiLeftOpen(ui.key);
    return;
  }

  recordBlockUiReleased(ui.key);
  if (ui.block.typeId !== ui.machineId) {
    // The block was broken or replaced, and the game dropped what its
    // container showed.
    markBlockUiReleasedByBreak(ui.key);
    return;
  }

  const elements = InternalRegisteredMachine.getInternal(
    ui.machineId,
  )?.uiElements;
  if (elements) clearBlockUiElementSlots(ui.block, elements);
}

/**
 * Records that a player has closed a machine's UI, and stops tracking it if
 * they were the last to have it open.
 */
function onMachineUiClosed(
  ui: OpenMachineUi,
  closer: Entity | undefined,
): void {
  // Capture anything done right before closing: an item slot change
  // (otherwise only synced back to the block during an update) or a button
  // press (otherwise only checked on the next tick).
  if (isMachineUiValid(ui) && pruneUiViewers(ui.viewers)) {
    updateItemSlots(ui, false);
    checkMachineButtonPresses(
      InternalRegisteredMachine.forceGetInternal(ui.machineId),
      ui,
    );
  }

  // Other players may still have it open.
  if (!closeUiForViewer(ui.viewers, closer)) return;

  releaseMachineUi(ui);
}

// A machine's UI is the container of its entity, or of its block if the block
// has one. Track who has it open so the interval below can keep the UI up to
// date, and stop tracking once the last of them closes it. The Minecraft
// engine-side filters ensure the callbacks only run for machine entities or
// blocks opened by a player, avoiding per-event checks in script.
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

    const block = entity.dimension.getBlock(entity.location);
    if (!block) {
      raise(
        `Failed to open the UI of the entity '${entity.typeId}' (machine: '${machineId}'). The block at its location is not loaded.`,
      );
    }

    onMachineUiOpened(
      InternalRegisteredMachine.forceGetInternal(machineId),
      block,
      entity,
      getUiContainer(entity),
      player,
    );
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

    const ui = openMachineUis.get(getMachineEntityBlockUniqueId(entity));
    if (ui?.entity?.id !== entity.id) return;

    onMachineUiClosed(ui, e.closeSource.entity);
  },
  {
    entityFilter: {
      families: ["fluffyalien_energisticscore:machine_entity"],
    },
  },
);

world.afterEvents.blockContainerOpened.subscribe(
  (e) => {
    const block = e.block;
    const player = e.openSource.entity as Player;

    const definition = InternalRegisteredMachine.forceGetInternal(block.typeId);
    if (definition.uiContainer !== "block") {
      warnContainerWithoutBlockUiOnce(definition.id);
      return;
    }

    onMachineUiOpened(
      definition,
      block,
      undefined,
      block.getComponent("inventory")?.container,
      player,
    );
  },
  {
    blockFilter: {
      includeTags: ["fluffyalien_energisticscore:machine"],
    },
    accessSourceFilter: {
      entityFilter: { type: "minecraft:player" },
    },
  },
);

// Not filtered by tag: when a machine is broken with its UI open, this fires
// for the block that replaced it.
world.afterEvents.blockContainerClosed.subscribe((e) => {
  const ui = openMachineUis.get(getBlockUniqueId(e.block));
  if (!ui || ui.entity) return;

  onMachineUiClosed(ui, e.closeSource.entity);
});

function tickMachineUis(): void {
  for (const ui of openMachineUis.values()) {
    tickUiSafely(ui.key, machineUiName(ui), () => {
      tickMachineUi(ui);
    });
  }
}

function tickMachineUi(ui: OpenMachineUi): void {
  // The close events handle the common case, but the entity may despawn
  // (non-persistent machines), the block may be broken or replaced, or the
  // players may leave while the UI is open, so drop any stale entries here as
  // well.
  if (
    !isMachineUiValid(ui) ||
    ui.entity?.hasTag(MACHINE_ENTITY_NO_UPDATE_UI_TAG)
  ) {
    releaseMachineUi(ui);
    return;
  }

  if (!pruneUiViewers(ui.viewers)) {
    // Its last viewers left without closing it, e.g. by leaving the game.
    // Keep what they did before releasing it.
    updateItemSlots(ui, false);
    releaseMachineUi(ui);
    return;
  }

  const definition = InternalRegisteredMachine.forceGetInternal(ui.machineId);

  checkMachineButtonPresses(definition, ui);

  if (system.currentTick % ITEM_SLOT_SYNC_INTERVAL === 0) {
    updateItemSlots(ui, false);
  }

  const requested = redrawRequests.delete(ui.key);
  if (!requested && !isRedrawDue(definition.updateInterval)) return;

  redrawUi(ui.key, machineUiName(ui), () => renderMachineUi(definition, ui));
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
    session.entity.id,
    session.entity.getComponent("inventory")?.container,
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

  const inventory = getUiContainer(entity);
  if (!inventory) return;

  for (const [id, options] of definition.uiElements) {
    if (!isUiElementInContainer(options, inventory)) continue;

    // Storage bars and item slots are rejected at registration.
    drawSharedElement(
      inventory,
      entity.id,
      viewers,
      id,
      options,
      updateUiResult,
      `the '${id}' element of the standalone UI '${definition.id}'`,
      (presser) => {
        onStandaloneButtonPressed(session, id, presser);
      },
    );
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
        { kind: "entity", typeId: entity.typeId },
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

    redrawUi(entity.id, standaloneUiName(entity), () =>
      renderStandaloneUi(newSession),
    );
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
    tickUiSafely(entityId, standaloneUiName(session.entity), () => {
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

  redrawUi(entityId, standaloneUiName(entity), () =>
    renderStandaloneUi(session),
  );
}

// -- end standalone UIs --

/**
 * Runs one UI's work for this tick. An error is logged with
 * {@link logUiErrorOnce} rather than thrown.
 * @remarks
 * Every open UI is ticked from one interval callback, so an error escaping one
 * UI's tick would stop every UI after it from updating that tick too.
 */
function tickUiSafely(uiKey: string, uiName: string, tick: () => void): void {
  try {
    tick();
  } catch (e) {
    logUiErrorOnce(uiKey, uiName, e);
  }
}

system.runInterval(() => {
  tickMachineUis();
  tickStandaloneUis();
});
