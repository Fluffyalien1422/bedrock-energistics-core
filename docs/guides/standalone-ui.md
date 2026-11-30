---
title: Standalone UIs
---

# Standalone UIs

A standalone UI is a chest UI that isn't part of a machine, such as a menu opened from an item. It works the same way as a [machine UI](machine-ui.md): it is the container of an entity, Bedrock Energistics Core fills that container's slots from the elements you declare, and an `updateUi` handler and an `onButtonPressed` event keep it up to date. The differences:

- There is no block. Your add-on spawns the entity and decides how the player opens it.
- Only `button` and `progressIndicator` elements are supported. Storage bars and item slots read a machine block's data.
- The `updateUi` handler and `onButtonPressed` event get a player's ID, so the UI can show something different to each player.

A machine with a UI doesn't need any of this. Give the machine definition `description.ui` instead.

## The Entity

A standalone UI entity needs:

- a `minecraft:inventory` component large enough for every element
- a collision box, so the player can interact with it

It can't also be a machine's entity.

Give the inventory exactly as many slots as the elements use. An empty slot is one a player can put their own items into, and those items are lost when the entity is removed. The first time the UI is opened, the content log warns about an inventory that is too small or has unused slots. As with a machine, no two elements can use the same slot.

Each entity type can belong to only one standalone UI.

Several players can have one entity's UI open at once, and they all see the same container. `updateUi` is given the player who opened it most recently, and `onButtonPressed` the player who pressed the button. So if the UI's content depends on the player, give each player their own entity. Taming the entity to that player and setting `restrict_to_owner` on its inventory stops anyone else from opening it.

```json
{
  "format_version": "1.26.60",
  "minecraft:entity": {
    "description": {
      "identifier": "example:journal_ui",
      "is_summonable": true,
      "is_spawnable": false
    },
    "components": {
      "minecraft:inventory": {
        "container_type": "container",
        "inventory_size": 3,
        // Only the player the entity is tamed to can open it.
        "restrict_to_owner": true
      },
      "minecraft:tameable": {
        "probability": 0
      },
      "minecraft:is_tamed": {},
      "minecraft:collision_box": {
        "width": 1,
        "height": 1
      },
      "minecraft:physics": {
        "has_gravity": false,
        "has_collision": false
      },
      "minecraft:damage_sensor": {
        "triggers": {
          "deals_damage": "no"
        }
      }
    }
  }
}
```

Tame the entity to the player from a script when you spawn it, with `entity.getComponent("tameable").tame(player)`.

## Opening and Closing

A script can't open a container for a player, so the player has to interact with the entity. Where the entity goes is up to your add-on. For example:

- Spawn it in a fixed spot that the player clicks, as a machine does.
- To open the UI from an item, keep the entity just in front of the player's face, teleporting it every tick while they hold the item. Using the item then interacts with the entity instead.

To close the UI from a script, remove the entity. To react to the UI opening or closing, for example to remove a player's entity once they close it, use Minecraft's `world.afterEvents.entityContainerOpened` and `entityContainerClosed` events.

## Registering

Register a standalone UI in the `worldLoad` after event, after calling `init`, the same as a machine:

```js
bec.registerStandaloneUi({
  description: {
    id: "example:journal",
    entityTypeId: "example:journal_ui",
    // Redraw once a second. A button press always redraws straight away.
    updateInterval: 20,
    ui: {
      elements: {
        nextPage: { type: "button", index: 0 },
        pageText: { type: "button", index: 1 },
        reward: { type: "button", index: 2 },
      },
    },
  },
  handlers: {
    updateUi({ playerId }) {
      const page = getPage(playerId);
      return {
        buttons: {
          nextPage: { itemId: "example:arrow_icon", name: "§rNext Page" },
          // Never drawn as a slot, only read by a 'slot_text' label.
          pageText: { name: `§r${page.text}` },
          // A real item, shown as a copy that can't be kept.
          reward: { itemId: "minecraft:diamond", amount: 3 },
        },
      };
    },
  },
  events: {
    onButtonPressed({ playerId, elementId }) {
      if (elementId === "nextPage") turnPage(playerId);
    },
  },
});
```

See {@link StandaloneUiDefinition} for every option.

## Updating Elements

While the UI is open, it is redrawn every `updateInterval` ticks (4 by default), and straight after a button is pressed, the same as a machine UI. Since `updateUi` can then run before `onButtonPressed` finishes, make any change the UI should show before the event's first `await`. Each redraw calls `updateUi`, which returns the state of the UI's progress indicators and buttons, keyed by element ID. See {@link StandaloneUiUpdateUiHandlerRes}.

A UI whose content only changes when a button is pressed can use a long interval. That keeps the `updateUi` result, which can be large for a UI full of text, from being sent over IPC more often than it needs to be.

## Text and Icons

There are no dedicated text or icon elements. Buttons and progress indicators do both jobs:

- **Text:** a button's `name` and `lore` show in its hover text. The `slot_text` JSON UI element shows that hover text as a label, without drawing the slot, so a button can carry a line or a paragraph. Lore lines can be `RawMessage`s, so they can be translated.
- **Icons:** draw a button with `container_slot_nobg_noclick` to show an item the player can't click, or use a progress indicator with your own frames.
- **Real items:** a button can show any item, such as a quest reward with its count. An item without the `fluffyalien_energisticscore:ui_item` tag is shown as a copy with a blank, marked last lore line, and Bedrock Energistics Core removes such copies if they ever leave the container.
- **Nothing:** `fluffyalien_energisticscore:ui_empty_slot`, the default button item, draws nothing and has a blank name, so a button showing it, and any `slot_text` label reading it, is blank.

See {@link UiButtonElementUpdateOptions} for the limits on names and lore.

## JSON UI

A standalone UI's screen is built and hooked up like a machine's. See [Machine UI](machine-ui.md) and [Getting Started](getting-started.md). Your `small_chest_screen` modification matches the container title, which is the entity's name tag, so set the name tag when you spawn the entity.

Use these elements from the `fluffyalien_energisticscore:common_v2` namespace:

- `container_slot_button` for buttons the player presses
- `container_slot_nobg_noclick` for icons
- `slot_text` for text carried by a button

`screen_template` lays out the player's inventory under your content. A screen that doesn't need the inventory, such as a book, can lay out its own root panel instead. See the [JSON UI Reference](../json-ui-ref.md) for each element's props.
