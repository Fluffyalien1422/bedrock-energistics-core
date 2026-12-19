---
title: Machine UI
---

# Machine UI

A machine UI has two halves:

- The **frontend** is JSON UI: a screen that lays out the title, the slots, and any decoration.
- The **backend** is Bedrock Energistics Core: it fills those slots from the elements you declare in `description.ui.elements` in your machine definition.

Under the hood, a machine UI is the container of the machine's entity, so every element occupies one or more inventory slots and the JSON UI decides where each of those slots is drawn.

> [!note]
> A machine can use its block's own container instead of an entity's. Everything in this guide applies to it too, except where noted. See [Block Entity UIs](block-entity-ui.md).

## Slots

A storage bar takes up four slots by default. Every other element takes up one. A few rules follow from that:

- No two elements can use the same slot. {@link registerMachine} throws if they do.
- The machine entity's `minecraft:inventory` must be large enough for every element. An element that doesn't fit isn't drawn, and the first time the UI is opened a warning is logged to the content log.
- Unless the machine has a [persistent entity](persistent-entities.md), give the inventory exactly as many slots as the elements use. A slot no element uses holds whatever a player puts in it, and the content log warns about it.
- For a [block entity UI](block-entity-ui.md), the block container's `slot_count` must be large enough instead. Slots no element uses are your add-on's own storage, so they aren't warned about.
- The indices in your machine definition must match the indices in your JSON UI. A `storageBar` with `startIndex: 4` needs a JSON UI storage bar with `"$start_index": 4`.

## JSON UI

Bedrock Energistics Core ships the JSON UI elements needed to build a machine screen in the `fluffyalien_energisticscore:common_v2` namespace. They are available to any add-on that depends on Bedrock Energistics Core, so you do not need to copy them into your own pack. The [JSON UI Reference](../json-ui-ref.md) documents each of them and their props.

> [!warning]
> The old `fluffyalien_energisticscore:common` namespace is deprecated and will be removed in a future update. Use `common_v2` for new UIs.

This guide won't go over JSON UI itself, you can learn about that [here](https://wiki.bedrock.dev/json-ui/json-ui-intro.html).

A screen extends `screen_template` and points it at a panel holding the machine's own content, which is usually an extension of `content_template`. Inside that panel go the title and one control per slot, each placed with an `offset`. Here is an example screen for a machine with an energy bar, an input slot, and a progress arrow:

```json
{
  // This is an untested example screen. Elements may not actually be positioned well.

  "namespace": "example:pulverizer",

  "screen@fluffyalien_energisticscore:common_v2.screen_template": {
    "$content_ref": "example:pulverizer.content"
  },

  "content@fluffyalien_energisticscore:common_v2.content_template": {
    "controls": [
      {
        "title@fluffyalien_energisticscore:common_v2.container_title": {
          "text": "tile.example:pulverizer.name"
        }
      },
      {
        // Slots 0-3.
        "energy_bar@fluffyalien_energisticscore:common_v2.machine_storage_bar": {
          "offset": [8, 12]
        }
      },
      {
        // Slot 4. The player can take from and place into this one.
        "input_slot@fluffyalien_energisticscore:common_v2.container_slot_item": {
          "offset": [44, 24],
          "$index": 4
        }
      },
      {
        // Slot 5. Display only, so the 'noclick' variant.
        "progress_arrow@fluffyalien_energisticscore:common_v2.container_slot_nobg_noclick": {
          "offset": [70, 24],
          "$index": 5
        }
      }
    ]
  }
}
```

Machine screens are hooked up through vanilla's `small_chest_screen`. See [Getting Started](getting-started.md) for that part. A block entity UI is hooked up through `data_driven_container_screen` instead: see [Block Entity UIs](block-entity-ui.md#the-json-ui).

## Declaring Elements

The elements above are declared like this in the machine definition:

```js
bec.registerMachine({
  description: {
    id: "example:pulverizer",
    ui: {
      elements: {
        // Element IDs can be anything. They are how `updateUi` and machine
        // slot item functions refer to an element.
        energyBar: {
          type: "storageBar",
          startIndex: 0,
          defaults: {
            type: "energy",
          },
        },
        inputSlot: {
          type: "itemSlot",
          index: 4,
          allowedItems: ["minecraft:cobblestone"],
        },
        progress: {
          type: "progressIndicator",
          indicator: "arrow",
          index: 5,
        },
      },
    },
  },
});
```

See {@link UiElementDefinition} for every element type and the options each one takes. Leave `description.ui` undefined and Bedrock Energistics Core skips UI handling for the machine entirely.

In TypeScript, `registerMachine` infers the element IDs from a definition written in the call, so an `onButtonPressed` comparison with a misspelled button ID, or an `updateUi` result that updates an element under the wrong key, is a compile error. A definition declared separately as a `MachineDefinition` has `string` IDs instead. A misspelled ID next to a correct one in the same `updateUi` result isn't caught at compile time, but the content log warns about it once the UI is drawn. See {@link UiElementIds}.

## Updating Elements

While a player has a machine's UI open, its elements are redrawn every `description.updateInterval` ticks (4 by default), and after a button is pressed. To make an element reflect the machine's state, give your machine definition an `updateUi` handler. It is called on each redraw and returns the state of the machine's storage bars, progress indicators, buttons, and text, keyed by element ID.

```js
handlers: {
  // May be async.
  updateUi() {
    return {
      storageBars: {
        energyBar: { type: "energy" },
      },
      progressIndicators: {
        progress: 8,
      },
    };
  },
},
```

Anything the handler leaves `undefined` falls back to the element's `defaults`. An element with neither is drawn in its inactive form: a storage bar shows as "Disabled" and a progress indicator shows its first frame. See {@link MachineUpdateUiHandlerRes} for what may be returned.

Item slots are not part of this. They hold whatever was last stored in them and are updated with the machine slot item functions, such as {@link setMachineSlotItem}, whether or not a UI is open.

## Storage Bars

A storage bar shows how much of one storage type the machine holds, and its hover text reads `<amount>/<max> <storage type name>` unless a `label` overrides it. Which type it shows, what counts as full, and the texture it uses can all be set per redraw, or defaulted in the element definition. See {@link UiStorageBarElementUpdateOptions}, and [Storage Types](storage-types.md) for what a bar texture is made of.

A bar's `size` is how many slots it occupies, defaulting to 4. `machine_storage_bar` draws exactly four slots, so a bar of another size needs its segments laid out with `container_slot_nobg_noclick`.

## Progress Indicators

A progress indicator is one slot showing a frame of an animation, either one of the presets (the arrow and flame from the Minecraft furnace) or your own frames.

The value returned from `updateUi` is a frame number, not a percentage. It must be an integer from 0 to the indicator's maximum, inclusive. A frame outside that range, or one that isn't an integer, logs a warning and draws the error item.

Maximum values:

- Arrow: 16
- Flame: 13
- Custom: one less than the number of frames

### Labels

A progress indicator can also have hover text. Return an object instead of a number, with the frame as `value` and the hover text as `label`. A number is shorthand for `{ value: number }`, and either field can be defaulted in the element definition. See {@link UiProgressIndicatorElementUpdateOptions}.

```js
progressIndicators: {
  progress: { value: 8, label: "§eHalf done" },
},
```

The label is set as the frame item's name tag, so it only shows on slots drawn with a control that displays hover text, such as `container_slot_nobg_noclick`. The `container_slot_nobg_nohover` control never shows it. Labels longer than 252 bytes are truncated; a `§`, like other non-ASCII characters, takes two or more.

## Item Slots

Item slots let a machine store items without a persistent entity.

A slot's contents are saved as a {@link MachineItemStack}, which keeps an item's type, amount, name tag, damage, lore, and enchantments, and nothing else. An item carrying more than that does not survive being stored: a shulker box with items in it comes back out as an empty shulker box.

Because of this, setting `allowedItems` to the items your machine actually needs is highly recommended. As well as keeping out items the machine has no use for, it stops a player from placing one that cannot be stored intact.

If a slot has to accept any item at all, use a persistent entity and access its container directly rather than using an item slot element. See the [Persistent Entities](persistent-entities.md) guide. A [block entity UI](block-entity-ui.md#your-own-slots) can use a slot of its block's container that no element uses instead.

## Buttons

A button is one slot holding an item the player can "press". A container has no click event, so a press is inferred from the player changing the slot, usually by picking the item up. Buttons are checked every tick. On a press the item is put straight back and the machine's `onButtonPressed` event is called with the element ID and the ID of the player who pressed it. Once the event's callback has finished, the UI is redrawn, so the redraw shows whatever the callback changed. A callback that takes longer than 20 ticks gets its redraw then instead, and anything it changes afterwards shows at the next interval redraw.

```js
events: {
  onButtonPressed(e) {
    if (e.elementId === "myButton") {
      // ...
    }
  },
},
```

Since a button has to be picked up to be pressed, draw it with `container_slot_button`. Every way of clicking that slot takes the whole item, so a right-click, a shift-click with a full inventory and a controller press all count. `container_slot_nobg` works for a mouse's left-click too, but its other inputs can take half a stack or do nothing.

### Button Contents

Besides `itemId` and `name`, a button's update options can set:

- `lore`: lines shown under the name in the hover text. Lines can be `RawMessage`s, so they can be translated.
- `amount`: the item's stack size. Like a vanilla slot, a slot shows it as a count when it's more than one.

A button can also show an item without the `fluffyalien_energisticscore:ui_item` tag, such as `minecraft:diamond`. It is shown as a copy the player can't keep: the copy gets a blank, marked last lore line, and Bedrock Energistics Core removes it if it ever leaves the container.

Drawn with `container_slot_nobg_noclick`, a button becomes an icon the player can't click. See {@link UiButtonElementUpdateOptions}.

## Text

A text element shows text in the UI, such as a description or a page of a book. Its text is carried by the hover text of the item in its slot, and the `container_slot_text` JSON UI element shows it as a label, without drawing the slot.

```js
// In the element definitions:
status: { type: "text", index: 6 },

// In `updateUi`'s result:
texts: {
  status: "§aRunning§r\nProcessing cobblestone into gravel.",
},
```

A text element holds about 100,000 characters. The first line is shown as the item's name, which holds about 250 characters of plain text, where each `§` counts as two. The rest is shown as its lore, in lines of up to 1,000 characters. A first line or paragraph too long for that is split at a space where possible, which shows as a line break, and formatting codes carry over it. Text that doesn't fit is cut off, with a warning in the content log. See {@link UiTextElementUpdateOptions}.

```json
{
  "status@fluffyalien_energisticscore:common_v2.container_slot_text": {
    "$index": 6,
    "size": [120, "100%c"],
    "offset": [8, 48]
  }
}
```

Give the label a width that doesn't depend on its children, since the text wraps to the width it is given. See the [JSON UI Reference](../json-ui-ref.md).
