/**
 * The text element: a container slot whose item's hover text carries a string,
 * for a `container_slot_text` label in JSON UI to show. The first line goes in
 * the item's name tag and the rest in its lore: lore alone would still be
 * shown under the item's blank name, a blank line.
 */

import { UiTextElementDefinition } from "@/public_api/src";
import {
  MAX_ITEM_NAME_TAG_LENGTH,
  nameTagLength,
  sliceToNameTagLength,
} from "@/public_api/src/name_tag_internal";
import { Container, ItemStack } from "@minecraft/server";
import { isUiItem, UI_EMPTY_SLOT_ITEM_ID } from "../data";
import { logWarn } from "../log";
import {
  MAX_LORE_LINE_COUNT,
  MAX_LORE_LINE_LENGTH,
  sliceToLoreLineLength,
} from "../utils/item";
import { UiViewers } from "./open_uis";
import { reclaimUiSlotChange, UI_ITEM_NAME_PREFIX } from "./ui_items";

/**
 * Starts each lore line: lore is purple and italic unless its formatting is
 * reset.
 */
const LORE_LINE_PREFIX = "§r";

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
 * Ends a piece of text at its last break character. Each of `breakCharacters`
 * is tried in turn, so the first one the piece contains wins. The break
 * character is dropped, since what follows starts on a new line anyway. A
 * piece without any is kept whole.
 * @returns The piece, and how much of the text it used up.
 */
function endAtBreak(
  piece: string,
  breakCharacters: readonly string[],
): [string, number] {
  for (const character of breakCharacters) {
    const end = piece.lastIndexOf(character);
    if (end > 0) return [piece.slice(0, end), end + 1];
  }
  return [piece, piece.length];
}

/**
 * Splits text into a name tag and lore.
 * @remarks
 * The name tag is {@link UI_ITEM_NAME_PREFIX} and the first line, split at its
 * last space that fits if it's too long for a name tag.
 *
 * The rest goes in as few lore lines as it fits in. Formatting carries over a
 * line break inside a lore line, but not from one lore line to the next, so
 * each lore line starts with {@link LORE_LINE_PREFIX} and the formatting codes
 * still in effect from the text before it. A lore line ends at its last line
 * break that fits, or failing that its last space, where the split shows as a
 * line break.
 *
 * A word too long for a name tag or a lore line is split wherever it has to
 * be, but never between a `§` and its code.
 * @returns The name tag and lore, and whether the text needed more lore lines
 * than an item accepts. Empty text gives neither.
 */
function splitText(text: string): {
  nameTag: string | undefined;
  lore: string[];
  overflowed: boolean;
} {
  if (!text) return { nameTag: undefined, lore: [], overflowed: false };

  const lineEnd = text.indexOf("\n");
  const firstLine = lineEnd === -1 ? text : text.slice(0, lineEnd);
  // Name tags are measured in UTF-8 bytes, where a '§' takes two.
  const nameTagRoom =
    MAX_ITEM_NAME_TAG_LENGTH - nameTagLength(UI_ITEM_NAME_PREFIX);

  let nameTagText = firstLine;
  let rest = lineEnd === -1 ? "" : text.slice(lineEnd + 1);
  if (nameTagLength(firstLine) > nameTagRoom) {
    let used: number;
    [nameTagText, used] = endAtBreak(
      sliceToNameTagLength(firstLine, nameTagRoom),
      [" "],
    );
    rest = text.slice(used);
  }
  const nameTag = UI_ITEM_NAME_PREFIX + nameTagText;

  const lore: string[] = [];
  let codes = applyFormattingCodes([], nameTagText);

  while (rest.length) {
    if (lore.length === MAX_LORE_LINE_COUNT) {
      return { nameTag, lore, overflowed: true };
    }

    const prefix = LORE_LINE_PREFIX + codes.map((code) => `§${code}`).join("");
    const room = MAX_LORE_LINE_LENGTH - prefix.length;

    if (rest.length <= room) {
      lore.push(prefix + rest);
      break;
    }

    // A line break first: ending there doesn't add a line break of its own.
    const [piece, used] = endAtBreak(sliceToLoreLineLength(rest, room), [
      "\n",
      " ",
    ]);
    lore.push(prefix + piece);
    codes = applyFormattingCodes(codes, piece);
    rest = rest.slice(used);
  }

  return { nameTag, lore, overflowed: false };
}

/**
 * Draws a text element: the empty slot item, which has a blank name of its
 * own, with the name tag and lore from {@link splitText}. Empty text leaves it
 * blank. A slot that already shows the right text is left alone.
 * @remarks
 * A player can't do anything useful with this slot, but it is still a slot:
 * anything a player takes out or puts in is cleaned up first, the way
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
  const { nameTag, lore, overflowed } = splitText(text);
  if (overflowed && !warnedOverflows.has(elementDescription)) {
    warnedOverflows.add(elementDescription);
    logWarn(
      `The text for ${elementDescription} is too long for a text element, which holds about ${(MAX_LORE_LINE_COUNT * MAX_LORE_LINE_LENGTH).toString()} characters, and was cut off.`,
    );
  }

  const current = inventory.getItem(element.index);
  if (!current || !isUiItem(current)) {
    reclaimUiSlotChange(viewers, isUiItem, current);
  } else if (
    current.typeId === UI_EMPTY_SLOT_ITEM_ID &&
    current.nameTag === nameTag &&
    JSON.stringify(current.getLore()) === JSON.stringify(lore)
  ) {
    return;
  }

  const item = new ItemStack(UI_EMPTY_SLOT_ITEM_ID);
  if (nameTag !== undefined) item.nameTag = nameTag;
  if (lore.length) item.setLore(lore);
  inventory.setItem(element.index, item);
}
