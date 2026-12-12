/**
 * Describes what dependent add-ons have registered with the core pack, for the
 * `becprintregistry` debug command (see debug_commands.ts), including the names
 * of the IPC events that each callback is dispatched to. Top-level options are
 * resolved, so one an add-on left out reads as its default; UI elements,
 * textures and default I/O are shown as registered.
 */

import {
  ItemMachineCallbackName,
  MachineCallbackName,
  StandaloneUiCallbackName,
} from "@/public_api/src";
import { getStorageScoreboardObjectiveId } from "@/public_api/src/machine_data_internal";
import { InternalRegisteredItemMachine } from "./item_machine_registry";
import { InternalRegisteredMachine } from "./machine_registry";
import { InternalRegisteredStandaloneUi } from "./standalone_ui_registry";
import { InternalRegisteredStorageType } from "./storage_type_registry";

/**
 * The registries that `becprintregistry` can print. The values are the
 * command's enum values, lowercase like vanilla commands' enum values.
 */
export enum DebugRegistry {
  Machine = "machine",
  ItemMachine = "item_machine",
  StorageType = "storage_type",
  StandaloneUi = "standalone_ui",
}

/**
 * What one entry of each registry is called in messages.
 */
export const DEBUG_REGISTRY_ENTRY_NAMES: Record<DebugRegistry, string> = {
  [DebugRegistry.Machine]: "machine",
  [DebugRegistry.ItemMachine]: "item machine",
  [DebugRegistry.StorageType]: "storage type",
  [DebugRegistry.StandaloneUi]: "standalone UI",
};

/**
 * One registered definition, as `becprintregistry` shows it.
 */
export interface RegistryEntryDebugInfo {
  id: string;
  [key: string]: unknown;
}

// The `ipcEvents` records below are keyed by the public callback names rather
// than the wire field names, and list every callback name, so that adding a
// callback fails to compile until it is shown here too. A callback the
// definition doesn't have is `undefined`, which neither `toPrettyString` nor
// `JSON.stringify` prints.

function describeMachine(
  machine: InternalRegisteredMachine,
): RegistryEntryDebugInfo {
  const data = machine.getData();
  const ipcEvents: Record<MachineCallbackName, string | undefined> = {
    updateUi: data.updateUiEvent,
    receive: data.receiveHandlerEvent,
    onButtonPressed: data.onButtonPressedEvent,
    onNetworkAllocationCompleted: data.networkStatEvent,
    onStorageSet: data.onStorageSetEvent,
  };

  // A machine whose UI is its block's own container has no entity, so the
  // entity options' defaults would only mislead.
  const entity =
    machine.uiContainer === "entity"
      ? {
          entityTypeId: machine.entityTypeId,
          defaultEntityNameTag: machine.defaultEntityNameTag,
          persistentEntity: machine.persistentEntity,
        }
      : {};

  return {
    id: machine.id,
    uiContainer: machine.uiContainer,
    ...entity,
    maxStorage: machine.maxStorage,
    updateInterval: machine.updateInterval,
    ipcEvents,
    uiElements: data.uiElements,
  };
}

function describeItemMachine(
  itemMachine: InternalRegisteredItemMachine,
): RegistryEntryDebugInfo {
  const data = itemMachine.getData();
  const ipcEvents: Record<ItemMachineCallbackName, string | undefined> = {
    getIo: data.getIoHandler,
    onStorageSet: data.onStorageSetEvent,
  };

  return {
    id: itemMachine.id,
    maxStorage: itemMachine.maxStorage,
    defaultIo: data.defaultIo,
    ipcEvents,
  };
}

function describeStorageType(
  storageType: InternalRegisteredStorageType,
): RegistryEntryDebugInfo {
  return {
    id: storageType.id,
    name: storageType.name,
    category: storageType.category,
    texture: storageType.texture,
    scoreboardObjective: getStorageScoreboardObjectiveId(storageType.id),
  };
}

function describeStandaloneUi(
  standaloneUi: InternalRegisteredStandaloneUi,
): RegistryEntryDebugInfo {
  const data = standaloneUi.getData();
  const ipcEvents: Record<StandaloneUiCallbackName, string | undefined> = {
    updateUi: data.updateUiEvent,
    onButtonPressed: data.onButtonPressedEvent,
  };

  return {
    id: standaloneUi.id,
    entityTypeId: standaloneUi.entityTypeId,
    updateInterval: standaloneUi.updateInterval,
    ipcEvents,
    uiElements: data.uiElements,
  };
}

/**
 * Describes every entry of a registry, in the order they were first registered.
 */
export function describeRegistry(
  registry: DebugRegistry,
): RegistryEntryDebugInfo[] {
  switch (registry) {
    case DebugRegistry.Machine:
      return Array.from(
        InternalRegisteredMachine.getAllInternal(),
        describeMachine,
      );
    case DebugRegistry.ItemMachine:
      return Array.from(
        InternalRegisteredItemMachine.getAllInternal(),
        describeItemMachine,
      );
    case DebugRegistry.StorageType:
      return Array.from(
        InternalRegisteredStorageType.getAllInternal(),
        describeStorageType,
      );
    case DebugRegistry.StandaloneUi:
      return Array.from(
        InternalRegisteredStandaloneUi.getAllInternal(),
        describeStandaloneUi,
      );
  }
}
