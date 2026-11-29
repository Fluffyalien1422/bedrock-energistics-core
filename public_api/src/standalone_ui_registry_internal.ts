import { UiElementDefinition } from "./machine_registry_types.js";

/**
 * The type family that marks an entity's container as a standalone UI.
 * @internal
 */
export const STANDALONE_UI_ENTITY_FAMILY =
  "fluffyalien_energisticscore:standalone_ui_entity";

/**
 * @internal
 */
export interface RegisteredStandaloneUiData {
  // definition
  id: string;
  entityId: string;
  uiElements: Record<string, UiElementDefinition>;
  updateInterval?: number;
  // script events
  updateUiEvent?: string;
  onButtonPressedEvent?: string;
}

/**
 * @internal
 */
export interface IpcStandaloneUiCallbackArg {
  entityId: string;
  playerId: string;
}

/**
 * @internal
 */
export interface IpcStandaloneUiOnButtonPressedPayload extends IpcStandaloneUiCallbackArg {
  elementId: string;
}
