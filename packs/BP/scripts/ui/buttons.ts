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
import { UI_ITEM_COPY_LORE_MARKER, UI_ITEM_TAG } from "../data";
import { logWarn } from "../log";
import { tryCreateItemStack } from "../utils/item";
import { UiViewers } from "./open_uis";
import {
  findSlotChanger,
  reclaimUiSlotChange,
  UI_ITEM_NAME_PREFIX,
} from "./ui_items";

/** The most lore lines an item accepts. `ItemStack.setLore` throws past it. */
const MAX_LORE_LINES = 20;
/** The longest string lore line an item accepts. */
const MAX_LORE_LINE_LENGTH = 50;

const ERROR_ITEM_ID = "fluffyalien_energisticscore:ui_error";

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
 * key = UI entity id, then slot index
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
 * Cuts lore down to what an item accepts, with a warning, so that setting it
 * can't throw for length reasons. Room is kept for the UI item copy marker
 * when the item needs one.
 */
function fitLore(
  lore: (RawMessage | string)[],
  reserveMarkerLine: boolean,
  elementDescription: string,
): (RawMessage | string)[] {
  const maxLines = reserveMarkerLine ? MAX_LORE_LINES - 1 : MAX_LORE_LINES;
  let fitted = lore;
  if (fitted.length > maxLines) {
    logWarn(
      `The lore for ${elementDescription} has more than ${maxLines.toString()} lines and was truncated.`,
    );
    fitted = fitted.slice(0, maxLines);
  }

  return fitted.map((line) => {
    if (typeof line !== "string" || line.length <= MAX_LORE_LINE_LENGTH) {
      return line;
    }
    logWarn(
      `A lore line for ${elementDescription} is longer than ${MAX_LORE_LINE_LENGTH.toString()} characters and was truncated: '${line}'.`,
    );
    return line.slice(0, MAX_LORE_LINE_LENGTH);
  });
}

/**
 * Creates the item a button shows. Problems with the content (an unknown item,
 * lore the item won't take) log a warning and give the error item instead, as
 * the content comes from a dependent add-on.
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
  if (!item) return new ItemStack(ERROR_ITEM_ID);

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
  const lore = Array.isArray(rawLore)
    ? fitLore(rawLore as (RawMessage | string)[], isCopy, elementDescription)
    : [];
  if (isCopy) lore.push(UI_ITEM_COPY_LORE_MARKER);

  if (lore.length) {
    try {
      item.setLore(lore);
    } catch (e) {
      logWarn(
        `Failed to set the lore for ${elementDescription}: ${String(e)}.`,
      );
      return new ItemStack(ERROR_ITEM_ID);
    }
  }

  return item;
}

/**
 * Forgets what was drawn into an entity's button slots. Call this when its UI
 * opens or closes.
 */
export function forgetDrawnButtons(entityId: string): void {
  drawnButtons.delete(entityId);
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
  entityId: string,
  index: number,
  viewers: UiViewers,
  onPress: (presser: Player) => void,
): void {
  const drawn = drawnButtons.get(entityId)?.get(index);
  if (!drawn) return;

  const current = inventory.getItem(index);
  if (itemSignature(current) === drawn.placed) return;

  const drawnItem = drawn.item;
  const presser = findSlotChanger(
    viewers,
    (item) => !!drawnItem && isDrawnButtonItem(item, drawnItem),
  );

  inventory.setItem(index, drawnItem?.clone());

  // Nobody has the UI open any more, so nobody is holding the button item.
  if (!presser) return;

  reclaimUiSlotChange(presser, current);
  onPress(presser);
}

/**
 * Draws a button element, first checking for a press the per-tick check hasn't
 * seen yet, so the redraw can't hide it. Skips the slot if its content hasn't
 * changed since it was last drawn, so a problem with the content is only
 * warned about once.
 * @remarks
 * The first draw after {@link forgetDrawnButtons} just places the button, as
 * there is nothing drawn to compare the slot with.
 * @param elementDescription Names the element in warnings.
 */
export function handleButton(
  inventory: Container,
  entityId: string,
  index: number,
  viewers: UiViewers,
  elementDescription: string,
  content: ButtonContent,
  onPress: (presser: Player) => void,
): void {
  checkButtonPress(inventory, entityId, index, viewers, onPress);

  const requested = JSON.stringify(content);

  let entityButtons = drawnButtons.get(entityId);
  if (!entityButtons) {
    entityButtons = new Map();
    drawnButtons.set(entityId, entityButtons);
  }

  if (entityButtons.get(index)?.requested === requested) return;

  inventory.setItem(index, createButtonItem(content, elementDescription));

  // Read the slot back rather than trusting `item`, so press checks compare
  // like with like.
  const placed = inventory.getItem(index);
  entityButtons.set(index, {
    requested,
    placed: itemSignature(placed),
    item: placed,
  });
}
