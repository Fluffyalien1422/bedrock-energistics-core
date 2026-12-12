import * as ipc from "mcbe-addon-ipc";
import { DimensionLocation } from "@minecraft/server";
import { logWarn, raise, raisePublic } from "./log";
import {
  MachineUpdateUiHandlerRes,
  NetworkStorageTypeData,
  MachineReceiveHandlerRes,
  PublicErrorType,
  RegisteredMachine,
} from "@/public_api/src";
import {
  IpcMachineOnStorageSetEventArg,
  IpcMachineUpdateUiHandlerArg,
  IpcNetworkStatsEventArg,
  IpcOnButtonPressedPayload,
  IpcReceiveHandlerPayload,
  RegisteredMachineData,
} from "@/public_api/src/machine_registry_internal";
import { makeSerializableDimensionLocation } from "@/public_api/src/serialize_utils";
import { ipcInvoke, ipcSend } from "./ipc_wrapper";
import { MachineNetwork } from "./network";
import { createNetworkDataPayload } from "./network_ipc";
import { InternalRegisteredStandaloneUi } from "./standalone_ui_registry";

const machineRegistry = new Map<string, InternalRegisteredMachine>();
// Maps a machine's UI-entity type id back to its block type id, so entity
// events (container opened, hit, etc.) can resolve the owning machine.
const machineEntityToBlockIdMap = new Map<string, string>();

/**
 * Core-side view of a registered machine. Extends the public {@link
 * RegisteredMachine} to expose its internal data and to add the "invoke"/"call"
 * helpers that dispatch a machine's event handlers back to the add-on that
 * registered them, over IPC.
 * @remarks
 * "invoke" helpers expect a response (request/response); "call" helpers are
 * fire-and-forget notifications. A handler only exists on the owning add-on's
 * side, hence the IPC hop.
 */
// @ts-expect-error extending private class for internal use
export class InternalRegisteredMachine extends RegisteredMachine {
  // override to make it public
  public constructor(data: RegisteredMachineData) {
    super(data);
  }

  getData(): RegisteredMachineData {
    return this.data;
  }

  /**
   * @param entityId The machine entity's id, or `undefined` if the UI is the
   * block's own container.
   */
  invokeUpdateUiHandler(
    dimensionLocation: DimensionLocation,
    entityId: string | undefined,
  ): Promise<MachineUpdateUiHandlerRes> {
    if (!this.data.updateUiEvent) {
      raise("Trying to call the 'updateUi' handler but it is not defined.");
    }

    const payload: IpcMachineUpdateUiHandlerArg = {
      blockLocation: makeSerializableDimensionLocation(dimensionLocation),
      entityId,
    };

    return ipcInvoke(
      this.data.updateUiEvent,
      payload,
    ) as Promise<MachineUpdateUiHandlerRes>;
  }

  /**
   * Resolves to null if the handler throws in the owning add-on: the IPC layer
   * catches the throw and sends back null (see the null coalesce in the network
   * allocator). The return type reflects that so callers must handle it.
   */
  invokeReceiveHandler(
    blockLocation: DimensionLocation,
    receiveType: string,
    receiveAmount: number,
  ): Promise<MachineReceiveHandlerRes | null> {
    if (!this.data.receiveHandlerEvent) {
      raise("Trying to call the 'receive' handler but it is not defined.");
    }

    const payload: IpcReceiveHandlerPayload = {
      blockLocation: makeSerializableDimensionLocation(blockLocation),
      receiveType,
      receiveAmount,
    };

    return ipcInvoke(
      this.data.receiveHandlerEvent,
      payload,
    ) as Promise<MachineReceiveHandlerRes | null>;
  }

  callOnNetworkAllocationCompletedEvent(
    dimensionLocation: DimensionLocation,
    network: MachineNetwork,
    data: NetworkStorageTypeData,
  ): void {
    if (!this.data.networkStatEvent)
      raise(
        "Trying to call the 'onNetworkAllocationCompleted' event but it is not defined.",
      );

    const payload: IpcNetworkStatsEventArg = {
      blockLocation: makeSerializableDimensionLocation(dimensionLocation),
      network: createNetworkDataPayload(network),
      allocationData: data,
    };

    ipcSend(this.data.networkStatEvent, payload);
  }

  /**
   * Calls the add-on's `onButtonPressed` event, and resolves once its callback
   * has finished, so the UI can be redrawn with whatever it changed.
   * @remarks
   * Rejects if the callback takes longer than an IPC invoke's 20-tick timeout.
   * An add-on built against an API older than 0.13.0 answers straight away,
   * without waiting for its callback.
   * @param entityId The machine entity's id, or `undefined` if the UI is the
   * block's own container.
   */
  callOnButtonPressedEvent(
    blockLocation: DimensionLocation,
    entityId: string | undefined,
    playerId: string,
    buttonElementId: string,
  ): Promise<unknown> {
    if (!this.data.onButtonPressedEvent) {
      raise(
        "Trying to call the 'onButtonPressed' event but it is not defined.",
      );
    }

    const payload: IpcOnButtonPressedPayload = {
      blockLocation: makeSerializableDimensionLocation(blockLocation),
      playerId,
      entityId,
      elementId: buttonElementId,
    };

    return ipcInvoke(this.data.onButtonPressedEvent, payload);
  }

  callOnStorageSetEvent(
    blockLocation: DimensionLocation,
    type: string,
    value: number,
  ): void {
    // There is a similar function to this in the public API.
    // Make sure changes are reflected in both.

    if (!this.data.onStorageSetEvent) {
      raise("Trying to call the 'onStorageSet' event but it is not defined.");
    }

    const payload: IpcMachineOnStorageSetEventArg = {
      blockLocation: makeSerializableDimensionLocation(blockLocation),
      type,
      value,
    };

    ipcSend(this.data.onStorageSetEvent, payload);
  }

  /**
   * @returns the `InternalRegisteredMachine` if it exists, otherwise `undefined`.
   */
  static getInternal(id: string): InternalRegisteredMachine | undefined {
    return machineRegistry.get(id);
  }

  /**
   * @returns every registered machine, in the order they were first registered.
   */
  static getAllInternal(): MapIterator<InternalRegisteredMachine> {
    return machineRegistry.values();
  }

  /**
   * Like {@link InternalRegisteredMachine.getInternal} but throws instead of
   * returning `undefined`. Use when the machine is expected to exist (e.g. in a
   * block event for a machine block).
   * @throws Throws a `PublicError`, since an unregistered ID is usually the
   * fault of the add-on that asked for it. Reached from an IPC listener, the
   * message is returned to that add-on.
   */
  static forceGetInternal(id: string): InternalRegisteredMachine {
    const registered = InternalRegisteredMachine.getInternal(id);
    if (!registered) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `Expected '${id}' to be registered as a machine, but it could not be found in the machine registry.`,
      );
    }
    return registered;
  }
}

/**
 * Resolves a machine's UI-entity type id to its block type id, or `undefined`
 * if the entity isn't a registered machine entity.
 */
export function getMachineIdFromEntityId(entityId: string): string | undefined {
  return machineEntityToBlockIdMap.get(entityId);
}

/**
 * IPC listener that registers (or overrides) a machine. Invoked when a
 * dependent add-on calls the public registration API. Populates both the
 * machine registry and, for a machine whose UI is an entity's, the
 * entity-to-block lookup.
 */
export function registerMachineListener(payload: ipc.SerializableValue): null {
  const data = new InternalRegisteredMachine(payload as RegisteredMachineData);
  // A machine whose UI is its block's own container has no entity to attach.
  const hasEntity = data.uiContainer === "entity";

  if (hasEntity) checkMachineEntityIsFree(data);

  const existing = machineRegistry.get(data.id);
  if (existing) {
    logWarn(`Overrode machine '${data.id}'.`);
    // If the override switched to a different entity id, or to no entity,
    // drop the stale entityId -> machineId entry so getMachineIdFromEntityId
    // doesn't keep resolving the now-unused entity to this machine.
    if (
      existing.uiContainer === "entity" &&
      (!hasEntity || existing.entityTypeId !== data.entityTypeId)
    ) {
      machineEntityToBlockIdMap.delete(existing.entityTypeId);
    }
  }

  machineRegistry.set(data.id, data);
  if (hasEntity) machineEntityToBlockIdMap.set(data.entityTypeId, data.id);

  return null;
}

/**
 * Checks that no other machine or standalone UI already uses a machine's
 * entity.
 * @throws Throws a `PublicError` of type `RegistrationConflict` if one does.
 */
function checkMachineEntityIsFree(data: InternalRegisteredMachine): void {
  const entityExistingAttachment = machineEntityToBlockIdMap.get(
    data.entityTypeId,
  );
  // The map stores entityId -> machineId, so the existing attachment is a
  // machine id and must be compared against this machine's id.
  // A *different* machine already using this entity is a real conflict;
  // the same machine re-registering (an override) is allowed and falls through.
  if (entityExistingAttachment && entityExistingAttachment !== data.id) {
    raisePublic(
      PublicErrorType.RegistrationConflict,
      `Failed to register machine '${data.id}'. The attached machine entity '${data.entityTypeId}' is already attached to the machine '${entityExistingAttachment}'.`,
    );
  }

  // Nor can a standalone UI's entity be a machine's: both would handle its
  // container opening.
  const standaloneUi = InternalRegisteredStandaloneUi.getByEntityTypeId(
    data.entityTypeId,
  );
  if (standaloneUi) {
    raisePublic(
      PublicErrorType.RegistrationConflict,
      `Failed to register machine '${data.id}'. The entity '${data.entityTypeId}' is the entity of the standalone UI '${standaloneUi.id}'.`,
    );
  }
}
