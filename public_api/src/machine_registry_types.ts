import { DimensionLocation, RawMessage } from "@minecraft/server";
import { BaseIpcCallback } from "./common_registry_types.js";
import {
  StorageTypeTextureDescription,
  StorageTypeTexturePreset,
} from "./storage_type_registry_types.js";
import { MachineNetwork } from "./network.js";

// -- ui --

/**
 * Dynamic configuration options for a storage bar UI element.
 * @beta
 * @see {@link MachineDefinitionHandlers.updateUi}.
 */
export interface UiStorageBarElementUpdateOptions {
  /**
   * The type of this storage bar. Set to "_disabled" to disable the storage bar.
   * @beta
   * @default "_disabled"
   */
  type?: string;
  /**
   * Use this property to override the label of the storage bar.
   * @beta
   * @remarks
   * The label is set as the bar's name tag, after a formatting prefix. A name
   * tag longer than 255 bytes is truncated; a `§`, like other non-ASCII
   * characters, takes two or more.
   */
  label?: string;
  /**
   * The max amount to display on this on storage bar. Defaults to {@link MachineDefinitionDescription.maxStorage}.
   * @beta
   */
  max?: number;
  /**
   * Use this property to override the {@link StorageTypeDefinition.texture} for this storage bar.
   * @beta
   */
  textureOverride?: StorageTypeTextureDescription | StorageTypeTexturePreset;
}

/**
 * Options for defining a storage bar UI element.
 * @remarks
 * A storage bar element takes up 4 slots in an inventory,
 * so ensure that the machine's UI container is properly sized.
 * @beta
 */
export interface UiStorageBarElementDefinition {
  type: "storageBar";
  /**
   * The starting slot index of this element in the JSON UI.
   * @beta
   */
  startIndex: number;
  /**
   * The amount of item slots to use.
   * @beta
   * @default 4
   */
  size?: number;
  /**
   * Default values to fill in any `undefined` values returned by `updateUi`.
   * @beta
   */
  defaults?: UiStorageBarElementUpdateOptions;
}

/**
 * Options for defining an item slot UI element.
 * @remarks
 * This is used to store items without persistent entities.
 * If your machine uses a persistent entity, we recommend
 * accessing the entity's inventory directly rather than using this.
 *
 * A slot's contents are saved as a {@link MachineItemStack}, which keeps most of
 * an item but not all of it - a shulker box holding items, for one, comes back
 * out as an empty shulker box. Set
 * {@link UiItemSlotElementDefinition.allowedItems} to the items your machine
 * actually needs, so that a player cannot put something in a slot that won't
 * survive being stored.
 *
 * If a slot has to accept any item at all, keep it in a container you access
 * directly instead of using an item slot element: a persistent entity's, or,
 * for a machine whose UI is its block's own container (see
 * {@link MachineUiOptions.container}), a slot of that container
 * that no element uses.
 * @beta
 */
export interface UiItemSlotElementDefinition {
  type: "itemSlot";
  /**
   * The slot index of this element in the JSON UI.
   * @beta
   */
  index: number;
  /**
   * Only allow specific items in this slot.
   * @beta
   * @remarks
   * Highly recommended. Restricting a slot to what the machine needs also keeps
   * a player from putting in an item that cannot be stored intact - see the
   * remarks on {@link UiItemSlotElementDefinition}.
   */
  allowedItems?: string[];

  /**
   * The item ID to use when the slot is empty.
   * @beta
   * @default "fluffyalien_energisticscore:ui_empty_slot"
   */
  emptyItemId?: string;
}

/**
 * A progress indicator preset for the {@link UiProgressIndicatorElementDefinition} element definition.
 * @beta
 */
export type UiProgressIndicatorPreset = "arrow" | "flame";

/**
 * A progress indicator description for the {@link UiProgressIndicatorElementDefinition} element definition.
 * @beta
 */
export interface UiProgressIndicatorDescription {
  /**
   * An array of item IDs to use as frames for the progress indicator.
   * @beta
   * @remarks
   * All items must have the `fluffyalien_energisticscore:ui_item` tag.
   */
  frames: string[];
}

/**
 * Dynamic configuration options for a progress indicator UI element.
 * @beta
 * @see {@link MachineDefinitionHandlers.updateUi}.
 */
export interface UiProgressIndicatorElementUpdateOptions {
  /**
   * The frame of the progress indicator to display. Must be an integer from 0
   * to the indicator's maximum, inclusive.
   * @beta
   * @default 0
   */
  value?: number;
  /**
   * Hover text for the progress indicator, set as the frame item's name tag.
   * Formatting codes are allowed.
   * @beta
   * @remarks
   * Hover text only shows if the slot is drawn with a control that displays it,
   * such as `container_slot_nobg_noclick`. The `container_slot_nobg_nohover`
   * control never shows it.
   *
   * Labels longer than 252 bytes are truncated; a `§`, like other non-ASCII
   * characters, takes two or more.
   */
  label?: string;
}

/**
 * Options for defining a progress indicator UI element.
 * @beta
 */
export interface UiProgressIndicatorElementDefinition {
  type: "progressIndicator";
  /**
   * The indicator to display.
   * @beta
   */
  indicator: UiProgressIndicatorDescription | UiProgressIndicatorPreset;
  /**
   * The slot index of this element in the JSON UI.
   * @beta
   */
  index: number;
  /**
   * Default values to fill in any `undefined` values returned by `updateUi`.
   * @beta
   */
  defaults?: UiProgressIndicatorElementUpdateOptions;
}

/**
 * Dynamic configuration options for a button UI element.
 * @beta
 * @see {@link MachineDefinitionHandlers.updateUi}.
 */
export interface UiButtonElementUpdateOptions {
  /**
   * The item to use as the button.
   * @beta
   * @remarks
   * This is usually an item with the `fluffyalien_energisticscore:ui_item`
   * tag. Any other item, such as `minecraft:diamond`, is shown as a copy that
   * the player can't keep: it gets an extra, blank lore line that marks it as
   * a UI item, so it is removed if it ever leaves the container.
   * @default "fluffyalien_energisticscore:ui_empty_slot"
   */
  itemId?: string;
  /**
   * The name tag for the item.
   * @beta
   * @remarks
   * Formatting codes are allowed. Names longer than 252 bytes are truncated;
   * a `§`, like other non-ASCII characters, takes two or more.
   *
   * For text that isn't a button's, use a `text` element.
   */
  name?: string;
  /**
   * The item's lore: lines shown under its name in the hover text.
   * @beta
   * @remarks
   * Each line is a string or a `RawMessage`, so lines can be translated.
   * The game allows up to 100 lines of up to 1,000 characters each, including
   * the marker line an item shown as a copy gets. Lore past that can't be set:
   * the button shows an error item instead, and a warning is logged.
   */
  lore?: (RawMessage | string)[];
  /**
   * The stack size of the item. It is clamped to the item's maximum stack
   * size.
   * @beta
   * @default 1
   */
  amount?: number;
}

/**
 * Options for defining a button UI element.
 * @beta
 */
export interface UiButtonElementDefinition {
  type: "button";
  /**
   * The slot index of this element in the JSON UI.
   * @beta
   */
  index: number;
  /**
   * Default values to fill in any `undefined` values returned by `updateUi`.
   * @beta
   */
  defaults?: UiButtonElementUpdateOptions;
}

/**
 * Dynamic configuration options for a text UI element.
 * @beta
 * @see {@link MachineDefinitionHandlers.updateUi}, {@link StandaloneUiDefinitionHandlers.updateUi}.
 */
export interface UiTextElementUpdateOptions {
  /**
   * The text to show. Formatting codes are allowed.
   * @beta
   * @remarks
   * A text element holds about 100,000 characters. The first line is shown as
   * the item's name, which holds about 250 characters of plain text (each `§`
   * takes two), and the rest as its lore, in lines of up to 1,000 characters.
   * A first line or paragraph too long for that is split at a space where
   * possible, which shows as a line break; formatting codes carry over it.
   * Text that doesn't fit is cut off, with a warning in the content log.
   * @default ""
   */
  text?: string;
}

/**
 * Options for defining a text UI element: text for a JSON UI label to show,
 * such as a page of a book.
 * @beta
 * @remarks
 * The text is carried by the hover text (name and lore) of the item in the
 * element's slot, so draw it with the `container_slot_text` JSON UI element
 * rather than as a slot.
 */
export interface UiTextElementDefinition {
  type: "text";
  /**
   * The index of this element's slot in the JSON UI.
   * @beta
   */
  index: number;
  /**
   * Default values to fill in any `undefined` values returned by `updateUi`.
   * @beta
   */
  defaults?: UiTextElementUpdateOptions;
}

/**
 * See each element type for more information.
 * @beta
 */
export type UiElementDefinition =
  | UiStorageBarElementDefinition
  | UiItemSlotElementDefinition
  | UiProgressIndicatorElementDefinition
  | UiButtonElementDefinition
  | UiTextElementDefinition;

/**
 * UI element definitions keyed by element ID, as a machine or standalone UI
 * declares them.
 * @beta
 */
export type UiElementDefinitions = Record<string, UiElementDefinition>;

/**
 * The IDs of a UI's elements of one type.
 * @beta
 * @template TElements The UI's element definitions.
 * @template TType The element type.
 * @remarks
 * This is how the element IDs in `updateUi` results and `onButtonPressed` are
 * checked. Registering a definition written as an object literal infers its
 * elements, so a misspelled element ID, or one of the wrong type, is a
 * compile error in TypeScript. For element definitions whose IDs aren't
 * known, such as a `Record<string, UiElementDefinition>`, this is `string`.
 * An element whose type isn't known, such as one returned by a helper typed
 * as `UiElementDefinition`, counts as every type.
 */
export type UiElementIds<
  TElements extends UiElementDefinitions,
  TType extends UiElementDefinition["type"],
> = string extends keyof TElements
  ? string
  : {
      // TType is a single type, so this checks whether the element can be
      // one, which is what lets an element typed as the whole union through.
      [TId in keyof TElements & string]: TType extends TElements[TId]["type"]
        ? TId
        : never;
    }[keyof TElements & string];

/**
 * Updates for a UI's elements of one type in an `updateUi` result, keyed by
 * element ID.
 * @beta
 * @template TElements The UI's element definitions.
 * @template TType The element type.
 * @template TOptions The update options for that element type.
 * @remarks
 * Only accepts the IDs of elements of that type. See {@link UiElementIds}.
 */
export type UiElementUpdates<
  TElements extends UiElementDefinitions,
  TType extends UiElementDefinition["type"],
  TOptions,
> = [UiElementIds<TElements, TType>] extends [never]
  ? // No elements of this type, so nothing can be updated. An empty type
    // would accept any key without complaint.
    Record<string, never>
  : Partial<Record<UiElementIds<TElements, TType>, TOptions>>;

/**
 * Defines UI elements and their configuration for a machine or a standalone
 * UI.
 * @beta
 * @template TElements The UI's element definitions.
 * @see {@link MachineDefinitionDescription.ui}, {@link StandaloneUiDefinitionDescription.ui}.
 */
export interface UiOptions<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * The UI's elements, keyed by element ID. Element IDs can be anything; they
   * are how `updateUi` and the machine slot item functions refer to an
   * element.
   * @beta
   */
  elements: TElements;
}

/**
 * The parts of an `updateUi` handler's result that machines and standalone UIs
 * share.
 * @beta
 * @remarks
 * Any `undefined` values will be filled with the values provided in the
 * `defaults` property in the element definition (if applicable).
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link MachineUpdateUiHandlerRes}, {@link StandaloneUiUpdateUiHandlerRes}.
 */
export interface BaseUpdateUiHandlerRes<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * Updates for progress indicator elements, keyed by element ID. The value is
   * either the frame of the progress indicator, or options that also set its
   * label. A number is shorthand for `{ value: number }`.
   * @beta
   */
  progressIndicators?: UiElementUpdates<
    TElements,
    "progressIndicator",
    number | UiProgressIndicatorElementUpdateOptions
  >;
  /**
   * Updates for button elements, keyed by element ID.
   * @beta
   */
  buttons?: UiElementUpdates<TElements, "button", UiButtonElementUpdateOptions>;
  /**
   * Updates for text elements, keyed by element ID. The value is either the
   * text, or options holding it. A string is shorthand for `{ text: string }`.
   * @beta
   */
  texts?: UiElementUpdates<
    TElements,
    "text",
    string | UiTextElementUpdateOptions
  >;
}

// -- end ui --

// -- description --

/**
 * What holds a machine's UI.
 * @beta
 * @see {@link MachineUiOptions.container}.
 */
export type MachineUiContainer = "entity" | "block";

/**
 * Defines a machine's UI: its elements, and what holds them.
 * @beta
 * @template TElements The UI's element definitions.
 * @see {@link MachineDefinitionDescription.ui}.
 */
export interface MachineUiOptions<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> extends UiOptions<TElements> {
  /**
   * What holds the UI: an entity spawned for it (`"entity"`), or the machine
   * block's own container (`"block"`).
   * @beta
   * @remarks
   * `"block"` needs Minecraft 26.70 or later, and a machine block (format
   * version 1.26.20 or later) with a `minecraft:block_entity` component that
   * has a container. It can't be used with
   * {@link MachineDefinitionDescription.entityTypeId},
   * {@link MachineDefinitionDescription.defaultEntityNameTag} or
   * {@link MachineDefinitionDescription.persistentEntity}, since the machine
   * has no entity. See
   * [Block Entity UIs](https://fluffyalien1422.github.io/bedrock-energistics-core/api/documents/Guides.Block_Entity_UIs.html).
   * @default "entity"
   */
  container?: MachineUiContainer;
}

/**
 * Describes the core attributes of a machine.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface MachineDefinitionDescription<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * The ID of the machine block.
   * @beta
   */
  id: string;
  /**
   * The type ID of the machine entity, such as `"example:pulverizer_entity"`.
   * Defaults to the value of `id`.
   * @beta
   * @remarks
   * Only for machines whose UI is an entity's. See
   * {@link MachineUiOptions.container}.
   */
  entityTypeId?: string;
  /**
   * The name tag to give the machine entity when spawned. Defaults to the value of `id`.
   * @beta
   * @remarks
   * Only for machines whose UI is an entity's. See
   * {@link MachineUiOptions.container}.
   */
  defaultEntityNameTag?: string;
  /**
   * Is the machine entity persistent?
   * @beta
   * @remarks
   * See [Persistent Entities](https://fluffyalien1422.github.io/bedrock-energistics-core/api/documents/Guides.Persistent_Entities.html).
   *
   * Only for machines whose UI is an entity's. See
   * {@link MachineUiOptions.container}.
   */
  persistentEntity?: boolean;
  /**
   * Max amount of each storage type in this machine.
   * @beta
   * @default 6400
   */
  maxStorage?: number;
  /**
   * UI options for the machine.
   * @beta
   * @remarks
   * If this is `undefined`, then Bedrock Energistics Core will skip UI handling for this machine.
   */
  ui?: MachineUiOptions<TElements>;
  /**
   * How often the machine's UI is redrawn while it is open, in ticks. Must be
   * a positive integer.
   * @beta
   * @remarks
   * A button press always redraws the UI, once `onButtonPressed` has
   * finished, whatever this is set to. Item slots are synced every 4 ticks
   * regardless.
   * @default 4
   */
  updateInterval?: number;
}

// -- end description --

// -- common callback types --

/**
 * Base argument for machine callbacks.
 * @beta
 */
export interface MachineCallbackArg {
  /**
   * The dimension location of the machine.
   * @beta
   */
  blockLocation: DimensionLocation;
}

/**
 * Base type for machine callbacks.
 * @beta
 * @template TArg The argument type passed to the callback.
 * @template TReturn The return type of the callback.
 */
export type MachineCallback<
  TArg extends MachineCallbackArg,
  TReturn,
> = BaseIpcCallback<TArg, TReturn>;

// -- end common callback types --

// -- events --

/**
 * Base type for machine event callbacks.
 * @beta
 * @template TArg The argument type passed to the callback.
 */
export type MachineEventCallback<TArg extends MachineCallbackArg> =
  BaseIpcCallback<TArg, void>;

/**
 * Arguments for the `onButtonPressed` event callback.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link MachineDefinitionEvents.onButtonPressed}.
 */
export interface MachineOnButtonPressedEventArg<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> extends MachineCallbackArg {
  /**
   * The ID of the player who "pressed" the button.
   * @beta
   */
  playerId: string;
  /**
   * The ID of the machine entity (its `Entity.id`, for `world.getEntity`).
   * @beta
   * @remarks
   * `undefined` if the machine's UI is its block's own container, since the
   * machine has no entity. See {@link MachineUiOptions.container}.
   */
  entityId?: string;
  /**
   * The ID of the button element.
   * @beta
   */
  elementId: UiElementIds<TElements, "button">;
}

/**
 * Arguments for the `onStorageSet` event callback.
 * @beta
 * @see {@link MachineDefinitionEvents.onStorageSet}.
 */
export interface MachineOnStorageSetEventArg extends MachineCallbackArg {
  /**
   * The storage type ID that was set.
   * @beta
   */
  type: string;
  /**
   * The new amount of this storage type.
   * @beta
   */
  value: number;
}

/**
 * Event callbacks for a machine.
 * @beta
 * @remarks
 * Events are called after a certain trigger has happened. Unlike handlers, these callbacks cannot modify what Bedrock Energistics Core does since they are called after the event has already occured.
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface MachineDefinitionEvents<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * Called after a UI button has been pressed.
   * @beta
   * @remarks
   * The UI is redrawn once this callback has finished, so the redraw shows
   * whatever it changed, including after an `await`. If the callback takes
   * longer than 20 ticks, the UI is redrawn then instead, and anything it
   * changes afterwards shows at the next interval redraw.
   * @see {@link UiButtonElementDefinition}.
   */
  onButtonPressed?: MachineEventCallback<
    MachineOnButtonPressedEventArg<TElements>
  >;
  /**
   * Called after a network has completed sending machine storage allocations.
   * @beta
   */
  onNetworkAllocationCompleted?: MachineEventCallback<MachineOnNetworkAllocationCompletedEventArg>;
  /**
   * Called after the machine's storage has been set via `setMachineStorage`.
   * @beta
   */
  onStorageSet?: MachineEventCallback<MachineOnStorageSetEventArg>;
}

/**
 * Union type of all machine event names.
 * @beta
 * @see {@link MachineDefinitionEvents}.
 */
export type MachineEventName = keyof MachineDefinitionEvents;

// -- end events --

// -- handlers --

/**
 * Arguments passed to the `receive` handler callback.
 * @see {@link MachineDefinitionHandlers.receive}.
 * @beta
 */
export interface MachineReceiveHandlerArg extends MachineCallbackArg {
  /**
   * The ID of the storage type being received.
   * @beta
   */
  receiveType: string;
  /**
   * The amount of the storage type being received.
   * @beta
   */
  receiveAmount: number;
}

/**
 * The return type of the `receive` handler callback.
 * @see {@link MachineDefinitionHandlers.receive}.
 * @beta
 */
export interface MachineReceiveHandlerRes {
  /**
   * Override the amount to receive.
   * @beta
   */
  amount?: number;

  /**
   * Should the API handle setting machine storage?
   * @beta
   * @remarks
   * Note that the API setting incurs a tick delay. For blocks where the tick order is important, this can help avoid race-conditions.
   * @default true
   */
  handleStorage?: boolean;
}

/**
 * Arguments passed to the `updateUi` handler callback.
 * @beta
 * @see {@link MachineDefinitionHandlers.updateUi}.
 */
export interface MachineUpdateUiHandlerArg extends MachineCallbackArg {
  /**
   * The ID of the machine entity whose UI is being updated (its `Entity.id`,
   * for `world.getEntity`).
   * @beta
   * @remarks
   * `undefined` if the machine's UI is its block's own container, since the
   * machine has no entity. See {@link MachineUiOptions.container}.
   */
  entityId?: string;
}

/**
 * The return type of the `updateUi` handler callback.
 * @beta
 * @remarks
 * Any `undefined` values will be filled with the values provided in the `defaults` property in the element definition (if applicable).
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link MachineDefinitionHandlers.updateUi}.
 */
export interface MachineUpdateUiHandlerRes<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> extends BaseUpdateUiHandlerRes<TElements> {
  /**
   * Updates for storage bar elements, keyed by element ID.
   * @beta
   */
  storageBars?: UiElementUpdates<
    TElements,
    "storageBar",
    UiStorageBarElementUpdateOptions
  >;
}

/**
 * Statistics about a storage type's availability on a network before and after distribution.
 * @beta
 * @see {@link MachineDefinitionEvents.onNetworkAllocationCompleted}.
 */
export interface NetworkStorageTypeData {
  /**
   * The amount of this storage type that was available on this network *before* distribution.
   * @beta
   */
  before: number;

  /**
   * The amount of this storage type that was available on this network *after* distribution.
   * @beta
   */
  after: number;
}

/**
 * Arguments passed to the `onNetworkAllocationCompleted` event callback.
 * @beta
 * @see {@link MachineDefinitionEvents.onNetworkAllocationCompleted}.
 */
export interface MachineOnNetworkAllocationCompletedEventArg extends MachineCallbackArg {
  /**
   * The network that has triggered this event.
   * @beta
   */
  network: MachineNetwork;
  /**
   * Statistics about the network's storage type's availability on a network before and after distribution.
   * @beta
   */
  allocationData: NetworkStorageTypeData;
}

/**
 * Handler callbacks for a machine.
 * @beta
 * @remarks
 * Handlers are callbacks that respond to certain Bedrock Energistics Core events.
 * These callbacks return responses that tell Bedrock Energistics Core what to do.
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface MachineDefinitionHandlers<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * Called during machine UI updates.
   * @beta
   * @remarks
   * This handler may be used to set any dynamic options for a machine UI.
   */
  updateUi?: MachineCallback<
    MachineUpdateUiHandlerArg,
    MachineUpdateUiHandlerRes<TElements>
  >;
  /**
   * Called before a machine receives a storage type during allocation.
   * @beta
   * @remarks
   * This is called during allocation and may override the amount that the machine gets allocated.
   * This is not called when `setMachineStorage` is called.
   * Use {@link MachineDefinitionEvents.onStorageSet} for that event.
   */
  receive?: MachineCallback<MachineReceiveHandlerArg, MachineReceiveHandlerRes>;
}

/**
 * Union type of all machine handler names.
 * @beta
 * @see {@link MachineDefinitionHandlers}.
 */
export type MachineHandlerName = keyof MachineDefinitionHandlers;

// -- end handlers --

// -- registered machine --

/**
 * Union type of all machine callback names.
 * @beta
 * @see {@link MachineEventName}, {@link MachineDefinitionEvents}, {@link MachineHandlerName}, {@link MachineDefinitionHandlers}.
 */
export type MachineCallbackName = MachineEventName | MachineHandlerName;

/**
 * Complete machine definition.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface MachineDefinition<
  TElements extends UiElementDefinitions = UiElementDefinitions,
> {
  /**
   * Describes the core attributes of the machine.
   * @beta
   */
  description: MachineDefinitionDescription<TElements>;
  /**
   * Handler callbacks for the machine.
   * @beta
   * @remarks
   * Handlers are callbacks that respond to certain Bedrock Energistics Core events.
   * These callbacks return responses that tell Bedrock Energistics Core what to do.
   */
  handlers?: MachineDefinitionHandlers<TElements>;
  /**
   * Event callbacks for the machine.
   * @beta
   * @remarks
   * Events are called after a certain trigger has happened. Unlike handlers, these callbacks cannot modify what Bedrock Energistics Core does since they are called after the event has already occured.
   */
  events?: MachineDefinitionEvents<TElements>;
}

// -- end registered machine --
