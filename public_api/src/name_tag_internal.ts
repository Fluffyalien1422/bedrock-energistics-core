/**
 * The longest name tag an item accepts, in UTF-8 bytes. `ItemStack.nameTag`
 * and `ContainerSlot.nameTag` throw if set to anything longer.
 * @internal
 * @remarks
 * The game counts bytes, not characters: `§` and other non-ASCII characters
 * take two or more. Measure with {@link nameTagLength}.
 */
export const MAX_ITEM_NAME_TAG_LENGTH = 255;

/** The UTF-8 length of one code point. */
function codePointLength(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/**
 * The length of a name tag as the game measures it, in UTF-8 bytes.
 * @internal
 */
export function nameTagLength(nameTag: string): number {
  let length = 0;
  for (const character of nameTag) {
    length += codePointLength(character.codePointAt(0)!);
  }
  return length;
}

/**
 * The longest start of `text` that is at most `maxLength` UTF-8 bytes long.
 * It never splits a character, or a `§` from the code after it.
 * @internal
 */
export function sliceToNameTagLength(text: string, maxLength: number): string {
  let length = 0;
  let end = 0;
  for (const character of text) {
    length += codePointLength(character.codePointAt(0)!);
    if (length > maxLength) break;
    end += character.length;
  }
  const slice = text.slice(0, end);
  return slice.endsWith("§") ? slice.slice(0, -1) : slice;
}

/**
 * Cuts a name tag down to {@link MAX_ITEM_NAME_TAG_LENGTH} bytes, with a
 * warning, so that setting it on an item can't throw. Name tags set on items
 * often come from add-ons (UI labels, button names, storage type names,
 * machine item stacks).
 * @internal
 * @param nameTag The name tag to set.
 * @param context What the name tag is for, for the warning, e.g. "the
 * 'progress' element of 'example:pulverizer'".
 * @param warn The calling pack's warning logger.
 */
export function fitItemNameTag(
  nameTag: string,
  context: string,
  warn: (message: string) => void,
): string {
  if (nameTagLength(nameTag) <= MAX_ITEM_NAME_TAG_LENGTH) return nameTag;

  warn(
    `The name tag for ${context} is longer than ${MAX_ITEM_NAME_TAG_LENGTH.toString()} bytes and was truncated: '${nameTag}'. A formatting code's '§', like other non-ASCII characters, takes two or more bytes.`,
  );
  return sliceToNameTagLength(nameTag, MAX_ITEM_NAME_TAG_LENGTH);
}
