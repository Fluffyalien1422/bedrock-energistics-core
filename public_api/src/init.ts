import * as ipc from "mcbe-addon-ipc";
import { BecIpcListener } from "./bec_ipc_listener.js";
import { VERSION } from "./constants.js";
import { PublicErrorType } from "./error.js";
import { ipcInvoke } from "./ipc_wrapper.js";
import { logWarn, raisePublic } from "./log.js";
import { isBedrockEnergisticsCoreInWorld } from "./misc.js";

let ipcRouter: ipc.Router | undefined;
let initBecVersion: string | undefined;

/**
 * Initializes this package. Some APIs require this to be called.
 * Must be called after `worldLoad`.
 * @beta
 * @remarks
 * `uid` is passed straight to `mcbe-addon-ipc`'s `Router` as its own unique ID.
 * Two routers sharing an ID will receive each other's messages, so if your
 * add-on constructs a `Router` of its own, give it an ID different from the one
 * passed here. Anything identifying your add-on works, as long as nothing else
 * in the world uses it.
 *
 * Once initialized, this package asks Bedrock Energistics Core for its version
 * and logs a warning to the content log if the two can't be relied on to work
 * together. See
 * [Versioning](https://fluffyalien1422.github.io/bedrock-energistics-core/api/documents/Guides.Versioning.html).
 * @param uid A unique ID. Must be between one and `MAX_ROUTER_UID_LENGTH`
 * characters (see `mcbe-addon-ipc`), and can't contain spaces.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has already been initialized, if Bedrock Energistics Core is not in the world, or if called before `worldLoad`.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if `uid` is empty, too long, or contains a space.
 */
export function init(uid: string): void {
  if (ipcRouter) {
    raisePublic(PublicErrorType.InvalidState, "Library already initialized.");
  }

  if (!isBedrockEnergisticsCoreInWorld()) {
    raisePublic(
      PublicErrorType.InvalidState,
      `Cannot initialize library (${uid}). Bedrock Energistics Core is not in the world.`,
    );
  }

  try {
    ipcRouter = new ipc.Router(uid);
  } catch {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Cannot initialize library. The unique ID '${uid}' must be between 1 and ${ipc.MAX_ROUTER_UID_LENGTH.toString()} characters, and can't contain spaces.`,
    );
  }

  checkCoreVersion();
}

/**
 * The "major.minor" part of a version string, which is what has to match: a
 * `@beta` API can change in any minor update.
 */
function majorMinor(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

/**
 * Asks the core pack for its version, and warns if it doesn't match this
 * package's. Runs in the background so that {@link init} can stay synchronous.
 * @remarks
 * A mismatch doesn't fail loudly on its own: a message the core pack doesn't
 * understand is ignored, and a request it doesn't answer times out with an
 * error that doesn't say why.
 */
function checkCoreVersion(): void {
  const versionsDoc =
    "See https://fluffyalien1422.github.io/bedrock-energistics-core/api/documents/Guides.Versioning.html.";

  ipcInvoke<string | null>(BecIpcListener.GetVersion, null).then(
    (coreVersion) => {
      // An unexpected error in the core pack is logged there and answered with
      // `null`; it isn't a version problem.
      if (coreVersion === null) return;
      if (majorMinor(coreVersion) === majorMinor(VERSION)) return;

      logWarn(
        `Bedrock Energistics Core is v${coreVersion}, but this add-on uses the API v${VERSION}. Their major and minor versions should match, since APIs marked @beta can change in any minor update. ${versionsDoc}`,
      );
    },
    () => {
      // The listener was added in v0.13.0, so a core pack that doesn't answer
      // predates it, or isn't running.
      logWarn(
        `Bedrock Energistics Core did not report its version. Either it is older than v0.13.0, which this add-on's API (v${VERSION}) can't be relied on to work with, or its scripts failed to load. ${versionsDoc}`,
      );
    },
  );
}

/**
 * @internal
 */
export function getIpcRouter(): ipc.Router {
  if (!ipcRouter) {
    raisePublic(PublicErrorType.InvalidState, "Library not initialized.");
  }

  return ipcRouter;
}

/**
 * @internal
 */
export function tryGetIpcRouter(): ipc.Router | undefined {
  return ipcRouter;
}

/**
 * @internal
 */
export function __INIT_BEC__(version: string): void {
  initBecVersion = version;
}

/**
 * @internal
 */
export function __GET_INIT_BEC_VER__(): string | undefined {
  return initBecVersion;
}
