import {
  MachineCallbackName,
  MachineDefinition,
  MachineDefinitionDescription,
  MachineUiContainer,
  UiElementDefinitions,
  UiElementIds,
} from "./machine_registry_types.js";
import {
  IpcMachineOnStorageSetEventArg,
  IpcMachineUpdateUiHandlerArg,
  IpcNetworkStatsEventArg,
  IpcOnButtonPressedPayload,
  IpcReceiveHandlerPayload,
  RegisteredMachineData,
} from "./machine_registry_internal.js";
import { deserializeDimensionLocation } from "./serialize_utils.js";
import {
  ipcInvoke,
  ipcSend,
  registerOrOverrideIpcListener,
} from "./ipc_wrapper.js";
import { isRegistrationOpen } from "./registration_open.js";
import { raisePublic } from "./log.js";
import { PublicErrorType } from "./error.js";
import { getIpcRouter } from "./init.js";
import { BecIpcListener } from "./bec_ipc_listener.js";
import { IpcListenerType, makeIpcListenerName } from "./ipc_listener_type.js";
import { UiElements } from "./ui_elements.js";
import { MachineNetwork } from "./network.js";
import {
  DEFAULT_UI_UPDATE_INTERVAL,
  MACHINE_UI_ELEMENT_TYPES,
  makeUiUpdateResultCheck,
  validateUiElements,
  validateUiUpdateInterval,
} from "./ui_internal.js";

/**
 * value should be `undefined` if the machine does not exist
 */
const machineCache = new Map<string, RegisteredMachine | undefined>();
const ownRegisteredMachines = new Map<string, RegisteredMachine>();

/**
 * A registered machine definition.
 * @beta
 * @see {@link MachineDefinition}, {@link registerMachine}
 */
export class RegisteredMachine {
  /**
   * The UI elements of this machine.
   * @beta
   */
  readonly uiElements: UiElements | undefined;

  private constructor(
    /**
     * @internal
     */
    protected readonly data: RegisteredMachineData,
  ) {
    if (data.uiElements) {
      this.uiElements = new UiElements(data.uiElements);
    }
  }

  /**
   * @returns The ID of this machine.
   * @beta
   */
  get id(): string {
    return this.data.id;
  }

  /**
   * @returns What holds this machine's UI: an entity, or its block's own
   * container. See {@link MachineDefinitionDescription.uiContainer}.
   * @beta
   */
  get uiContainer(): MachineUiContainer {
    return this.data.uiContainer ?? "entity";
  }

  /**
   * @returns The type ID of this machine's entity.
   * @beta
   * @remarks
   * Only meaningful when {@link RegisteredMachine.uiContainer} is `"entity"`.
   * A machine whose UI is its block's own container has no entity, and this
   * gives the default.
   */
  get entityTypeId(): string {
    return this.data.entityId ?? this.data.id;
  }

  /**
   * @returns The default name tag for this machine's entity.
   * @beta
   * @remarks
   * Only meaningful when {@link RegisteredMachine.uiContainer} is `"entity"`.
   * A machine whose UI is its block's own container has no entity, and this
   * gives the default.
   */
  get defaultEntityNameTag(): string {
    return this.data.defaultEntityNameTag ?? this.data.id;
  }

  /**
   * @returns Whether this machine has a persistent entity or not
   * @beta
   * @remarks
   * Only meaningful when {@link RegisteredMachine.uiContainer} is `"entity"`.
   * A machine whose UI is its block's own container has no entity, and this
   * is `false`.
   */
  get persistentEntity(): boolean {
    return this.data.persistentEntity ?? false;
  }

  /**
   * @returns The max amount of each storage type in this machine.
   * @beta
   */
  get maxStorage(): number {
    return this.data.maxStorage ?? 6400;
  }

  /**
   * @returns How often this machine's UI is redrawn while it is open, in ticks.
   * @beta
   */
  get updateInterval(): number {
    return this.data.updateInterval ?? DEFAULT_UI_UPDATE_INTERVAL;
  }

  /**
   * Tests if the registered machine has a specific callback (event or handler).
   * @beta
   * @param name The name of the callback.
   * @returns Whether the machine defines the specified callback.
   */
  hasCallback(name: MachineCallbackName): boolean {
    switch (name) {
      case "onButtonPressed":
        return !!this.data.onButtonPressedEvent;
      case "onNetworkAllocationCompleted":
        return !!this.data.networkStatEvent;
      case "onStorageSet":
        return !!this.data.onStorageSetEvent;
      case "receive":
        return !!this.data.receiveHandlerEvent;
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
   * Get a machine registered by this pack by its ID.
   * @beta
   * @remarks
   * This will only include machines that have been registered by this pack. If a machine registered by this pack has been overriden by another pack, this will return the original version registered by this pack. Use {@link RegisteredMachine.get} to get machines registered by any pack.
   * @param id The ID of the machine to get.
   * @returns The registered machine, or `undefined` if it does not exist.
   */
  static getOwn(id: string): RegisteredMachine | undefined {
    return ownRegisteredMachines.get(id);
  }

  /**
   * Get a registered machine by its ID.
   * @beta
   * @param id The ID of the machine to get.
   * @returns The registered machine, or `undefined` if it does not exist.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async get(id: string): Promise<RegisteredMachine | undefined> {
    if (machineCache.has(id)) {
      return machineCache.get(id);
    }

    const isRegistrationOngoing = isRegistrationOpen();
    // if registration is still ongoing, check own registered machines first.
    // we don't want to do this if registration has ended, since the machine
    // may have been overriden by another pack.
    if (isRegistrationOngoing && ownRegisteredMachines.has(id)) {
      return ownRegisteredMachines.get(id);
    }

    const data = await ipcInvoke<RegisteredMachineData | null>(
      BecIpcListener.GetRegisteredMachine,
      id,
    );

    const result = data ? new RegisteredMachine(data) : undefined;

    if (!isRegistrationOngoing) {
      machineCache.set(id, result);
    }

    return result;
  }

  /**
   * Get a registered machine by its ID or throw an error if it doesn't exist.
   * @beta
   * @param id The ID of the machine to get.
   * @returns The registered machine.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.NotRegistered} if the machine does not exist in the registry.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async forceGet(id: string): Promise<RegisteredMachine> {
    const registered = await RegisteredMachine.get(id);
    if (!registered) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `Expected '${id}' to be registered as a machine, but it could not be found in the machine registry.`,
      );
    }
    return registered;
  }
}

/**
 * Checks a machine definition's `uiContainer` against the rest of its
 * description before it is registered.
 * @param registering What is being registered, for the error, e.g. "machine
 * 'example:pulverizer'".
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if `uiContainer` isn't valid, or if it is `"block"` and `ui` is missing or an entity option is set.
 */
function validateUiContainer(
  description: MachineDefinitionDescription,
  registering: string,
): void {
  // A definition from JavaScript can hold anything.
  const uiContainer: string | undefined = description.uiContainer;
  if (uiContainer === undefined || uiContainer === "entity") return;

  if (uiContainer !== "block") {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register ${registering}. Expected 'uiContainer' to be "entity" or "block" but got ${JSON.stringify(uiContainer)}.`,
    );
  }

  if (!description.ui) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register ${registering}. Its 'uiContainer' is "block", which needs 'ui'.`,
    );
  }

  const entityOptions = (
    ["entityTypeId", "defaultEntityNameTag", "persistentEntity"] as const
  ).filter((option) => description[option] !== undefined);
  if (entityOptions.length) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register ${registering}. Its 'uiContainer' is "block", so it has no entity, but it sets ${entityOptions.map((option) => `'${option}'`).join(", ")}.`,
    );
  }
}

/**
 * Registers a machine. This function should be called in the `worldLoad` after event.
 * @beta
 * @template TElements The machine's UI element definitions, inferred from
 * `description.ui.elements`, so that TypeScript checks the element IDs used in
 * `updateUi` results and `onButtonPressed`. See {@link UiElementIds}.
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if registration has been closed, or if this package has not been initialized (see {@link init}).
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if `updateInterval` isn't a positive integer, if a UI element is invalid (two elements use the same slot, a slot index or size isn't valid, or a custom progress indicator has no frames), or if `uiContainer` is `"block"` and `ui` is missing or an entity option (`entityTypeId`, `defaultEntityNameTag` or `persistentEntity`) is set.
 */
export function registerMachine<
  TElements extends UiElementDefinitions = UiElementDefinitions,
>(definition: MachineDefinition<TElements>): void {
  const registering = `machine '${definition.description.id}'`;

  if (!isRegistrationOpen()) {
    raisePublic(
      PublicErrorType.InvalidState,
      `Attempted to register ${registering} after registration was closed.`,
    );
  }

  validateUiUpdateInterval(definition.description.updateInterval, registering);
  validateUiContainer(definition.description, registering);
  if (definition.description.ui) {
    validateUiElements(
      definition.description.ui.elements,
      registering,
      MACHINE_UI_ELEMENT_TYPES,
    );
  }

  // Fail before any listener is registered or the machine is recorded locally,
  // rather than partway through, if the library hasn't been initialized.
  getIpcRouter();

  let updateUiEvent: string | undefined;
  if (definition.handlers?.updateUi) {
    updateUiEvent = makeIpcListenerName(
      definition.description.id,
      IpcListenerType.MachineUpdateUiHandler,
    );

    const callback = definition.handlers.updateUi.bind(null);
    const checkResult = makeUiUpdateResultCheck(
      definition.description.ui?.elements,
      MACHINE_UI_ELEMENT_TYPES,
      registering,
    );

    registerOrOverrideIpcListener(updateUiEvent, async (payload) => {
      const data = payload as IpcMachineUpdateUiHandlerArg;

      const result = await callback({
        blockLocation: deserializeDimensionLocation(data.blockLocation),
        entityId: data.entityId,
      });
      checkResult(result);
      return result;
    });
  }

  let receiveHandlerEvent: string | undefined;
  if (definition.handlers?.receive) {
    receiveHandlerEvent = makeIpcListenerName(
      definition.description.id,
      IpcListenerType.MachineReceiveHandler,
    );

    const callback = definition.handlers.receive.bind(null);

    registerOrOverrideIpcListener(receiveHandlerEvent, (payload) => {
      const data = payload as IpcReceiveHandlerPayload;

      return callback({
        blockLocation: deserializeDimensionLocation(data.blockLocation),
        receiveType: data.receiveType,
        receiveAmount: data.receiveAmount,
      });
    });
  }

  let onButtonPressedEvent: string | undefined;
  if (definition.events?.onButtonPressed) {
    onButtonPressedEvent = makeIpcListenerName(
      definition.description.id,
      IpcListenerType.MachineOnButtonPressedEvent,
    );

    const callback = definition.events.onButtonPressed.bind(null);

    // Awaited, like the other events, so that the IPC layer logs an error the
    // callback rejects with, instead of it going unhandled.
    registerOrOverrideIpcListener(onButtonPressedEvent, async (payload) => {
      const data = payload as IpcOnButtonPressedPayload;
      await callback({
        blockLocation: deserializeDimensionLocation(data.blockLocation),
        playerId: data.playerId,
        entityId: data.entityId,
        // The core pack only reports presses of this machine's buttons.
        elementId: data.elementId as UiElementIds<TElements, "button">,
      });
      return null;
    });
  }

  let networkStatEvent: string | undefined;
  if (definition.events?.onNetworkAllocationCompleted) {
    networkStatEvent = makeIpcListenerName(
      definition.description.id,
      IpcListenerType.MachineNetworkStatEvent,
    );

    const callback = definition.events.onNetworkAllocationCompleted.bind(null);

    registerOrOverrideIpcListener(networkStatEvent, async (payload) => {
      const data = payload as IpcNetworkStatsEventArg;

      await callback({
        blockLocation: deserializeDimensionLocation(data.blockLocation),
        // @ts-expect-error internal use of @internal private method
        network: MachineNetwork.fromDataPayload(data.network),
        allocationData: data.allocationData,
      });

      return null;
    });
  }

  let onStorageSetEvent: string | undefined;
  if (definition.events?.onStorageSet) {
    onStorageSetEvent = makeIpcListenerName(
      definition.description.id,
      IpcListenerType.MachineOnStorageSetEvent,
    );

    const callback = definition.events.onStorageSet.bind(null);

    registerOrOverrideIpcListener(onStorageSetEvent, async (payload) => {
      const data = payload as IpcMachineOnStorageSetEventArg;
      await callback({
        blockLocation: deserializeDimensionLocation(data.blockLocation),
        type: data.type,
        value: data.value,
      });
      return null;
    });
  }

  const payload: RegisteredMachineData = {
    // definition
    id: definition.description.id,
    uiContainer: definition.description.uiContainer,
    // The payload keeps the old name: it is a wire format.
    entityId: definition.description.entityTypeId,
    defaultEntityNameTag: definition.description.defaultEntityNameTag,
    persistentEntity: definition.description.persistentEntity,
    maxStorage: definition.description.maxStorage,
    uiElements: definition.description.ui?.elements,
    updateInterval: definition.description.updateInterval,
    // events
    updateUiEvent,
    receiveHandlerEvent,
    onButtonPressedEvent,
    networkStatEvent,
    onStorageSetEvent,
  };
  ownRegisteredMachines.set(
    payload.id,
    // @ts-expect-error internal use of private constructor
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    new RegisteredMachine(payload),
  );

  ipcSend(BecIpcListener.RegisterMachine, payload);
}
