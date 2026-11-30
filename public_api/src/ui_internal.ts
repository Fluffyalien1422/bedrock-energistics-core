import { PublicErrorType } from "./error.js";
import { logWarn, raisePublic } from "./log.js";
import { UiElementDefinition } from "./machine_registry_types.js";

/**
 * How often an open UI is redrawn, in ticks, when its definition doesn't say.
 * @internal
 */
export const DEFAULT_UI_UPDATE_INTERVAL = 4;

/**
 * How many slots a storage bar uses when its definition doesn't say.
 * @internal
 */
export const DEFAULT_STORAGE_BAR_SIZE = 4;

/**
 * How many slots a text element uses when its definition doesn't say.
 * @internal
 */
export const DEFAULT_TEXT_SIZE = 1;

/**
 * Checks a UI definition's `updateInterval` before it is registered.
 * @internal
 * @param registering What is being registered, for the error, e.g. "machine
 * 'example:pulverizer'".
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if `updateInterval` is set to anything but a positive integer.
 */
export function validateUiUpdateInterval(
  updateInterval: number | undefined,
  registering: string,
): void {
  if (
    updateInterval !== undefined &&
    (!Number.isInteger(updateInterval) || updateInterval < 1)
  ) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register ${registering}. Expected 'updateInterval' to be a positive integer but got ${String(updateInterval)}.`,
    );
  }
}

/**
 * The container slots a UI element draws into.
 * @internal
 * @remarks
 * Shared by the public API, which checks that a definition's elements don't
 * overlap, and the add-on, which checks a UI entity's container against them.
 */
export function getUiElementSlots(element: UiElementDefinition): number[] {
  switch (element.type) {
    case "storageBar": {
      const size = element.size ?? DEFAULT_STORAGE_BAR_SIZE;
      return Array.from({ length: size }, (_, i) => element.startIndex + i);
    }
    case "text": {
      const size = element.size ?? DEFAULT_TEXT_SIZE;
      return Array.from({ length: size }, (_, i) => element.startIndex + i);
    }
    case "itemSlot":
    case "progressIndicator":
    case "button":
      return [element.index];
    default:
      // Unreachable through the type system. A definition from JavaScript is
      // rejected by validateUiElements before anything asks.
      return [];
  }
}

/**
 * Checks a UI definition's elements before it is registered.
 * @internal
 * @remarks
 * Two elements sharing a slot would each redraw over the other. A button
 * counts any change to its slot as a press, so a button sharing a slot with
 * another element is pressed on every redraw.
 * @param registering What is being registered, for the error, e.g. "machine
 * 'example:pulverizer'".
 * @param allowedTypes The element types this kind of UI supports.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if an element's type isn't allowed, its slot index or size isn't valid, a progress indicator has no frames, a storage bar's texture override has invalid `segments`, or two elements use the same slot.
 */
export function validateUiElements(
  elements: Record<string, UiElementDefinition>,
  registering: string,
  allowedTypes: readonly UiElementDefinition["type"][],
): void {
  const fail = (message: string): never =>
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register ${registering}. ${message}`,
    );

  const expectSlotIndex = (
    elementId: string,
    property: string,
    value: number,
  ): void => {
    if (!Number.isInteger(value) || value < 0) {
      fail(
        `Expected '${property}' of the element '${elementId}' to be a non-negative integer but got ${String(value)}.`,
      );
    }
  };

  // slot -> the ID of the element that uses it
  const slotOwners = new Map<number, string>();

  for (const [elementId, element] of Object.entries(elements)) {
    if (!allowedTypes.includes(element.type)) {
      fail(
        `The element '${elementId}' has the type '${element.type}'. The supported element types are ${allowedTypes.map((type) => `'${type}'`).join(", ")}.`,
      );
    }

    const expectSize = (size: number | undefined): void => {
      if (size !== undefined && (!Number.isInteger(size) || size < 1)) {
        fail(
          `Expected 'size' of the element '${elementId}' to be a positive integer but got ${String(size)}.`,
        );
      }
    };

    switch (element.type) {
      case "storageBar": {
        expectSlotIndex(elementId, "startIndex", element.startIndex);
        expectSize(element.size);

        // The same check registerStorageType makes on a storage type's own
        // texture: a bar divides its capacity by the segment count.
        const textureOverride = element.defaults?.textureOverride;
        const segments =
          typeof textureOverride === "object"
            ? textureOverride.segments
            : undefined;
        if (
          segments !== undefined &&
          (!Number.isInteger(segments) || segments < 1)
        ) {
          fail(
            `Expected the 'segments' of the element '${elementId}''s default texture override to be a positive integer but got ${String(segments)}.`,
          );
        }
        break;
      }
      case "progressIndicator":
        expectSlotIndex(elementId, "index", element.index);
        if (
          typeof element.indicator === "object" &&
          !element.indicator.frames.length
        ) {
          fail(
            `The progress indicator '${elementId}' has no frames. A custom indicator needs at least one.`,
          );
        }
        break;
      case "itemSlot":
      case "button":
        expectSlotIndex(elementId, "index", element.index);
        break;
      case "text":
        expectSlotIndex(elementId, "startIndex", element.startIndex);
        expectSize(element.size);
        break;
    }

    for (const slot of getUiElementSlots(element)) {
      const owner = slotOwners.get(slot);
      if (owner !== undefined) {
        fail(
          `The elements '${owner}' and '${elementId}' both use slot ${slot.toString()}. Each slot can hold only one element.`,
        );
      }
      slotOwners.set(slot, elementId);
    }
  }
}

/**
 * The UI element types a machine supports.
 * @internal
 */
export const MACHINE_UI_ELEMENT_TYPES: readonly UiElementDefinition["type"][] =
  ["storageBar", "itemSlot", "progressIndicator", "button", "text"];

/**
 * The UI element types a standalone UI supports. Storage bars and item slots
 * read a machine block's data, so they need a machine.
 * @internal
 */
export const STANDALONE_UI_ELEMENT_TYPES: readonly UiElementDefinition["type"][] =
  ["progressIndicator", "button", "text"];

/**
 * The keys of an `updateUi` result, and the type of element each one updates.
 * Element types without a key, like item slots, take no updates.
 */
const UI_UPDATE_RESULT_KEYS: Readonly<
  Record<string, UiElementDefinition["type"]>
> = {
  storageBars: "storageBar",
  progressIndicators: "progressIndicator",
  buttons: "button",
  texts: "text",
};

/**
 * Makes a check for an `updateUi` handler's results, which warns once about
 * each key that doesn't update anything.
 * @internal
 * @remarks
 * Bedrock Energistics Core ignores an update for an element that doesn't
 * exist, or that isn't the type its key updates, so a misspelled element ID
 * would otherwise just leave the element showing its defaults. Checked in the
 * public API so that the warning lands in the log of the add-on that made the
 * mistake.
 * @param elements The UI's element definitions. Only their IDs and types are
 * kept.
 * @param allowedTypes The element types this kind of UI supports, which
 * decides the keys its `updateUi` result can have.
 * @param registering What the handler belongs to, for the warning, e.g.
 * "machine 'example:pulverizer'".
 */
export function makeUiUpdateResultCheck(
  elements: Record<string, UiElementDefinition> | undefined,
  allowedTypes: readonly UiElementDefinition["type"][],
  registering: string,
): (result: unknown) => void {
  const elementTypes = new Map(
    Object.entries(elements ?? {}).map(([id, element]) => [id, element.type]),
  );
  // result key -> the element type it updates
  const resultKeys = new Map(
    Object.entries(UI_UPDATE_RESULT_KEYS).filter(([, type]) =>
      allowedTypes.includes(type),
    ),
  );
  const warned = new Set<string>();

  const warnOnce = (warningId: string, message: string): void => {
    if (warned.has(warningId)) return;
    warned.add(warningId);
    logWarn(`The 'updateUi' handler of ${registering} ${message}`);
  };

  return (result) => {
    if (typeof result !== "object" || result === null) return;

    for (const [resultKey, updates] of Object.entries(result) as [
      string,
      unknown,
    ][]) {
      const expectedType = resultKeys.get(resultKey);
      if (!expectedType) {
        warnOnce(
          resultKey,
          `returned the unknown key '${resultKey}', which was ignored. The known keys are ${[
            ...resultKeys.keys(),
          ]
            .map((key) => `'${key}'`)
            .join(", ")}.`,
        );
        continue;
      }

      if (typeof updates !== "object" || updates === null) continue;

      for (const elementId of Object.keys(updates)) {
        const type = elementTypes.get(elementId);
        if (type === expectedType) continue;

        warnOnce(
          `${resultKey}.${elementId}`,
          type === undefined
            ? `returned an update for '${elementId}' in '${resultKey}', but there is no element with that ID. It was ignored.`
            : `returned an update for '${elementId}' in '${resultKey}', but it is a '${type}' element, not a '${expectedType}'. It was ignored.`,
        );
      }
    }
  };
}
