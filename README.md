# OpenCode Toolkit

Focused plugins for [OpenCode](https://opencode.ai). Get language feedback beside the session, find files changed by recent sessions, close loose ends through the native question tool, watch session metrics, label herdr tabs and route models through a gateway.

## Plugins in this repository

| Plugin | What it does | Install |
|---|---|---|
| [opencode-langbar](plugins/langbar/) | Shows what you typed in your other languages, with corrections, in the TUI sidebar and a desktop panel. Adds short English lessons, feedback on recordings and a searchable history. | `opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/langbar'` |
| [opencode-files](plugins/files/) | Lists files changed by recent sessions and gives you quick actions for each file. | `opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/files'` |
| [opencode-continue](plugins/continue/) | Uses the native question tool when the user has an unresolved decision. | `opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/continue'` |
| [opencode-metrics](plugins/metrics/) | Sidebar metrics for each session: tokens, speed, time to first token, cache, and timing. | `opencode plugin add opencode-metrics@latest` |
| [OpenCode Herdr Tab Title](plugins/herdr-tab-title/) | Shows the current OpenCode session title on its herdr tab. | `opencode plugin add @nxxxsooo/opencode-herdr-tab-title@latest` |
| [opencode-gateway-auth](plugins/gateway-auth/) | Keeps OpenCode Go working through your own gateway and keeps OpenAI and Anthropic requests off the official endpoints. | From a local checkout; see its [README](plugins/gateway-auth/README.md#installation). |

Each plugin installs on its own. To set options, turn an installed plugin string into an object with `package` and `options`. Use the `plugins` array in `~/.config/opencode/opencode.jsonc` for Langbar and Continue, and in `~/.config/opencode/cli.json` for Files. The linked READMEs list each plugin's options.

## Published separately

| Plugin | What it does | Install | Source |
|---|---|---|---|
| **Open Annotate** | Annotates replies, documents and webpages, then sends confirmed feedback to the originating session. | `opencode plugin add @nxxxsooo/open-annotate@latest` | [nxxxsooo/open-annotate](https://github.com/nxxxsooo/open-annotate) |

## More from the author

- [toodo](https://mjshao.fun/toodo): turn conversations into a task list and roadmap you can review.
- [another](https://github.com/nxxxsooo/another): move sessions between coding agents and carry the conversation forward.
- [Open Annotate](https://mjshao.fun/opencode-annotate): mark up replies, documents and webpages, then send feedback back to the session.

## Related

- [opencode-themes](https://github.com/nxxxsooo/opencode-themes): OpenCode-inspired themes for Obsidian, Typora, Ghostty and Pi.

## Notes

Community plugins for OpenCode 2.4.4. Files uses macOS file and clipboard actions.

Building a dialog for OpenCode Desktop? See [Dialogs in OpenCode Desktop](docs/gui-dialog-pattern.md) for sizing, layout and handing results to the composer.

Run `bash scripts/check.sh` to install locked dependencies and run tests and type checking for every in-repo plugin. Run `python3 scripts/check-leaks.py` to check the working tree.

## License

opencode-metrics, OpenCode Herdr Tab Title and opencode-gateway-auth are MIT licensed; see the `LICENSE` in each directory. The other packages in this repository do not have a license designation yet. See each separately published plugin's repository for its license.
