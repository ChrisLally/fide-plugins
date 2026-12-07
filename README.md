# Example Fide Plugins

Example [Agent Plugins 1.0.0](https://agent-plugins.org) packages for [Fide](https://fide.work).

## Installing in Fide

Paste this repository URL into **Settings → Plugins → Install plugin** to browse the catalog via `marketplace.json`:

```text
https://github.com/ChrisLally/fide-plugins
```

Or paste a direct plugin folder URL, for example:

```text
https://github.com/ChrisLally/fide-plugins/tree/main/dice
```

## Included plugins

| Plugin | What it demonstrates |
| --- | --- |
| [`dice`](./dice) | Bundled stdio MCP servers (`dice`, `coin`) with typed plugin `inputs`. |
| [`excalidraw`](./excalidraw) | Hosted remote MCP server with a default tool allowlist. |
| [`joke`](./joke) | Skill-only plugin (`SKILL.md`, no MCP servers). |
| [`linear`](./linear) | Hosted OAuth MCP server paired with a `thread.settled` hook. |
| [`plugin-author`](./plugin-author) | Skill and validation script for authoring Agent Plugins 1.0.0 packages. |

## License

[MIT](./LICENSE)
