# OpenCode Toolkit

Focused plugins for [OpenCode](https://opencode.ai). See session metrics, send annotations back to the originating session and show session titles on herdr tabs.

| Plugin | What it does | Install | Source |
|---|---|---|---|
| **opencode-metrics** | Sidebar metrics for each session: tokens, speed, time to first token, cache, and timing. | `opencode plugin add opencode-metrics@latest` | [nxxxsooo/opencode-metrics](https://github.com/nxxxsooo/opencode-metrics) |
| **OpenCode Annotate** | Annotates replies, documents and webpages, then sends confirmed feedback to the originating session. | `opencode plugin add @nxxxsooo/opencode-annotate@latest` | [nxxxsooo/opencode-annotate](https://github.com/nxxxsooo/opencode-annotate) |
| **OpenCode Herdr Tab Title** | Shows the current OpenCode session title on its herdr tab. | `opencode plugin add @nxxxsooo/opencode-herdr-tab-title@latest` | [nxxxsooo/opencode-herdr-tab-title](https://github.com/nxxxsooo/opencode-herdr-tab-title) |

OpenCode Toolkit brings these plugins together. Each plugin lives in its own repository, with its own release history and npm package. Read the plugin's README for requirements, configuration and reload instructions.

OpenCode Annotate replaces `opencode-plannotator-tui`; its README covers migration and the optional browser companion.

## Related

- [opencode-themes](https://github.com/nxxxsooo/opencode-themes): OpenCode-inspired themes for Obsidian, Typora, Ghostty and Pi.
- [another](https://github.com/nxxxsooo/another): move a session to another coding agent and keep the conversation.

## Notes

These are community plugins. They are not affiliated with or endorsed by OpenCode.

## License

Each plugin is licensed separately. See its repository for details.
