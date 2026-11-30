import { BecIpcListener } from "./bec_ipc_listener.js";
import { getIpcRouter } from "./init.js";
import { ipcInvoke, ipcSend } from "./ipc_wrapper.js";
import { raisePublic } from "./log.js";
import { PublicErrorType } from "./error.js";
import { deepFreezeCopy } from "./misc_internal.js";
import { isRegistrationOpen } from "./registration_open.js";
import {
  StorageTypeTextureDescription,
  StorageTypeTexturePreset,
  StorageTypeDefinition,
} from "./storage_type_registry_types.js";

/**
 * value should be `undefined` if the storage type does not exist
 */
const storageTypeCache = new Map<string, RegisteredStorageType | undefined>();
let storageTypeIdCache: string[] | undefined;

const ownRegisteredStorageTypes = new Map<string, RegisteredStorageType>();

/**
 * The parts of a storage type that decide what accepts it.
 * @beta
 * @see {@link RegisteredStorageType}, {@link IoCapabilities.acceptsTypeData}.
 */
export interface StorageTypeData {
  /**
   * The ID of the storage type.
   * @beta
   */
  id: string;
  /**
   * The category of the storage type.
   * @beta
   */
  category: string;
}

/**
 * A registered storage type definition.
 * @beta
 * @see {@link StorageTypeDefinition}, {@link registerStorageType}
 */
export class RegisteredStorageType implements StorageTypeData {
  /**
   * @internal
   */
  protected readonly definition: StorageTypeDefinition;

  private constructor(definition: StorageTypeDefinition) {
    // `texture` can be an object, and the getter below hands it straight to the
    // caller. Copying keeps a locally registered type from changing when the
    // add-on later mutates the object it passed, and freezing keeps whoever
    // receives it from changing it.
    this.definition = deepFreezeCopy(definition);
  }

  /**
   * @returns The ID of this storage type.
   * @beta
   */
  get id(): string {
    return this.definition.id;
  }

  /**
   * @returns The category of this storage type.
   * @beta
   */
  get category(): string {
    return this.definition.category;
  }

  /**
   * @returns The texture preset or description of this storage type.
   * @beta
   */
  get texture(): StorageTypeTextureDescription | StorageTypeTexturePreset {
    return this.definition.texture;
  }

  /**
   * @returns The name of this storage type.
   * @beta
   */
  get name(): string {
    return this.definition.name;
  }

  /**
   * Get a storage type registered by this pack by its ID.
   * @beta
   * @remarks
   * This will only include storage types that have been registered by this pack. If a storage type registered by this pack has been overriden by another pack, this will return the original version registered by this pack. Use {@link RegisteredStorageType.get} to get storage types registered by any pack.
   * @param id The ID of the storage type to get.
   * @returns The registered storage type, or `undefined` if it does not exist.
   */
  static getOwn(id: string): RegisteredStorageType | undefined {
    return ownRegisteredStorageTypes.get(id);
  }

  /**
   * Get all storage type IDs registered by this pack.
   * @beta
   * @remarks
   * This will only include storage types that have been registered by this pack. Use {@link RegisteredStorageType.getAllIds} to get storage types registered by any pack.
   * @returns An array containing all local registered storage type IDs.
   */
  static getOwnIds(): string[] {
    return [...ownRegisteredStorageTypes.keys()];
  }

  /**
   * Get a registered storage type by its ID.
   * @beta
   * @param id The ID of the storage type to get.
   * @returns The registered storage type, or `undefined` if it does not exist.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async get(id: string): Promise<RegisteredStorageType | undefined> {
    if (storageTypeCache.has(id)) {
      return storageTypeCache.get(id);
    }

    const isRegistrationOngoing = isRegistrationOpen();
    // if registration is still ongoing, check own registered storage types first.
    // we don't want to do this if registration has ended, since the storage type
    // may have been overriden by another pack.
    if (isRegistrationOngoing && ownRegisteredStorageTypes.has(id)) {
      return ownRegisteredStorageTypes.get(id);
    }

    const def = await ipcInvoke<StorageTypeDefinition | null>(
      BecIpcListener.GetRegisteredStorageType,
      id,
    );

    const result = def ? new RegisteredStorageType(def) : undefined;

    if (!isRegistrationOngoing) {
      storageTypeCache.set(id, result);
    }

    return result;
  }

  /**
   * Get a registered storage type by its ID or throw an error if it doesn't
   * exist.
   * @beta
   * @param id The ID of the storage type to get.
   * @returns The registered storage type.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.NotRegistered} if the storage type does not exist in the registry.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async forceGet(id: string): Promise<RegisteredStorageType> {
    const registered = await RegisteredStorageType.get(id);
    if (!registered) {
      raisePublic(
        PublicErrorType.NotRegistered,
        `Expected '${id}' to be registered as a storage type, but it could not be found in the storage type registry.`,
      );
    }
    return registered;
  }

  /**
   * Get all registered storage type IDs.
   * @beta
   * @returns An array containing all registered storage type IDs.
   * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if this package has not been initialized (see {@link init}).
   */
  static async getAllIds(): Promise<string[]> {
    if (storageTypeIdCache) {
      return [...storageTypeIdCache];
    }

    // Captured before the await, as in `get`. The response can arrive after the
    // registration window has closed, and caching a list that the core pack
    // built while other packs were still registering would make an incomplete
    // result permanent.
    const isRegistrationOngoing = isRegistrationOpen();

    const ids = await ipcInvoke<string[]>(
      BecIpcListener.GetAllRegisteredStorageTypes,
      null,
    );

    if (!isRegistrationOngoing) {
      storageTypeIdCache = [...ids];
      return ids;
    }

    // While registration is ongoing, this pack's own registrations may not have
    // reached the core pack yet, so merge them in. Without this, `getAllIds`
    // would omit a storage type that `get` (which falls back to the same list)
    // reports as existing.
    const allIds = new Set(ids);
    for (const id of ownRegisteredStorageTypes.keys()) {
      allIds.add(id);
    }

    return [...allIds];
  }
}

/**
 * Registers a storage type. This function should be called in the `worldLoad` after event.
 * @beta
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidState} if registration has been closed, or if this package has not been initialized (see {@link init}).
 * @throws Throws a {@link PublicError} of type {@link PublicErrorType.InvalidArgument} if the definition ID or category is invalid, or if the texture's `segments` is not a positive integer.
 */
export function registerStorageType(definition: StorageTypeDefinition): void {
  if (!isRegistrationOpen()) {
    raisePublic(
      PublicErrorType.InvalidState,
      `Attempted to register storage type '${definition.id}' after registration was closed.`,
    );
  }

  if (definition.id.startsWith("_") || definition.category.startsWith("_")) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register storage type '${definition.id}' (category: '${definition.category}'). Storage type IDs and categories cannot start with '_'.`,
    );
  }

  if (definition.id.includes(".") || definition.category.includes(".")) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register storage type '${definition.id}' (category: '${definition.category}'). Storage type IDs and categories cannot include '.'.`,
    );
  }

  // A bar divides its capacity by its segment count to work out how much of it
  // to fill, so anything but a positive integer would render nonsense.
  const segments =
    typeof definition.texture === "object"
      ? definition.texture.segments
      : undefined;
  if (segments !== undefined && (!Number.isInteger(segments) || segments < 1)) {
    raisePublic(
      PublicErrorType.InvalidArgument,
      `Failed to register storage type '${definition.id}'. Expected the texture's 'segments' to be a positive integer but got ${segments.toString()}.`,
    );
  }

  // Fail before the storage type is recorded locally, rather than after, if
  // the library hasn't been initialized.
  getIpcRouter();

  // reconstruct the definition in case the passed `definition` contains unnecessary keys
  const payload: StorageTypeDefinition = {
    id: definition.id,
    category: definition.category,
    texture: definition.texture,
    name: definition.name,
  };
  ownRegisteredStorageTypes.set(
    payload.id,
    // @ts-expect-error internal use of private constructor
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    new RegisteredStorageType(payload),
  );

  ipcSend(BecIpcListener.RegisterStorageType, payload);
}
