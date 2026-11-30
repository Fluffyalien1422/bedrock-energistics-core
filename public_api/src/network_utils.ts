import { Block, BlockPermutation, DimensionLocation } from "@minecraft/server";
import { GeneratePayload } from "./network_internal.js";
import { makeSerializableDimensionLocation } from "./serialize_utils.js";
import { ipcSend } from "./ipc_wrapper.js";
import { BecIpcListener } from "./bec_ipc_listener.js";

/**
 * How a block takes part in a machine network.
 * @beta
 * @see {@link getBlockNetworkConnectionType}.
 */
export enum NetworkConnectionType {
  /**
   * A block with the `fluffyalien_energisticscore:conduit` tag. It carries
   * storage types between the machines it connects.
   * @beta
   */
  Conduit = "Conduit",
  /**
   * A block with the `fluffyalien_energisticscore:machine` tag.
   * @beta
   */
  Machine = "Machine",
  /**
   * A block with the `fluffyalien_energisticscore:network_link` tag. It
   * connects networks without a physical connection. See
   * {@link NetworkLinkNode}.
   * @beta
   */
  NetworkLink = "NetworkLink",
}

/**
 * Gets how a block takes part in a machine network, from its tags.
 * @beta
 * @param block The block, or a block permutation.
 * @returns The block's connection type, or `undefined` if it has none of the
 * tags, and so isn't part of any network.
 */
export function getBlockNetworkConnectionType(
  block: Block | BlockPermutation,
): NetworkConnectionType | undefined {
  if (block.hasTag("fluffyalien_energisticscore:conduit"))
    return NetworkConnectionType.Conduit;
  if (block.hasTag("fluffyalien_energisticscore:machine"))
    return NetworkConnectionType.Machine;
  if (block.hasTag("fluffyalien_energisticscore:network_link"))
    return NetworkConnectionType.NetworkLink;
}

/**
 * Sends a storage type over a machine network. Includes reserve storage as well.
 * @beta
 * @remarks
 * This function should be called every block tick for generators even if the generation is `0` because it sends reserve storage.
 * Automatically sets the machine's reserve storage to the amount that was not received.
 * This function is a wrapper around {@link MachineNetwork.queueSend}.
 * @param blockLocation The location of the machine that is generating.
 * @param type The storage type to generate.
 * @param amount The amount to generate.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
 * @see {@link MachineNetwork.queueSend}
 */
export function generate(
  blockLocation: DimensionLocation,
  type: string,
  amount: number,
): void {
  const payload: GeneratePayload = {
    loc: makeSerializableDimensionLocation(blockLocation),
    type,
    amount,
  };

  ipcSend(BecIpcListener.Generate, payload);
}
