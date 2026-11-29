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
