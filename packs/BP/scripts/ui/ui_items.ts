/**
 * UI items are the tagged filler items a UI is drawn out of - storage bar
 * segments, progress indicator frames, buttons, empty slot placeholders - and
 * the marked copies of real items that buttons can show. They only mean
 * anything inside a UI's container, so everything here is about keeping them
 * from escaping into a player's inventory or the world.
 */

import { ItemStack, Player, world } from "@minecraft/server";
import { isUiItem } from "../data";

/**
 * Prefix for the name tags Bedrock Energistics Core gives UI items from an
 * add-on's text: button names, progress indicator labels and text elements.
 * It resets the italics the client gives custom-named items, as storage bar
 * labels do.
 */
export const UI_ITEM_NAME_PREFIX = "§r";

/**
 * Removes every UI item from the player's cursor and inventory.
 * @remarks
 * Call this after the player has taken something out of a UI. The cursor is
 * the usual place for it, but a quick move can put it straight into the
 * inventory. The playerInventoryItemChange handler below is the backstop for
 * anything that lands there later.
 */
export function clearUiItemsFromPlayer(player: Player): void {
  const playerCursorInventory = player.getComponent("cursor_inventory")!;
  if (playerCursorInventory.item && isUiItem(playerCursorInventory.item)) {
    playerCursorInventory.clear();
  }

  const playerInventory = player.getComponent("inventory")!.container;
  for (let i = 0; i < playerInventory.size; i++) {
    const item = playerInventory.getItem(i);

    if (item && isUiItem(item)) {
      playerInventory.setItem(i);
    }
  }
}

/**
 * Gives a player back a real item they put into a UI slot. Whatever doesn't
 * fit in their inventory is dropped at their feet.
 */
export function returnItemToPlayer(player: Player, item: ItemStack): void {
  const leftover = player.getComponent("inventory")!.container.addItem(item);
  if (leftover) {
    player.dimension.spawnItem(leftover, player.location);
  }
}

/**
 * Works out which of a UI's viewers changed one of its slots: the one holding
 * the item that was taken from it, on their cursor or, failing that, in their
 * inventory. Falls back to the viewer who opened the UI most recently.
 * @remarks
 * A container has no event saying who changed a slot, and several players can
 * have one open at once. Whoever took the item that was in the slot is holding
 * it, unless they dropped it or quick-moved it and it has already been swept
 * up, which is when the fallback is used.
 * @param viewers The players who have the UI open, in the order they opened
 * it.
 * @param isTakenItem Tells the item that was in the slot from anything else.
 */
function findSlotChanger(
  viewers: readonly Player[],
  isTakenItem: (item: ItemStack) => boolean,
): Player | undefined {
  for (const viewer of viewers) {
    const cursorItem = viewer.getComponent("cursor_inventory")?.item;
    if (cursorItem && isTakenItem(cursorItem)) return viewer;
  }

  for (const viewer of viewers) {
    const inventory = viewer.getComponent("inventory")?.container;
    if (!inventory) continue;
    for (let i = 0; i < inventory.size; i++) {
      const item = inventory.getItem(i);
      if (item && isTakenItem(item)) return viewer;
    }
  }

  return viewers.at(-1);
}

/**
 * Cleans up after one of a UI's viewers changed a slot: works out who it was
 * (see {@link findSlotChanger}), takes back any UI items they took, and gives
 * them back a real item they put in.
 * @param viewers The players who have the UI open, in the order they opened
 * it.
 * @param isTakenItem Tells the item that was in the slot from anything else.
 * @param putItem What was left in the slot, if anything. Not given back if
 * it is a UI item.
 * @returns Who changed the slot, or `undefined` if nobody has the UI open.
 */
export function reclaimUiSlotChange(
  viewers: readonly Player[],
  isTakenItem: (item: ItemStack) => boolean,
  putItem: ItemStack | undefined,
): Player | undefined {
  const changer = findSlotChanger(viewers, isTakenItem);
  if (!changer) return undefined;

  clearUiItemsFromPlayer(changer);
  if (putItem && !isUiItem(putItem)) {
    returnItemToPlayer(changer, putItem);
  }
  return changer;
}

world.afterEvents.entitySpawn.subscribe((e) => {
  if (e.entity.typeId !== "minecraft:item" || !e.entity.isValid) return;

  const itemStack = e.entity.getComponent("item")!.itemStack;

  if (isUiItem(itemStack)) {
    e.entity.remove();
  }
});

world.afterEvents.playerInventoryItemChange.subscribe((e) => {
  if (!e.itemStack || !isUiItem(e.itemStack)) return;
  e.player.getComponent("inventory")?.container.setItem(e.slot);
});
