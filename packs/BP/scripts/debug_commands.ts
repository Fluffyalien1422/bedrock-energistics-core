/**
 * Registers the add-on's custom slash commands (game-director permission):
 * `becdebugmode` enables debug mode (see debug_mode.ts), `becprintnetworks`
 * dumps info about all live networks, and `becprintregistry` dumps what
 * dependent add-ons have registered (see registry_debug_info.ts). All are
 * registered under the configured `customCommandNamespace`.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandResult,
  CustomCommandStatus,
  system,
} from "@minecraft/server";
import { CONFIG } from "./config_manager";
import { enableDebugMode, isDebugModeEnabled } from "./debug_mode";
import { logInfo } from "./log";
import { MachineNetwork } from "./network";
import {
  DEBUG_REGISTRY_ENTRY_NAMES,
  DebugRegistry,
  describeRegistry,
} from "./registry_debug_info";
import { toPrettyString } from "./utils/string";

system.beforeEvents.startup.subscribe((e) => {
  const ns = CONFIG.customCommandNamespace;

  e.customCommandRegistry.registerCommand(
    {
      name: `${ns}:becdebugmode`,
      description:
        "Enables debug mode for Bedrock Energistics Core. This applies to the entire world and can only be disabled with a reload.",
      permissionLevel: CommandPermissionLevel.GameDirectors,
    },
    () => {
      if (isDebugModeEnabled()) {
        return {
          status: CustomCommandStatus.Failure,
          message: "Debug mode is already enabled.",
        };
      }

      enableDebugMode();
      return {
        status: CustomCommandStatus.Success,
      };
    },
  );

  e.customCommandRegistry.registerCommand(
    {
      name: `${ns}:becprintnetworks`,
      description:
        "Returns debug information about all active machine network instances. The output is also logged to the console.",
      permissionLevel: CommandPermissionLevel.GameDirectors,
    },
    () => {
      const networks = [...MachineNetwork.getAll()].map(([, network]) => ({
        id: network.id,
        dimension: network.dimension.id,
        ioType: { id: network.ioType.id, category: network.ioType.category },
      }));
      const debugStr = JSON.stringify(networks);
      const prettyStr = toPrettyString(networks);
      logInfo(`/becprintnetworks result: ${debugStr}`);
      return {
        status: CustomCommandStatus.Success,
        message: prettyStr,
      };
    },
  );

  // Prefixed like the commands, since the namespace may be shared with other
  // content (see '__config.js').
  const registryEnum = `${ns}:becregistry`;
  e.customCommandRegistry.registerEnum(
    registryEnum,
    Object.values(DebugRegistry),
  );

  e.customCommandRegistry.registerCommand(
    {
      name: `${ns}:becprintregistry`,
      description:
        "Returns what is registered with Bedrock Energistics Core, including the IDs of IPC events. Without arguments, lists the registered IDs. Give a registry, and optionally an ID, for full details. The output is also logged to the console.",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      optionalParameters: [
        { type: CustomCommandParamType.Enum, name: registryEnum },
        { type: CustomCommandParamType.String, name: "id" },
      ],
    },
    (_origin, registry?: DebugRegistry, id?: string) =>
      printRegistry(registry, id),
  );
});

/**
 * Runs `becprintregistry`. With no registry, the message lists each registry's
 * IDs; otherwise it shows the registry's entries, or the one with the ID `id`,
 * in full. The log line always has full details.
 */
function printRegistry(
  registry: DebugRegistry | undefined,
  id: string | undefined,
): CustomCommandResult {
  if (registry === undefined) {
    const all = Object.fromEntries(
      Object.values(DebugRegistry).map((name) => [
        name,
        describeRegistry(name),
      ]),
    );
    logInfo(`/becprintregistry result: ${JSON.stringify(all)}`);

    const lines = Object.entries(all).map(([name, entries]) => {
      const ids = entries.map((entry) => `§p${entry.id}§r`).join(", ");
      return `§s${name}§r (${entries.length.toString()})${ids ? `: ${ids}` : ""}`;
    });
    return {
      status: CustomCommandStatus.Success,
      message: lines.join("\n"),
    };
  }

  const entries = describeRegistry(registry);
  const entryName = DEBUG_REGISTRY_ENTRY_NAMES[registry];

  if (id === undefined) {
    logInfo(`/becprintregistry result: ${JSON.stringify(entries)}`);
    return {
      status: CustomCommandStatus.Success,
      message: entries.length
        ? entries.map((entry) => toPrettyString(entry)).join("\n")
        : `No ${entryName}s are registered.`,
    };
  }

  const entry = entries.find((candidate) => candidate.id === id);
  if (!entry) {
    return {
      status: CustomCommandStatus.Failure,
      message: `No ${entryName} with the ID '${id}' is registered.`,
    };
  }

  logInfo(`/becprintregistry result: ${JSON.stringify(entry)}`);
  return {
    status: CustomCommandStatus.Success,
    message: toPrettyString(entry),
  };
}
