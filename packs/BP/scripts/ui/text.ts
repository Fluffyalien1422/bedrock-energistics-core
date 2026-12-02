/**
 * The text element: a run of container slots whose items' name tags carry a
 * string, for `slot_text` labels in JSON UI to show. An item name tag holds at
 * most 255 characters, so longer text is split across the slots.
 */

import { UiTextElementDefinition } from "@/public_api/src";
import {
  MAX_ITEM_NAME_TAG_LENGTH,
  nameTagLength,
  sliceToNameTagLength,
} from "@/public_api/src/name_tag_internal";
import { DEFAULT_TEXT_SIZE } from "@/public_api/src/ui_internal";
import { Container, ItemStack } from "@minecraft/server";
import { isUiItem, UI_EMPTY_SLOT_ITEM_ID } from "../data";
import { logWarn } from "../log";
import { UiViewers } from "./open_uis";
import { reclaimUiSlotChange, UI_ITEM_NAME_PREFIX } from "./ui_items";

/**
 * The elements whose text has been cut off, so that the warning is only
 * logged once per element.
 *
 * key = the element's description
 */
const warnedOverflows = new Set<string>();

/**
 * Updates the formatting codes in effect after `text`, given those in effect
 * before it.
 * @remarks
 * `§r` clears them all. Otherwise only the last use of each code is kept, in
 * order: re-applying those has the same effect as the whole sequence, whether
 * or not a color code resets the formats before it, and keeps the list short.
 * @param codes The codes in effect, without their `§`.
 */
function applyFormattingCodes(codes: string[], text: string): string[] {
  let result = codes;
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] !== "§") continue;

    const code = text[i + 1];
    i++;
    if (code === "r") {
      result = [];
    } else {
      result = [...result.filter((other) => other !== code), code];
    }
  }
  return result;
}

/**
 * Splits text into name tags, one per slot.
 * @remarks
 * Each name tag starts with {@link UI_ITEM_NAME_PREFIX} and the formatting
 * codes still in effect from the name tags before it, since each one is shown
 * by its own label. A split is made at the last line break or space that fits,
 * and that character is dropped since the next label starts on a new line
 * anyway. A word too long for a name tag is split wherever it has to be, but
 * never between a `§` and its code.
 * @param maxNameTags How many name tags there is room for.
 * @returns The name tags, and whether the text needed more than `maxNameTags`
 * of them. Empty text gives no name tags.
 */
export function splitTextIntoNameTags(
  text: string,
  maxNameTags: number,
): { nameTags: string[]; overflowed: boolean } {
  const nameTags: string[] = [];
  let rest = text;
  let codes: string[] = [];

  while (rest.length) {
    if (nameTags.length === maxNameTags) {
      return { nameTags, overflowed: true };
    }

    const prefix =
      UI_ITEM_NAME_PREFIX + codes.map((code) => `§${code}`).join("");
    // Name tags are measured in UTF-8 bytes, where a '§' takes two.
    const room = MAX_ITEM_NAME_TAG_LENGTH - nameTagLength(prefix);

    if (nameTagLength(rest) <= room) {
      nameTags.push(prefix + rest);
      break;
    }

    // Never separates a '§' from its code.
    let piece = sliceToNameTagLength(rest, room);

    // The last line break or space, whichever comes later, so that each name
    // tag holds as much as it can. The break character is dropped.
    const end = Math.max(piece.lastIndexOf("\n"), piece.lastIndexOf(" "));
    let next: number;
    if (end > 0) {
      piece = piece.slice(0, end);
      next = end + 1;
    } else {
      next = piece.length;
    }

    nameTags.push(prefix + piece);
    codes = applyFormattingCodes(codes, piece);
    rest = rest.slice(next);
  }

  return { nameTags, overflowed: false };
}

/**
 * Draws a text element: one name tag per slot, from
 * {@link splitTextIntoNameTags}, on the empty slot item, which has a blank name
 * of its own. Slots past the end of the text get it without a name. A slot
 * that already shows the right name tag is left alone.
 * @remarks
 * A player can't do anything useful with these slots, but they are still
 * slots: anything a player takes out or puts in is cleaned up first, the way
 * progress indicators do it.
 * @param elementDescription Names the element in warnings.
 */
export function handleText(
  inventory: Container,
  element: UiTextElementDefinition,
  viewers: UiViewers,
  elementDescription: string,
  text = "",
): void {
  const size = element.size ?? DEFAULT_TEXT_SIZE;

  const { nameTags, overflowed } = splitTextIntoNameTags(text, size);
  if (overflowed && !warnedOverflows.has(elementDescription)) {
    warnedOverflows.add(elementDescription);
    logWarn(
      `The text for ${elementDescription} doesn't fit in its ${size.toString()} slot(s) and was cut off. Give it a larger 'size'.`,
    );
  }

  for (let i = 0; i < size; i++) {
    const slot = element.startIndex + i;
    const nameTag = nameTags.at(i);

    const current = inventory.getItem(slot);
    if (!current || !isUiItem(current)) {
      reclaimUiSlotChange(viewers, isUiItem, current);
    } else if (
      current.typeId === UI_EMPTY_SLOT_ITEM_ID &&
      current.nameTag === nameTag
    ) {
      continue;
    }

    const item = new ItemStack(UI_EMPTY_SLOT_ITEM_ID);
    if (nameTag !== undefined) item.nameTag = nameTag;
    inventory.setItem(slot, item);
  }
}
