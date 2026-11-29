import { PublicErrorType } from "./error.js";
import { raisePublic } from "./log.js";

/**
 * How often an open UI is redrawn, in ticks, when its definition doesn't say.
 * @internal
 */
export const DEFAULT_UI_UPDATE_INTERVAL = 4;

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
