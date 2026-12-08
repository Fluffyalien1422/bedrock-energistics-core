/**
 * Standalone UIs: chest UIs that aren't part of a machine. A dependent add-on
 * registers one against an entity type, spawns that entity itself, and lets the
 * player open its container. The UI code in ./ui then draws and updates it the
 * same way as a machine's UI, minus anything that reads a machine block.
 */

import * as ipc from "mcbe-addon-ipc";
import {
  BaseUpdateUiHandlerRes,
  PublicErrorType,
  RegisteredStandaloneUi,
} from "@/public_api/src";
import {
  IpcStandaloneUiCallbackArg,
  IpcStandaloneUiOnButtonPressedPayload,
  RegisteredStandaloneUiData,
} from "@/public_api/src/standalone_ui_registry_internal";
import { ipcInvoke } from "./ipc_wrapper";
import { logWarn, raise, raisePublic } from "./log";
import { getMachineIdFromEntityId } from "./machine_registry";

const standaloneUiRegistry = new Map<string, InternalRegisteredStandaloneUi>();
// Maps a standalone UI's entity type id back to the UI's id, so container
// events can resolve the UI.
const standaloneUiEntityToIdMap = new Map<string, string>();

/**
 * Core-side view of a registered standalone UI. Extends the public {@link
 * RegisteredStandaloneUi} to expose its internal data and to add helpers that
 * dispatch its handlers back to the add-on that registered it, over IPC.
 */
// @ts-expect-error extending private class for internal use
export class InternalRegisteredStandaloneUi extends RegisteredStandaloneUi {
  // override to make it public
  public constructor(data: RegisteredStandaloneUiData) {
    super(data);
  }

  getData(): RegisteredStandaloneUiData {
    return this.data;
  }

  /**
   * Calls the add-on's `updateUi` handler.
   * @remarks
   * Typed as the shared base rather than `StandaloneUiUpdateUiHandlerRes`: the
   * result arrives as JSON, so its element IDs are just strings here, and the
   * base is what the UI code that draws it takes.
   */
  invokeUpdateUiHandler(
    entityId: string,
    playerId: string,
  ): Promise<BaseUpdateUiHandlerRes> {
    if (!this.data.updateUiEvent) {
      raise("Trying to call the 'updateUi' handler but it is not defined.");
    }

    const payload: IpcStandaloneUiCallbackArg = { entityId, playerId };

    return ipcInvoke(
      this.data.updateUiEvent,
      payload,
    ) as Promise<BaseUpdateUiHandlerRes>;
  }

  /**
   * Calls the add-on's `onButtonPressed` event, and resolves once its callback
   * has finished, so the UI can be redrawn with whatever it changed.
   * @remarks
   * Rejects if the callback takes longer than an IPC invoke's 20-tick timeout.
   * An add-on built against an API older than 0.13.0 answers straight away,
   * without waiting for its callback.
   */
  callOnButtonPressedEvent(
    entityId: string,
    playerId: string,
    buttonElementId: string,
  ): Promise<unknown> {
    if (!this.data.onButtonPressedEvent) {
      raise(
        "Trying to call the 'onButtonPressed' event but it is not defined.",
      );
    }

    const payload: IpcStandaloneUiOnButtonPressedPayload = {
      entityId,
      playerId,
      elementId: buttonElementId,
    };

    return ipcInvoke(this.data.onButtonPressedEvent, payload);
  }

  /**
   * @returns the `InternalRegisteredStandaloneUi` if it exists, otherwise
   * `undefined`.
   */
  static getInternal(id: string): InternalRegisteredStandaloneUi | undefined {
    return standaloneUiRegistry.get(id);
  }

  /**
   * @returns every registered standalone UI, in the order they were first
   * registered.
   */
  static getAllInternal(): MapIterator<InternalRegisteredStandaloneUi> {
    return standaloneUiRegistry.values();
  }

  /**
   * @returns the standalone UI whose entity has the type id `entityTypeId`, or
   * `undefined` if no standalone UI uses that entity.
   */
  static getByEntityTypeId(
    entityTypeId: string,
  ): InternalRegisteredStandaloneUi | undefined {
    const id = standaloneUiEntityToIdMap.get(entityTypeId);
    return id === undefined ? undefined : standaloneUiRegistry.get(id);
  }
}

/**
 * IPC listener that registers (or overrides) a standalone UI. Invoked when a
 * dependent add-on calls `registerStandaloneUi`.
 */
export function registerStandaloneUiListener(
  payload: ipc.SerializableValue,
): null {
  const data = payload as RegisteredStandaloneUiData;

  // One entity type, one UI: the container events resolve the UI from the
  // entity's type alone.
  const existingAttachment = standaloneUiEntityToIdMap.get(data.entityTypeId);
  if (existingAttachment && existingAttachment !== data.id) {
    raisePublic(
      PublicErrorType.RegistrationConflict,
      `Failed to register standalone UI '${data.id}'. The entity '${data.entityTypeId}' is already attached to the standalone UI '${existingAttachment}'.`,
    );
  }

  // Nor can a machine's entity be a standalone UI: both would handle its
  // container opening.
  const machineId = getMachineIdFromEntityId(data.entityTypeId);
  if (machineId) {
    raisePublic(
      PublicErrorType.RegistrationConflict,
      `Failed to register standalone UI '${data.id}'. The entity '${data.entityTypeId}' is the entity of the machine '${machineId}'.`,
    );
  }

  const existing = standaloneUiRegistry.get(data.id);
  if (existing) {
    logWarn(`Overrode standalone UI '${data.id}'.`);
    // An override may switch entities; drop the stale lookup entry.
    if (existing.entityTypeId !== data.entityTypeId) {
      standaloneUiEntityToIdMap.delete(existing.entityTypeId);
    }
  }

  standaloneUiRegistry.set(data.id, new InternalRegisteredStandaloneUi(data));
  standaloneUiEntityToIdMap.set(data.entityTypeId, data.id);

  return null;
}
