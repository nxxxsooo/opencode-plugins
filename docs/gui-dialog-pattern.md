# Dialogs in OpenCode Desktop

A pattern for plugins that open a dialog in OpenCode Desktop to do one job and hand the result back to the conversation. It comes from the Desktop `/ref` picker in [another](https://github.com/nxxxsooo/another) (v0.35.0, `integrations/opencode2-sessions/src/gui.tsx`). In use it turned out more comfortable than the terminal version of the same picker.

## Size the dialog to the window

The host's largest dialog, `size="x-large"`, is a fixed 880×680. That is cramped for a list, and a fixed larger size feels oversized on a laptop. Scale with the window instead, and scope the override to your own content with `:has()`:

```css
[data-component=dialog-v2][data-size=x-large]:has(.my-plugin) [data-slot=dialog-container] {
  --dialog-height: min(calc(100vh - 64px), max(680px, 75vh));
  width: min(calc(100vw - 64px), max(880px, 70vw));
}
```

- 70% of the width and 75% of the height; never smaller than x-large; at least a 32px margin.
- Let the scrolling list follow the dialog: `height: calc(var(--dialog-height, 680px) - 190px)`. A fixed `max-height` leaves the list short in a tall dialog.
- Give rows `flex-shrink: 0`. Without it, a full list squashes some rows shorter than others.
- Color with the host's tokens, such as `--v2-overlay-simple-overlay-hover` for the highlighted row, `--v2-text-text-muted` and `--v2-icon-icon-accent`, so the dialog follows the user's theme.
- Inject the CSS with `ctx.add(Style, css)`.

## Lay out the controls

- **Top bar:** an autofocused filter field that narrows the list as you type, an explicit button for slower work such as a full-text search (also on ⌘Enter), and `ctx.ui.Select` menus for scope and category.
- **Rows:** a status dot, a muted category column, the title, secondary detail such as a relative path, a short age, and a per-row icon button for a secondary action. Stop that button's click from reaching the row.
- **Keys:** arrows move the highlight, Enter in the filter acts on the highlighted row, hovering sets the highlight, and the highlighted row scrolls into view.
- **States:** show `ctx.ui.Loader`, errors and empty results inside the list area. Report failed actions with toasts.
- Render inside `ctx.ui.Dialog` so the title, close button and footer match the app. Put a one-line key hint and a Close button in the footer.

## Hand the result to the composer

Do not send on the user's behalf. Attach the result to the composer and open its comment editor:

```ts
composer.attach({ type: "quote", commentID, text, source: { label, icon, subject } })
composer.focus(commentID)
```

The user adds a note and sends it with their own message. In the terminal the same picker needed a separate comment-and-send dialog; in Desktop the composer already does that job. Name the source in `source.subject`, because the model reads "The user quoted the following from <subject>".

## Know the runtime limits

- Windows have no Node built-ins and cannot spawn processes. Do that work in the plugin's server part and call it over RPC.
- Declare an `errors` map on each RPC method and return `call.error(...)`. An undeclared throw reaches the window only as "RPC call failed".
- Build one CommonJS file with the `gui()` preset from `@opencode/plugin/gui/vite`. If you ship the built file, commit it and have CI rebuild it and fail on any difference.
- The web UI does not load plugin GUIs. A Desktop draft gives plugins no composer or location, so require an existing conversation.
- Opening a dialog does not tell you when the user dismisses it with Escape. Reset any "already open" flag from the component's `onCleanup`.
