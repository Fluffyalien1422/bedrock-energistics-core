import { ItemStack, Player } from "@minecraft/server";
import { logWarn } from "../log";

/**
 * The most lore lines an item accepts. `ItemStack.setLore` throws if given
 * more.
 * @remarks
 * Found in game: the `setLore` docs give 20 lines of 50 characters, which the
 * game doesn't enforce.
 */
export const MAX_LORE_LINE_COUNT = 100;

/**
 * The longest lore line an item accepts, in characters. `ItemStack.setLore`
 * throws if a line is longer.
 * @remarks
 * Found in game. Unlike a name tag, a lore line is measured in characters, not
 * UTF-8 bytes. Measure it in UTF-16 code units, which are never fewer.
 */
export const MAX_LORE_LINE_LENGTH = 1000;

/**
 * The longest start of `text` that is at most `maxLength` UTF-16 code units
 * long. It never splits a surrogate pair, or a `§` from the code after it.
 */
export function sliceToLoreLineLength(text: string, maxLength: number): string {
  let end = Math.min(text.length, maxLength);
  const last = text.charCodeAt(end - 1);
  // A high surrogate here would be cut off from the low surrogate after it.
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
  const slice = text.slice(0, end);
  return slice.endsWith("§") ? slice.slice(0, -1) : slice;
}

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
