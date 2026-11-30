import { BaseIpcCallback } from "./common_registry_types.js";
import { ItemMachine } from "./item_machine.js";

/**
 * Describes the core attributes of an item machine.
 * @beta
 */
export interface ItemMachineDefinitionDescription {
  /**
   * The ID of the item machine. There must be an item with this ID.
   * @beta
   */
  id: string;
  /**
   * Max amount of each storage type in this item machine.
   * @beta
   * @default 6400
   */
  maxStorage?: number;
  /**
   * Default I/O for the item machine. This is used to fill in any `undefined`
   * values returned by `getIo`, and is the I/O of every item of this type if
   * there is no `getIo` handler.
   * @beta
   */
  defaultIo?: ItemMachineGetIoHandlerRes;
}

// common callback types

/**
 * Base argument for item machine callbacks.
 * @beta
 */
export interface ItemMachineCallbackArg {
  /**
   * The item machine the callback is about.
   * @beta
   */
  itemMachine: ItemMachine;
}

/**
 * Base type for item machine callbacks.
 * @beta
 * @template TArg The argument type passed to the callback.
 * @template TReturn The return type of the callback.
 */
export type ItemMachineCallback<
  TArg extends ItemMachineCallbackArg,
  TReturn,
> = BaseIpcCallback<TArg, TReturn>;

/**
 * Base type for item machine event callbacks.
 * @beta
 * @template TArg The argument type passed to the callback.
 */
export type ItemMachineEventCallback<TArg extends ItemMachineCallbackArg> =
  BaseIpcCallback<TArg, void>;

// handlers

/**
 * The return type of the `getIo` handler callback, and the type of
 * {@link ItemMachineDefinitionDescription.defaultIo}.
 * @beta
 * @see {@link ItemMachineDefinitionHandlers.getIo}.
 */
export interface ItemMachineGetIoHandlerRes {
  /**
   * Accept any storage type. If this is `true`, `categories` and `types` are ignored.
   * @beta
   */
  acceptsAny?: boolean;
  /**
   * Accepted storage type categories.
   * @beta
   */
  categories?: string[];
  /**
   * Accepted storage types.
   * @beta
   */
  types?: string[];
}

/**
 * Handler callbacks for an item machine.
 * @beta
 * @remarks
 * Handlers are callbacks that respond to certain Bedrock Energistics Core
 * events. These callbacks return responses that tell Bedrock Energistics Core
 * what to do.
 */
export interface ItemMachineDefinitionHandlers {
  /**
   * Called to get the I/O of a specific item machine, so that it can differ
   * between items of the same type.
   * @beta
   * @remarks
   * Anything left `undefined` falls back to
   * {@link ItemMachineDefinitionDescription.defaultIo}.
   */
  getIo?: ItemMachineCallback<
    ItemMachineCallbackArg,
    ItemMachineGetIoHandlerRes
  >;
}

/**
 * Union type of all item machine handler names.
 * @beta
 * @see {@link ItemMachineDefinitionHandlers}.
 */
export type ItemMachineHandlerName = keyof ItemMachineDefinitionHandlers;

// events

/**
 * Arguments for the `onStorageSet` event callback.
 * @beta
 * @see {@link ItemMachineDefinitionEvents.onStorageSet}.
 */
export interface ItemMachineOnStorageSetEventArg extends ItemMachineCallbackArg {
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
 * Event callbacks for an item machine.
 * @beta
 * @remarks
 * Events are called after a certain trigger has happened. Unlike handlers,
 * these callbacks cannot modify what Bedrock Energistics Core does since they
 * are called after the event has already occured.
 */
export interface ItemMachineDefinitionEvents {
  /**
   * Called after the item machine's storage has been set.
   * @beta
   */
  onStorageSet?: ItemMachineEventCallback<ItemMachineOnStorageSetEventArg>;
}

/**
 * Union type of all item machine event names.
 * @beta
 * @see {@link ItemMachineDefinitionEvents}.
 */
export type ItemMachineEventName = keyof ItemMachineDefinitionEvents;

// definition

/**
 * Union type of all item machine callback names.
 * @beta
 * @see {@link ItemMachineEventName}, {@link ItemMachineDefinitionEvents}, {@link ItemMachineHandlerName}, {@link ItemMachineDefinitionHandlers}.
 */
export type ItemMachineCallbackName =
  ItemMachineHandlerName | ItemMachineEventName;

/**
 * Complete item machine definition.
 * @beta
 * @see {@link registerItemMachine}.
 */
export interface ItemMachineDefinition {
  /**
   * Describes the core attributes of the item machine.
   * @beta
   */
  description: ItemMachineDefinitionDescription;
  /**
   * Handler callbacks for the item machine.
   * @beta
   */
  handlers?: ItemMachineDefinitionHandlers;
  /**
   * Event callbacks for the item machine.
   * @beta
   */
  events?: ItemMachineDefinitionEvents;
}
