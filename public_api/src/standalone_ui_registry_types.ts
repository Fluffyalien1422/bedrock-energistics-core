import { BaseIpcCallback } from "./common_registry_types.js";
import {
  UiButtonElementDefinition,
  UiButtonElementUpdateOptions,
  UiElementIds,
  UiElementUpdates,
  UiOptions,
  UiProgressIndicatorElementDefinition,
  UiProgressIndicatorElementUpdateOptions,
  UiTextElementDefinition,
  UiTextElementUpdateOptions,
} from "./machine_registry_types.js";

/**
 * The UI element types a standalone UI supports. Storage bars and item slots
 * read a machine block's data, so they need a machine.
 * @beta
 */
export type StandaloneUiElementDefinition =
  | UiProgressIndicatorElementDefinition
  | UiButtonElementDefinition
  | UiTextElementDefinition;

/**
 * Standalone UI element definitions keyed by element ID.
 * @beta
 */
export type StandaloneUiElementDefinitions = Record<
  string,
  StandaloneUiElementDefinition
>;

// -- description --

/**
 * Describes the core attributes of a standalone UI.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface StandaloneUiDefinitionDescription<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
> {
  /**
   * The ID of the standalone UI, such as `"example:journal"`.
   * @beta
   */
  id: string;
  /**
   * The type ID of the entity whose container is this UI, such as
   * `"example:journal_ui"`.
   * @beta
   * @remarks
   * The entity needs a `minecraft:inventory` component with exactly as many
   * slots as the elements use. Each entity type can belong to only one
   * standalone UI, and can't also be a machine's entity.
   */
  entityTypeId: string;
  /**
   * The UI's elements.
   * @beta
   * @remarks
   * Only `button`, `progressIndicator` and `text` elements are supported.
   * Storage bars and item slots read a machine block's data, so they need a
   * machine.
   */
  ui: UiOptions<TElements>;
  /**
   * How often the UI is redrawn while it is open, in ticks. Must be a positive
   * integer.
   * @beta
   * @remarks
   * A button press always redraws the UI, once `onButtonPressed` has
   * finished, whatever this is set to. So a UI whose contents only change
   * when a button is pressed can use a long interval.
   * @default 4
   */
  updateInterval?: number;
}

// -- end description --

// -- callbacks --

/**
 * Base argument for standalone UI callbacks.
 * @beta
 */
export interface StandaloneUiCallbackArg {
  /**
   * The ID of the entity whose container is the UI (its `Entity.id`, for
   * `world.getEntity`).
   * @beta
   */
  entityId: string;
  /**
   * The ID of the player who opened the UI most recently.
   * @beta
   * @remarks
   * Several players can have the UI open at once, and they all see the same
   * container. Give each player their own entity if the UI's content depends
   * on the player.
   */
  playerId: string;
}

/**
 * Arguments for the `onButtonPressed` event callback.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link StandaloneUiDefinitionEvents.onButtonPressed}.
 */
export interface StandaloneUiOnButtonPressedEventArg<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
> extends StandaloneUiCallbackArg {
  /**
   * The ID of the player who pressed the button.
   * @beta
   */
  playerId: string;
  /**
   * The ID of the button element.
   * @beta
   */
  elementId: UiElementIds<TElements, "button">;
}

/**
 * Event callbacks for a standalone UI.
 * @beta
 * @remarks
 * Events are called after a certain trigger has happened. Unlike handlers,
 * these callbacks cannot modify what Bedrock Energistics Core does since they
 * are called after the event has already occured.
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface StandaloneUiDefinitionEvents<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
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
  onButtonPressed?: BaseIpcCallback<
    StandaloneUiOnButtonPressedEventArg<TElements>,
    void
  >;
}

/**
 * The return type of the `updateUi` handler callback.
 * @beta
 * @remarks
 * Any `undefined` values will be filled with the values provided in the
 * `defaults` property in the element definition (if applicable).
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link StandaloneUiDefinitionHandlers.updateUi}.
 */
export interface StandaloneUiUpdateUiHandlerRes<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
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

/**
 * Handler callbacks for a standalone UI.
 * @beta
 * @remarks
 * Handlers are callbacks that respond to certain Bedrock Energistics Core
 * events. These callbacks return responses that tell Bedrock Energistics Core
 * what to do.
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 */
export interface StandaloneUiDefinitionHandlers<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
> {
  /**
   * Called during UI updates.
   * @beta
   * @remarks
   * This handler may be used to set any dynamic options for the UI's elements.
   */
  updateUi?: BaseIpcCallback<
    StandaloneUiCallbackArg,
    StandaloneUiUpdateUiHandlerRes<TElements>
  >;
}

/**
 * Union type of all standalone UI event names.
 * @beta
 * @see {@link StandaloneUiDefinitionEvents}.
 */
export type StandaloneUiEventName = keyof StandaloneUiDefinitionEvents;

/**
 * Union type of all standalone UI handler names.
 * @beta
 * @see {@link StandaloneUiDefinitionHandlers}.
 */
export type StandaloneUiHandlerName = keyof StandaloneUiDefinitionHandlers;

/**
 * Union type of all standalone UI callback names.
 * @beta
 * @see {@link StandaloneUiEventName}, {@link StandaloneUiDefinitionEvents}, {@link StandaloneUiHandlerName}, {@link StandaloneUiDefinitionHandlers}.
 */
export type StandaloneUiCallbackName =
  StandaloneUiEventName | StandaloneUiHandlerName;

// -- end callbacks --

/**
 * Complete standalone UI definition.
 * @beta
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`. See {@link UiElementIds}.
 * @see {@link registerStandaloneUi}.
 */
export interface StandaloneUiDefinition<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
> {
  /**
   * Describes the core attributes of the standalone UI.
   * @beta
   */
  description: StandaloneUiDefinitionDescription<TElements>;
  /**
   * Handler callbacks for the standalone UI.
   * @beta
   */
  handlers?: StandaloneUiDefinitionHandlers<TElements>;
  /**
   * Event callbacks for the standalone UI.
   * @beta
   */
  events?: StandaloneUiDefinitionEvents<TElements>;
}
