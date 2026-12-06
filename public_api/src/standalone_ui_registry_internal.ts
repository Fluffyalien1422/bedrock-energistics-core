import { UiElementDefinition } from "./machine_registry_types.js";

/**
 * @internal
 */
export interface RegisteredStandaloneUiData {
  // definition
  id: string;
  entityTypeId: string;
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
