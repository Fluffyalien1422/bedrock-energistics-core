import { getIpcRouter } from "./init.js";

/**
 * @internal
 */
export enum IpcListenerType {
  MachineUpdateUiHandler,
  MachineReceiveHandler,
  MachineOnButtonPressedEvent,
  MachineNetworkStatEvent,
  MachineOnStorageSetEvent,
  ItemMachineGetIoHandler,
  ItemMachineOnStorageSetEvent,
  StandaloneUiUpdateUiHandler,
  StandaloneUiOnButtonPressedEvent,
}

/**
 * A short, fixed-length tag for this pack's IPC router.
 * @remarks
 * Script events reach every pack, so two packs listening under the same name
 * both answer. Listener names include this tag so that a pack overriding
 * another pack's definition gets listeners of its own, rather than sharing the
 * overridden pack's: the core pack only knows the names in the definition that
 * won, so only the pack that registered it answers.
 *
 * A hash rather than the UID itself, which can be up to
 * `MAX_ROUTER_UID_LENGTH` characters of anything.
 */
function getRouterTag(): string {
  const uid = getIpcRouter().uid;

  // 32-bit FNV-1a, in base 36.
  let hash = 0x811c9dc5;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // 2^32 is 7 digits in base 36. Padding keeps the tag a fixed length, so it
  // can't run into the ID that follows it.
  return (hash >>> 0).toString(36).padStart(7, "0");
}

/**
 * Names the IPC listener for one of a definition's callbacks.
 * @internal
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
 */
export function makeIpcListenerName(id: string, type: IpcListenerType): string {
  const [namespace, shortId] = id.split(/:(.*)/);
  return `${namespace}:BECAPI${type.toString(36)}_${getRouterTag()}_${shortId}`;
}
