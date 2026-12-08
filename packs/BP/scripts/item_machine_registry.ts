import * as ipc from "mcbe-addon-ipc";
import {
  ItemMachineGetIoHandlerRes,
  PublicErrorType,
  RegisteredItemMachine,
} from "@/public_api/src";
import { SerializableContainerSlot } from "@/public_api/src/serialize_utils";
import { logWarn, raise, raisePublic } from "./log";
import { ipcInvoke, ipcSend } from "./ipc_wrapper";
import {
  ItemMachineOnStorageSetPayload,
  RegisteredItemMachineData,
} from "@/public_api/src/item_machine_registry_internal";

const itemMachineRegistry = new Map<string, InternalRegisteredItemMachine>();

/**
 * Core-side view of a registered item machine (a machine that lives as an item
 * in a container slot rather than as a placed block). Like
 * {@link InternalRegisteredMachine}, it caches registration data and exposes
 * helpers that dispatch the machine's handlers back to its owning add-on over
 * IPC.
 */
// @ts-expect-error extending private class for internal use
export class InternalRegisteredItemMachine extends RegisteredItemMachine {
  // override to make public
  public constructor(data: RegisteredItemMachineData) {
    super(data);
  }

  getData(): RegisteredItemMachineData {
    return this.data;
  }

  /**
   * Resolves to null if the handler throws in the owning add-on: the IPC layer
   * catches the throw and sends back null. The return type reflects that so
   * callers must handle it.
   */
  invokeGetIoHandler(
    serializableSlot: SerializableContainerSlot,
  ): Promise<ItemMachineGetIoHandlerRes | null> {
    if (!this.data.getIoHandler) {
      raise(`Trying to call the 'getIo' handler but it is not defined.`);
    }

    return ipcInvoke(
      this.data.getIoHandler,
      serializableSlot.toJson(),
    ) as Promise<ItemMachineGetIoHandlerRes | null>;
  }

  callOnStorageSetEvent(
    serializableSlot: SerializableContainerSlot,
    type: string,
    value: number,
  ): void {
    if (!this.data.onStorageSetEvent) {
      raise(`Trying to call the 'onStorageSet' event but it is not defined.`);
    }

    const payload: ItemMachineOnStorageSetPayload = {
      slot: serializableSlot.toJson(),
      type,
      value,
    };

    ipcSend(this.data.onStorageSetEvent, payload);
  }

  static getInternal(id: string): InternalRegisteredItemMachine | undefined {
    return itemMachineRegistry.get(id);
  }

  /**
   * @returns every registered item machine, in the order they were first
   * registered.
   */
  static getAllInternal(): MapIterator<InternalRegisteredItemMachine> {
    return itemMachineRegistry.values();
  }

  /**
   * @throws Throws a `PublicError`, since an unregistered ID is usually the
   * fault of the add-on that asked for it. Reached from an IPC listener, the
   * message is returned to that add-on.
   */
  static forceGetInternal(id: string): InternalRegisteredItemMachine {
    const registered = InternalRegisteredItemMachine.getInternal(id);
    if (!registered) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `Expected '${id}' to be registered as an item machine, but it could not be found in the item machine registry.`,
      );
    }
    return registered;
  }
}

function registerItemMachine(data: RegisteredItemMachineData): void {
  if (itemMachineRegistry.has(data.id)) {
    logWarn(`Overrode item machine '${data.id}'.`);
  }

  const registered = new InternalRegisteredItemMachine(data);
  itemMachineRegistry.set(data.id, registered);
}

export function registerItemMachineListener(
  payload: ipc.SerializableValue,
): null {
  registerItemMachine(payload as RegisteredItemMachineData);
  return null;
}
