/**
 * IPC boundary for "item machines" - machines that exist as an item in a
 * container slot rather than a placed block. Their state is stored in dynamic
 * properties on the item's ContainerSlot (keyed `item_machine_storage_<type>`),
 * so these handlers operate on a SerializableContainerSlot sent by the caller.
 */

import * as ipc from "mcbe-addon-ipc";
import {
  GetItemMachineStoragePayload,
  ItemMachineFuncPayload,
  SetItemMachineStoragePayload,
} from "@/public_api/src/item_machine_internal";
import { SerializableContainerSlot } from "@/public_api/src/serialize_utils";
import { InternalRegisteredStorageType } from "./storage_type_registry";
import { InternalRegisteredItemMachine } from "./item_machine_registry";
import { ItemMachineGetIoHandlerRes } from "@/public_api/src";

/**
 * Reads an item machine's stored amount of a given storage type from the slot's
 * dynamic property, defaulting to 0 when unset.
 */
export function getItemMachineStorageHandler(
  payloadRaw: ipc.SerializableValue,
): number {
  const payload = payloadRaw as GetItemMachineStoragePayload;

  // ensure the storage type exists
  InternalRegisteredStorageType.forceGetInternal(payload.type);

  const containerSlot = SerializableContainerSlot.fromJson(
    payload.slot,
  ).toContainerSlot();

  return (
    (containerSlot.getDynamicProperty(
      `item_machine_storage_${payload.type}`,
    ) as number | undefined) ?? 0
  );
}

export function setItemMachineStorageListener(
  payloadRaw: ipc.SerializableValue,
): null {
  const payload = payloadRaw as SetItemMachineStoragePayload;

  // ensure the storage type exists
  InternalRegisteredStorageType.forceGetInternal(payload.type);

  const serializableSlot = SerializableContainerSlot.fromJson(payload.slot);
  const containerSlot = serializableSlot.toContainerSlot();

  const itemMachine = InternalRegisteredItemMachine.forceGetInternal(
    containerSlot.typeId,
  );

  containerSlot.setDynamicProperty(
    `item_machine_storage_${payload.type}`,
    payload.value,
  );

  if (itemMachine.hasCallback("onStorageSet")) {
    itemMachine.callOnStorageSetEvent(
      serializableSlot,
      payload.type,
      payload.value,
    );
  }

  return null;
}

/**
 * Resolves an item machine's I/O capabilities. Invokes the machine's optional
 * `getIo` handler (over IPC), then fills any unspecified fields from the
 * machine's registered `defaultIo`. `acceptsAny` short-circuits to an
 * accept-everything response.
 */
export async function getItemMachineIoHandler(
  payloadRaw: ipc.SerializableValue,
): Promise<Required<ItemMachineGetIoHandlerRes>> {
  const payload = payloadRaw as ItemMachineFuncPayload;

  const serializableContainerSlot = SerializableContainerSlot.fromJson(
    payload.slot,
  );

  const containerSlot = serializableContainerSlot.toContainerSlot();

  const registeredItemMachine = InternalRegisteredItemMachine.forceGetInternal(
    containerSlot.typeId,
  );

  const registeredItemMachineData = registeredItemMachine.getData();

  // The 'getIo' handler runs in the owning add-on. If it throws, the IPC layer
  // resolves the response to null, so fall back to the registered defaultIo
  // below rather than dereferencing null.
  const io =
    (registeredItemMachineData.getIoHandler
      ? await registeredItemMachine.invokeGetIoHandler(
          serializableContainerSlot,
        )
      : {}) ?? {};

  if (
    io.acceptsAny === true ||
    (io.acceptsAny === undefined &&
      registeredItemMachineData.defaultIo?.acceptsAny)
  ) {
    return {
      acceptsAny: true,
      categories: [],
      types: [],
    };
  }

  return {
    acceptsAny: false,
    categories:
      io.categories ?? registeredItemMachineData.defaultIo?.categories ?? [],
    types: io.types ?? registeredItemMachineData.defaultIo?.types ?? [],
  };
}
