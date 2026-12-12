---
title: Block Entity UIs
---

# Block Entity UIs

> [!warning]
> Block entity UIs are new. They use block containers, which became stable in Minecraft 26.70. They are opt-in: a machine uses an entity UI unless it asks for a block entity UI.

By default, a machine's UI is the container of an entity that Bedrock Energistics Core spawns at the block, as set up in [Getting Started](getting-started.md). A machine can use its block's own container instead, from a `minecraft:block_entity` component. This is a block entity UI.

A block entity UI needs no entity:

- There is no entity JSON to write, and nothing to spawn, despawn, or keep at the block. Players mine and use the block itself.
- Container slots that no UI element uses keep their items, saved with the block, so a block entity UI can do what a [persistent entity](persistent-entities.md) is usually used for. See [Your Own Slots](#your-own-slots).

The [Machine UI](machine-ui.md) guide applies to both kinds of UI. This guide covers what is different.

## Requirements

- Minecraft 26.70 or later.
- A block `format_version` of 1.26.20 or later.

## The Block

Add a `minecraft:block_entity` component with a container to the machine block:

```json
{
  "format_version": "1.26.40",
  "minecraft:block": {
    "description": {
      "identifier": "example:passive_generator"
    },
    "components": {
      "minecraft:block_entity": {
        "container": {
          // At least as many slots as the UI elements use.
          "slot_count": 4,
          // The JSON UI picks the machine's screen by this. A translation key
          // or plain text; the block ID is a good choice.
          "title": "example:passive_generator"
        }
      }

      // The machine's other components.
    }
  }
}
```

The title is the container title the JSON UI sees. Renaming the machine's item in an anvil doesn't change it.

## The JSON UI

The screen itself is the same as an entity UI's: see [Machine UI](machine-ui.md#json-ui). Only the hook-up differs.

An entity UI opens vanilla's `small_chest_screen`, but a block container opens vanilla's `data_driven_container_screen`. Hook machine screens up through it in `RP/ui/data_driven_container_screen.json`:

```json
{
  "screen": {
    "$new_container_title|default": "$container_title",
    "modifications": [
      {
        "array_name": "variables",
        "operation": "insert_back",
        "value": [
          {
            // The title from the block's container.
            "requires": "($new_container_title = 'example:passive_generator')",
            "$screen_content": "example:passive_generator.screen",
            "$screen_bg_content": "common.screen_background"
          }
        ]
      }
    ]
  }
}
```

> [!warning]
> Mojang has said that creators are expected not to modify `data_driven_container_screen`, and doesn't guarantee that changes to it will keep working. A future Minecraft update may need this file to change.

## Registering the Machine

Set `description.ui.container` to `"block"`:

```js
bec.registerMachine({
  description: {
    id: "example:passive_generator",
    ui: {
      container: "block",
      elements: {
        energyBar: {
          type: "storageBar",
          startIndex: 0,
          defaults: {
            type: "energy",
          },
        },
      },
    },
  },
});
```

A block entity UI can't be used with `entityTypeId`, `defaultEntityNameTag` or `persistentEntity`, since the machine has no entity. {@link registerMachine} throws if they are combined.

If the registration and the block disagree, a warning is logged to the content log: a machine registered with `ui.container: "block"` whose block has no container can't open its UI, and a machine block with a container that isn't registered with it opens as a plain container.

## Differences from Entity UIs

### No Machine Entity

- The `entityId` given to `updateUi` and `onButtonPressed` is `undefined`.
- {@link getMachineEntity} returns `undefined`, and {@link spawnMachineEntity} throws.
- {@link MACHINE_ENTITY_NO_UPDATE_UI_TAG} doesn't apply, since there is no entity to tag.

### Your Own Slots

When the last player closes the UI, Bedrock Energistics Core empties the slots its elements use, and it draws them again the next time the UI opens. Every other slot of the container belongs to your add-on: it keeps whatever is in it, and the game drops its contents when the block is broken. Reach it through the block:

```js
const container = block.getComponent("inventory").container;
```

Use these slots for items that an [item slot element](machine-ui.md#item-slots) can't store. Unlike an entity UI, a block entity UI doesn't warn about slots that no element uses.

Players can put items in these slots too, for example by shift-clicking items into the container, even in a slot your JSON UI doesn't draw. Don't assume a slot only holds what your add-on put there.

{@link destroyMachine} doesn't drop these slots' contents, since Bedrock Energistics Core can't tell which of them your add-on wants dropped. If they should drop, drop them yourself before calling it.

Item slot elements work the same as in an entity UI: their contents are stored with the block, and dropped by Bedrock Energistics Core when it is broken.

### Using Items on the Machine

Using the block opens its container, and the block's `onPlayerInteract` custom component event doesn't fire when it does. To make using an item on the machine do something else, such as filling a bucket, handle `world.beforeEvents.playerInteractWithBlock` and cancel it, which keeps the UI closed:

```js
import { EquipmentSlot, system, world } from "@minecraft/server";

// Players whose use of an upgrade is waiting for the next tick.
const pendingUpgrades = new Set();

world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  if (e.block.typeId !== "example:passive_generator") return;

  // The event fires once for each hand, with that hand's item, and both have
  // to be cancelled, so check the main hand rather than `e.itemStack`.
  const mainHand = e.player
    .getComponent("equippable")
    ?.getEquipment(EquipmentSlot.Mainhand);
  if (mainHand?.typeId !== "example:upgrade") return;

  e.cancel = true;
  // Holding the button repeats the event, and the other hand's copy is the
  // same use.
  const { player, block } = e;
  if (!e.isFirstEvent || pendingUpgrades.has(player.id)) return;
  pendingUpgrades.add(player.id);

  // A before event can't change the world, so act on the next tick.
  system.run(() => {
    pendingUpgrades.delete(player.id);
    applyUpgrade(player, block);
  });
});
```

### Closing the UI

No script API closes a block container's UI. An entity UI can be closed by removing its entity, so if your machine needs to close its UI, for example to show a form over it, keep it on an entity UI.

### Hoppers

Vanilla hoppers don't move items into or out of a custom block's container.
