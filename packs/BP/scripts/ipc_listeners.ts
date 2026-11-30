/**
 * Central wiring of every IPC event the core pack exposes to dependent add-ons.
 */

import {
  NetworkLinkGetRequest,
  NetworkLinkGetResponse,
  NetworkLinkAddRequest,
  NetworkLinkRemoveRequest,
  NetworkLinkDestroyRequest,
} from "@/public_api/src/network_links/ipc_events";
import { getNetworkLinkNode } from "./network_links/network_link_component";
import {
  generateListener,
  networkDestroyListener,
  networkEstablishHandler,
  networkGetAllWithHandler,
  networkGetOrEstablishHandler,
  networkGetStatsHandler,
  networkGetWithHandler,
  networkIsPartOfNetworkHandler,
  networkQueueSendListener,
} from "./network_ipc";
import {
  InternalRegisteredMachine,
  registerMachineListener,
} from "./machine_registry";
import {
  InternalRegisteredStorageType,
  registerStorageTypeListener,
} from "./storage_type_registry";
import { registerListener } from "./ipc_wrapper";
import { VERSION_STR } from "./constants";
import { BecIpcListener } from "@/public_api/src/bec_ipc_listener";
import {
  InternalRegisteredItemMachine,
  registerItemMachineListener,
} from "./item_machine_registry";
import {
  getItemMachineIoHandler,
  getItemMachineStorageHandler,
  setItemMachineStorageListener,
} from "./item_machine_ipc";
import {
  InternalRegisteredStandaloneUi,
  registerStandaloneUiListener,
} from "./standalone_ui_registry";
import {
  addMachineSlotListener,
  destroyMachineListener,
  getMachineSlotListener,
  removeMachineDataListener,
  setMachineSlotListener,
  takeMachineSlotListener,
} from "./data_ipc";

registerListener(BecIpcListener.RegisterMachine, registerMachineListener);
registerListener(
  BecIpcListener.RegisterStorageType,
  registerStorageTypeListener,
);
registerListener(BecIpcListener.SetMachineSlot, setMachineSlotListener);
registerListener(BecIpcListener.GetMachineSlot, getMachineSlotListener);
registerListener(BecIpcListener.TakeMachineSlot, takeMachineSlotListener);
registerListener(BecIpcListener.AddMachineSlot, addMachineSlotListener);
registerListener(BecIpcListener.DestroyNetwork, networkDestroyListener);
registerListener(BecIpcListener.NetworkQueueSend, networkQueueSendListener);
registerListener(BecIpcListener.Generate, generateListener);
registerListener(BecIpcListener.EstablishNetwork, networkEstablishHandler);
registerListener(BecIpcListener.GetNetworkWith, networkGetWithHandler);
registerListener(BecIpcListener.GetAllNetworksWith, networkGetAllWithHandler);
registerListener(
  BecIpcListener.GetOrEstablishNetwork,
  networkGetOrEstablishHandler,
);
registerListener(
  BecIpcListener.RegisterItemMachine,
  registerItemMachineListener,
);
registerListener(
  BecIpcListener.RegisterStandaloneUi,
  registerStandaloneUiListener,
);
registerListener(
  BecIpcListener.GetRegisteredStandaloneUi,
  (payload) =>
    InternalRegisteredStandaloneUi.getInternal(payload as string)?.getData() ??
    null,
);
registerListener(BecIpcListener.IsPartOfNetwork, networkIsPartOfNetworkHandler);
registerListener(
  BecIpcListener.GetRegisteredMachine,
  (payload) =>
    InternalRegisteredMachine.getInternal(payload as string)?.getData() ?? null,
);
registerListener(
  BecIpcListener.GetRegisteredStorageType,
  (payload) =>
    InternalRegisteredStorageType.getInternal(
      payload as string,
    )?.getDefinition() ?? null,
);
registerListener(BecIpcListener.GetAllRegisteredStorageTypes, () => [
  ...InternalRegisteredStorageType.getAllIdsInternal(),
]);
registerListener(BecIpcListener.GetNetworkLink, (payload) => {
  const data = payload as NetworkLinkGetRequest;
  const link = getNetworkLinkNode(data.self);
  const result: NetworkLinkGetResponse = { locations: link.getConnections() };
  return result;
});
registerListener(BecIpcListener.AddNetworkLink, (payload) => {
  const data = payload as NetworkLinkAddRequest;
  const link = getNetworkLinkNode(data.self);
  link.addConnection(data.other);
  return null;
});
registerListener(BecIpcListener.RemoveNetworkLink, (payload) => {
  const data = payload as NetworkLinkRemoveRequest;
  const link = getNetworkLinkNode(data.self);
  link.removeConnection(data.other);
  return null;
});
registerListener(BecIpcListener.DestroyNetworkLink, (payload) => {
  const data = payload as NetworkLinkDestroyRequest;
  const link = getNetworkLinkNode(data.self);
  link.destroyNode();
  return null;
});
registerListener(
  BecIpcListener.GetRegisteredItemMachine,
  (payload) =>
    InternalRegisteredItemMachine.getInternal(payload as string)?.getData() ??
    null,
);
registerListener(
  BecIpcListener.GetItemMachineStorage,
  getItemMachineStorageHandler,
);
registerListener(
  BecIpcListener.SetItemMachineStorage,
  setItemMachineStorageListener,
);
registerListener(BecIpcListener.GetItemMachineIo, getItemMachineIoHandler);
registerListener(BecIpcListener.RemoveMachineData, removeMachineDataListener);
registerListener(BecIpcListener.DestroyMachine, destroyMachineListener);
registerListener(BecIpcListener.GetNetworkStats, networkGetStatsHandler);
// Lets each add-on's API check, as it initializes, that it can work with this
// version of the core pack.
registerListener(BecIpcListener.GetVersion, () => VERSION_STR);
