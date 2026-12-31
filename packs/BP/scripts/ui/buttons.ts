/**
 * The button element: one container slot holding a button item. There is no
 * "click" to listen for in a container, so a press is inferred from the player
 * having changed the slot: taken the item or part of the stack, or swapped
 * another item in.
 *
 * Drawing and press detection are separate. A redraw writes what the add-on
 * asked for and remembers what ended up in the slot; nothing but the player
 * writes to the slot after that, so any difference from what was drawn is a
 * press. Presses are checked every tick, while redraws can be far apart.
 */

import { Container, ItemStack, Player, RawMessage } from "@minecraft/server";
import { fitItemNameTag } from "@/public_api/src/name_tag_internal";
import {
  isUiItem,
  UI_ERROR_ITEM_ID,
  UI_ITEM_COPY_LORE_MARKER,
  UI_ITEM_TAG,
} from "../data";
import { logWarn } from "../log";
import { tryCreateItemStack } from "../utils/item";
import { UiViewers } from "./open_uis";
import { reclaimUiSlotChange, UI_ITEM_NAME_PREFIX } from "./ui_items";

/**
 * What a button slot should show: the element's resolved update options.
 */
export interface ButtonContent {
  itemId: string;
  name?: string;
  lore?: (RawMessage | string)[];
  amount?: number;
}

/**
 * What was last drawn into a button slot.
 */
interface DrawnButton {
  /** The content that was asked for, as JSON, to skip redundant redraws. */
  requested: string;
  /** The signature of the slot as read back after drawing, to spot presses. */
  placed: string;
  /** The slot's item as read back after drawing, to put back after a press. */
  item: ItemStack | undefined;
}

/**
 * What was last drawn into each button slot.
 *
 * key = UI key (see forgetDrawnButtons), then slot index
 */
const drawnButtons = new Map<string, Map<number, DrawnButton>>();

/**
 * Identifies an item's appearance: everything a button sets, and everything a
 * player can change by taking or swapping it.
 */
function itemSignature(item: ItemStack | undefined): string {
  if (!item) return "";
  return JSON.stringify([
    item.typeId,
    item.amount,
    item.nameTag ?? null,
    item.getRawLore(),
  ]);
}

/**
 * Whether a slot plainly still holds what was drawn. Much cheaper than
 * comparing signatures, and true on nearly every check.
 * @remarks
 * False says nothing: the game never calls an item that doesn't stack
 * stackable, even with its own copy.
 */
function isPlainlyUnchanged(
  current: ItemStack | undefined,
  drawnItem: ItemStack | undefined,
): boolean {
  if (!current || !drawnItem) return current === drawnItem;
  return (
    current.amount === drawnItem.amount && current.isStackableWith(drawnItem)
  );
}

/**
 * Creates the item a button shows. Problems with the content (an unknown item,
 * lore the game rejects) log a warning and give the error item instead, as the
 * content comes from a dependent add-on.
 */
function createButtonItem(
  content: ButtonContent,
  elementDescription: string,
): ItemStack {
  const item = tryCreateItemStack(
    content.itemId,
    undefined,
    `Failed to create the button item '${content.itemId}' for ${elementDescription}`,
  );
  if (!item) return new ItemStack(UI_ERROR_ITEM_ID);

  if (content.amount !== undefined) {
    const amount = Math.min(
      Math.max(1, Math.floor(content.amount)),
      item.maxAmount,
    );
    if (amount !== content.amount) {
      logWarn(
        `The amount for ${elementDescription} must be an integer from 1 to ${item.maxAmount.toString()} for '${item.typeId}', but got ${String(content.amount)}. Using ${amount.toString()}.`,
      );
    }
    item.amount = amount;
  }

  if (content.name !== undefined) {
    item.nameTag = fitItemNameTag(
      UI_ITEM_NAME_PREFIX + content.name,
      elementDescription,
      logWarn,
    );
  }

  // An item that isn't a UI item is shown as a copy the player can't keep: the
  // marker makes the UI item sweepers treat it like a UI item.
  const isCopy = !item.hasTag(UI_ITEM_TAG);
  const rawLore: unknown = content.lore;
  if (rawLore !== undefined && !Array.isArray(rawLore)) {
    logWarn(
      `Expected the lore for ${elementDescription} to be an array but got ${JSON.stringify(rawLore)}. It was ignored.`,
    );
  }
  // Not cut down to fit. The game allows 100 lines of 1,000 characters, not
  // the 20 lines of 50 that the `setLore` docs give, and setLore throws past
  // that, which is reported below. Copied, since the element's defaults are
  // frozen and the marker is added to the end.
  const lore = Array.isArray(rawLore)
    ? [...(rawLore as (RawMessage | string)[])]
    : [];
  if (isCopy) lore.push(UI_ITEM_COPY_LORE_MARKER);

  if (lore.length) {
    try {
      item.setLore(lore);
    } catch (e) {
      logWarn(
        `Failed to set the lore for ${elementDescription}: ${String(e)}.`,
      );
      return new ItemStack(UI_ERROR_ITEM_ID);
    }
  }

  return item;
}

/**
 * Forgets what was drawn into a UI's button slots. Call this when the UI opens
 * or closes.
 * @param uiKey Identifies the UI: a standalone UI's entity id, or a machine
 * UI's key (see OpenMachineUi).
 */
export function forgetDrawnButtons(uiKey: string): void {
  drawnButtons.delete(uiKey);
}

/**
 * Whether `item` is the button item that was drawn, or part of its stack.
 * @remarks
 * Ignores the amount: a player can take half a stack.
 */
function isDrawnButtonItem(item: ItemStack, drawnItem: ItemStack): boolean {
  return (
    item.typeId === drawnItem.typeId &&
    item.nameTag === drawnItem.nameTag &&
    JSON.stringify(item.getRawLore()) === JSON.stringify(drawnItem.getRawLore())
  );
}

/**
 * Checks one button slot for a press: any difference from what was last drawn
 * there. On a press, works out which viewer pressed it, takes the button item
 * back from them, gives back anything they swapped in, puts the drawn item
 * back, and calls `onPress` with them.
 * @param viewers The players who have the UI open. See {@link UiViewers}.
 */
export function checkButtonPress(
  inventory: Container,
  uiKey: string,
  index: number,
  viewers: UiViewers,
  onPress: (presser: Player) => void,
): void {
  const drawn = drawnButtons.get(uiKey)?.get(index);
  if (!drawn) return;

  const current = inventory.getItem(index);
  const drawnItem = drawn.item;
  if (isPlainlyUnchanged(current, drawnItem)) return;
  if (itemSignature(current) === drawn.placed) return;

  inventory.setItem(index, drawnItem?.clone());

  const presser = reclaimUiSlotChange(
    viewers,
    (item) => !!drawnItem && isDrawnButtonItem(item, drawnItem),
    current,
  );
  // Nobody has the UI open any more, so nobody pressed it.
  if (presser) onPress(presser);
}

/**
 * Draws a button element, first checking for a press the per-tick check hasn't
 * seen yet, so the redraw can't hide it. Skips the slot if its content hasn't
 * changed since it was last drawn, so a problem with the content is only
 * warned about once.
 * @remarks
 * The first draw after {@link forgetDrawnButtons} just places the button, as
 * there is nothing drawn to compare the slot with. It first gives back any real
 * item a player put in the slot.
 * @param elementDescription Names the element in warnings.
 */
export function handleButton(
  inventory: Container,
  uiKey: string,
  index: number,
  viewers: UiViewers,
  elementDescription: string,
  content: ButtonContent,
  onPress: (presser: Player) => void,
): void {
  checkButtonPress(inventory, uiKey, index, viewers, onPress);

  const requested = JSON.stringify(content);

  let uiButtons = drawnButtons.get(uiKey);
  if (!uiButtons) {
    uiButtons = new Map();
    drawnButtons.set(uiKey, uiButtons);
  }

  const drawn = uiButtons.get(index);
  if (drawn?.requested === requested) return;

  // With nothing drawn yet, the slot may have been empty while updateUi ran,
  // as in a newly opened UI's container, so a player could have put an
  // item in it. Give that back rather than drawing over it.
  if (!drawn) {
    const current = inventory.getItem(index);
    if (current && !isUiItem(current)) {
      reclaimUiSlotChange(viewers, isUiItem, current);
    }
  }

  inventory.setItem(index, createButtonItem(content, elementDescription));

  // Read the slot back rather than trusting `item`, so press checks compare
  // like with like.
  const placed = inventory.getItem(index);
  uiButtons.set(index, {
    requested,
    placed: itemSignature(placed),
    item: placed,
  });
}
