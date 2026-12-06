import { ItemStack, Player } from "@minecraft/server";
import { logWarn } from "../log";

/**
 * Puts an item in a player's inventory. Whatever doesn't fit is dropped at
 * their feet.
 */
export function giveItemToPlayer(player: Player, item: ItemStack): void {
  const leftover = player.getComponent("inventory")!.container.addItem(item);
  if (leftover) {
    player.dimension.spawnItem(leftover, player.location);
  }
}

/**
 * Creates an `ItemStack`, returning `undefined` (and logging a warning) instead
 * of throwing if the id is invalid. Used for UI items whose ids come from
 * machine definitions and may be misconfigured by a dependent add-on.
 */
export function tryCreateItemStack(
  id: string,
  amount?: number,
  warnMsg = "An error occured while trying to create an ItemStack",
): ItemStack | undefined {
  let itemStack: ItemStack | undefined;
  try {
    itemStack = new ItemStack(id, amount);
  } catch (e) {
    logWarn(`${warnMsg}: ${String(e)}.`);
  }
  return itemStack;
}
