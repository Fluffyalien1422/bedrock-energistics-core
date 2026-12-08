---
title: Debugging
---

# Debugging

Bedrock Energistics Core adds three commands for inspecting machines, networks, and registrations in a running world. All of them require game director permissions.

Like all custom commands, they are registered under a namespace, which is `fluffyalien_energisticscore` unless you changed `customCommandNamespace` in the add-on's config (`scripts/__config.js` in the behavior pack).

## Debug Mode

Debug mode shows live information about the block you're looking at, and lets you set a machine's variables.

Enable it with `/becdebugmode`. It applies to the whole world and stays on until the world is reloaded, either by restarting the server or by running `/reload`.

While debug mode is on, hold a stick and look at a machine, conduit, or network link to see its:

- Network connection type and block ID
- Networks, with the storage type of each
- Non-zero storage amounts
- Block dynamic properties

Sneak while looking at a machine and holding a stick to open the Set Variable form. Enter `storage.<storage type>` to set an amount of a storage type (for example `storage.energy`) or `property.<name>` to set a block dynamic property. The value is parsed as JSON and must be a number, string, or boolean, and a storage type's value must be a number.

## Print Networks

Use `/becprintnetworks` to print every active network in the world along with its ID, dimension, and storage type. The result is shown as the command's output and logged to the content log.

## Print Registry

Use `/becprintregistry` to see everything add-ons have registered: machines, item machines, storage types, and standalone UIs.

- `/becprintregistry` lists the IDs registered in each registry.
- `/becprintregistry <registry>` prints every entry in one registry in full. The registry is `machine`, `item_machine`, `storage_type`, or `standalone_ui`.
- `/becprintregistry <registry> <id>` prints one entry, for example `/becprintregistry machine example:furnace`.

An entry's top-level options show the values in effect, so one the add-on left out appears with its default value. UI elements, textures, and default I/O are shown exactly as registered, without their defaults filled in. An entry also shows technical details:

- The IPC event behind each callback, under `ipcEvents`. If an add-on overrode a definition, these name the events of the add-on whose definition is in use.
- The UI element definitions of machines and standalone UIs.
- The scoreboard objective that holds each storage type's amounts.

The result is shown as the command's output and logged to the content log. With no arguments, the log has every registry in full, not only the IDs.
