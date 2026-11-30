import { BecIpcListener } from "./bec_ipc_listener.js";
import { PublicErrorType } from "./error.js";
import { getIpcRouter } from "./init.js";
import { IpcListenerType, makeIpcListenerName } from "./ipc_listener_type.js";
import {
  ipcInvoke,
  ipcSend,
  registerOrOverrideIpcListener,
} from "./ipc_wrapper.js";
import { raisePublic } from "./log.js";
import { UiElements } from "./ui_elements.js";
import { isRegistrationOpen } from "./registration_open.js";
import {
  IpcStandaloneUiCallbackArg,
  IpcStandaloneUiOnButtonPressedPayload,
  RegisteredStandaloneUiData,
} from "./standalone_ui_registry_internal.js";
import {
  StandaloneUiCallbackName,
  StandaloneUiDefinition,
  StandaloneUiElementDefinitions,
} from "./standalone_ui_registry_types.js";
import { UiElementIds } from "./machine_registry_types.js";
import {
  DEFAULT_UI_UPDATE_INTERVAL,
  makeUiUpdateResultCheck,
  STANDALONE_UI_UPDATE_RESULT_KEYS,
  validateUiElements,
  validateUiUpdateInterval,
} from "./ui_internal.js";

/**
 * The UI element types a standalone UI supports.
 */
const STANDALONE_UI_ELEMENT_TYPES = [
  "progressIndicator",
  "button",
  "text",
] as const;

/**
 * value should be `undefined` if the standalone UI does not exist
 */
const standaloneUiCache = new Map<string, RegisteredStandaloneUi | undefined>();
const ownRegisteredStandaloneUis = new Map<string, RegisteredStandaloneUi>();

/**
 * A registered standalone UI definition.
 * @beta
 * @see {@link StandaloneUiDefinition}, {@link registerStandaloneUi}.
 */
export class RegisteredStandaloneUi {
  /**
   * The UI elements of this standalone UI.
   * @beta
   */
  readonly uiElements: UiElements;

  private constructor(
    /**
     * @internal
     */
    protected readonly data: RegisteredStandaloneUiData,
  ) {
    this.uiElements = new UiElements(data.uiElements);
  }

  /**
   * @returns The ID of this standalone UI.
   * @beta
   */
  get id(): string {
    return this.data.id;
  }

  /**
   * @returns The type ID of the entity whose container is this UI.
   * @beta
   */
  get entityTypeId(): string {
    return this.data.entityId;
  }

  /**
   * @returns How often this UI is redrawn while it is open, in ticks.
   * @beta
   */
  get updateInterval(): number {
    return this.data.updateInterval ?? DEFAULT_UI_UPDATE_INTERVAL;
  }

  /**
   * Tests if the registered standalone UI has a specific callback (event or
   * handler).
   * @beta
   * @param name The name of the callback.
   * @returns Whether the standalone UI defines the specified callback.
   */
  hasCallback(name: StandaloneUiCallbackName): boolean {
    switch (name) {
      case "onButtonPressed":
        return !!this.data.onButtonPressedEvent;
      case "updateUi":
        return !!this.data.updateUiEvent;
      default:
        // Unreachable through the type system, but a JavaScript caller can
        // pass an unknown name, and implicitly returning `undefined` from a
        // `boolean` method would be worse than returning `false`.
        return false;
    }
  }

  /**
   * Get a standalone UI registered by this pack by its ID.
   * @beta
   * @remarks
   * This will only include standalone UIs that have been registered by this pack. If a standalone UI registered by this pack has been overriden by another pack, this will return the original version registered by this pack. Use {@link RegisteredStandaloneUi.get} to get standalone UIs registered by any pack.
   * @param id The ID of the standalone UI to get.
   * @returns The registered standalone UI, or `undefined` if it does not exist.
   */
  static getOwn(id: string): RegisteredStandaloneUi | undefined {
    return ownRegisteredStandaloneUis.get(id);
  }

  /**
   * Get a registered standalone UI by its ID.
   * @beta
   * @param id The ID of the standalone UI to get.
   * @returns The registered standalone UI, or `undefined` if it does not exist.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async get(id: string): Promise<RegisteredStandaloneUi | undefined> {
    if (standaloneUiCache.has(id)) {
      return standaloneUiCache.get(id);
    }

    const isRegistrationOngoing = isRegistrationOpen();
    // if registration is still ongoing, check own registered standalone UIs
    // first. we don't want to do this if registration has ended, since the
    // standalone UI may have been overriden by another pack.
    if (isRegistrationOngoing && ownRegisteredStandaloneUis.has(id)) {
      return ownRegisteredStandaloneUis.get(id);
    }

    const data = await ipcInvoke<RegisteredStandaloneUiData | null>(
      BecIpcListener.GetRegisteredStandaloneUi,
      id,
    );

    const result = data ? new RegisteredStandaloneUi(data) : undefined;

    if (!isRegistrationOngoing) {
      standaloneUiCache.set(id, result);
    }

    return result;
  }

  /**
   * Get a registered standalone UI by its ID or throw an error if it doesn't
   * exist.
   * @beta
   * @param id The ID of the standalone UI to get.
   * @returns The registered standalone UI.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.NotRegistered} if the standalone UI does not exist in the registry.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async forceGet(id: string): Promise<RegisteredStandaloneUi> {
    const registered = await RegisteredStandaloneUi.get(id);
    if (!registered) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `Expected '${id}' to be registered as a standalone UI, but it could not be found in the standalone UI registry.`,
      );
    }
    return registered;
  }
}

/**
 * Registers a standalone UI: a chest UI that isn't part of a machine, such as a
 * menu opened from an item. This function should be called in the `worldLoad`
 * after event.
 * @beta
 * @remarks
 * A machine with a UI doesn't need this; give the machine definition
 * `description.ui` instead.
 *
 * The UI is the container of an entity that the registering add-on spawns
 * and lets the player open. Bedrock Energistics Core draws and updates the
 * elements while a player has that container open. See the
 * [Standalone UIs](https://fluffyalien1422.github.io/bedrock-energistics-core/api/documents/Guides.Standalone_UIs.html)
 * guide.
 * @template TElements The UI's element definitions, inferred from
 * `description.ui.elements`, so that TypeScript checks the element IDs used in
 * `updateUi` results and `onButtonPressed`. See {@link UiElementIds}.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if registration has been closed, or if this package has not been initialized (see {@link init}).
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if `updateInterval` isn't a positive integer, or if a UI element is invalid: it is a storage bar or item slot (which only machines support), two elements use the same slot, a slot index isn't valid, or a custom progress indicator has no frames.
 */
export function registerStandaloneUi<
  TElements extends StandaloneUiElementDefinitions =
    StandaloneUiElementDefinitions,
>(definition: StandaloneUiDefinition<TElements>): void {
  const { id, entityTypeId, ui, updateInterval } = definition.description;
  const registering = `standalone UI '${id}'`;

  if (!isRegistrationOpen()) {
    raisePublic(
      PublicErrorType.InvalidState,
      `Attempted to register ${registering} after registration was closed.`,
    );
  }

  // Storage bars and item slots read a machine block's data.
  validateUiElements(ui.elements, registering, STANDALONE_UI_ELEMENT_TYPES);
  validateUiUpdateInterval(updateInterval, registering);

  // Fail before any listener is registered or the UI is recorded locally,
  // rather than partway through, if the library hasn't been initialized.
  getIpcRouter();

  let updateUiEvent: string | undefined;
  if (definition.handlers?.updateUi) {
    updateUiEvent = makeIpcListenerName(
      id,
      IpcListenerType.StandaloneUiUpdateUiHandler,
    );

    const callback = definition.handlers.updateUi.bind(null);
    const checkResult = makeUiUpdateResultCheck(
      ui.elements,
      STANDALONE_UI_UPDATE_RESULT_KEYS,
      registering,
    );

    registerOrOverrideIpcListener(updateUiEvent, async (payload) => {
      const data = payload as IpcStandaloneUiCallbackArg;

      const result = await callback({
        entityId: data.entityId,
        playerId: data.playerId,
      });
      checkResult(result);
      return result;
    });
  }

  let onButtonPressedEvent: string | undefined;
  if (definition.events?.onButtonPressed) {
    onButtonPressedEvent = makeIpcListenerName(
      id,
      IpcListenerType.StandaloneUiOnButtonPressedEvent,
    );

    const callback = definition.events.onButtonPressed.bind(null);

    // Awaited so that the IPC layer logs an error the callback rejects with,
    // instead of it going unhandled.
    registerOrOverrideIpcListener(onButtonPressedEvent, async (payload) => {
      const data = payload as IpcStandaloneUiOnButtonPressedPayload;
      await callback({
        entityId: data.entityId,
        playerId: data.playerId,
        // The core pack only reports presses of this UI's buttons.
        elementId: data.elementId as UiElementIds<TElements, "button">,
      });
      return null;
    });
  }

  const payload: RegisteredStandaloneUiData = {
    // definition
    id,
    // The payload keeps the old name: it is a wire format.
    entityId: entityTypeId,
    uiElements: ui.elements,
    updateInterval,
    // events
    updateUiEvent,
    onButtonPressedEvent,
  };
  ownRegisteredStandaloneUis.set(
    payload.id,
    // @ts-expect-error internal use of private constructor
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    new RegisteredStandaloneUi(payload),
  );

  ipcSend(BecIpcListener.RegisterStandaloneUi, payload);
}
