---
name: build
description: Build and validate an Agent Plugins 1.0.0 package for Fide, including plugin.json, mcp.json, extensions["work.fide"] settings/secrets/OAuth, and skills.
---

# Build a plugin for Fide

Use this skill when creating or updating an installable plugin for Fide. Fide supports the [Agent Plugins 1.0.0](https://agent-plugins.org) package format with optional Fide-specific settings under `extensions["work.fide"]`.

## When to build a plugin vs. a standalone skill

- **Standalone skill (`SKILL.md` folder):** Use when you only need instructions, references, scripts, or templates with no MCP server and no shared multi-skill lifecycle.
- **Plugin (`plugin.json`):** Use when bundling one or more MCP servers, structured user settings/secrets/OAuth, tool allowlists, or multiple skills that should be installed, enabled per project, and removed together.

## Package layout

```text
<plugin-name>/
├── plugin.json                # Required: Agent Plugins 1.0.0 manifest (+ optional extensions["work.fide"])
├── mcp.json                   # Optional: stdio or remote streamable-http MCP servers
├── skills/                    # Optional: Agent Skills folders
│   └── <skill-name>/
│       ├── SKILL.md           # Frontmatter `name` must match `<skill-name>`
│       ├── references/        # Optional reference docs read on demand
│       ├── scripts/           # Optional helper scripts
│       └── assets/            # Optional templates or static files
└── servers/                   # Optional: local stdio MCP server scripts (referenced via ${PLUGIN_ROOT})
```

Subdirectories under `skills/` without a `SKILL.md` are ignored.

## 1. Write `plugin.json`

Required fields:
- `"$schema"`: `"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"`
- `"name"`: 1–64 lowercase letters, digits, `.`, or `-`, starting and ending with a letter or digit, with no `--` or `..`.

Optional standard fields: `version` (semver), `description`, `author` (`{ name, email, url }`), `homepage`, `repository`, `license`, `keywords`, `extensions`.

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "my-plugin",
  "version": "0.1.0",
  "description": "One-sentence summary of what the plugin adds.",
  "extensions": {
    "work.fide": {
      "inputs": {
        "api_key": {
          "type": "string",
          "title": "API key",
          "description": "Stored in the environment secret store and sent as a Bearer token.",
          "required": true,
          "sensitive": true
        }
      },
      "mcpServers": {
        "api": {
          "headers": {
            "Authorization": "Bearer ${inputs.api_key}"
          },
          "tools": ["search", "create_item"]
        }
      }
    }
  }
}
```

### Fide extension (`extensions["work.fide"]`)

Keep `mcp.json` portable across Agent Plugins clients; put Fide-only configuration in `extensions["work.fide"]`:

- **`inputs.<key>`** (`key` matches `/^[A-Za-z_][A-Za-z0-9_]*$/`):
  - `type`: `"string"` | `"number"` | `"boolean"`
  - `title`, `description`: required strings shown in **Settings → Plugins**
  - `required`: optional boolean
  - `sensitive`: optional boolean (`type: "string"` only; cannot be combined with `options`). Stored per environment in Fide's secret store and never returned to clients.
  - `default`: optional default matching `type` (must match an `options` value when `options` is set)
  - `min` / `max`: optional numeric bounds (`type: "number"` only)
  - `options`: optional array of `{ value, label, description? }` (`type: "string"`, non-sensitive only)
  - `when`: optional conditional visibility map (`{ other_input: "val" | ["val1", "val2"] }`); must reference declared inputs with no self-references or cycles.
- **`mcpServers.<name>`** (`<name>` must match a server in `mcp.json`):
  - `env`: extra stdio env vars (may use `${inputs.<key>}`, `${PLUGIN_ROOT}`, `${PLUGIN_DATA}`)
  - `headers`: extra remote HTTP headers (may use `${inputs.<key>}`; do not use `${PLUGIN_ROOT}` or `${PLUGIN_DATA}`)
  - `url`: remote URL override (may use non-sensitive `${inputs.<key>}` only; never put sensitive inputs in URLs)
  - `tools`: optional allowlist of MCP tool names exposed to agents (omit to expose all tools)
  - `auth`: optional remote OAuth metadata (`clientId`, `clientSecret`, `scopes`, `authServerMetadataUrl`); omit when using standard RFC 9728/8414 discovery + DCR.

## 2. Write `mcp.json` (when adding MCP tools)

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "local": {
      "type": "stdio",
      "command": "node",
      "args": ["${PLUGIN_ROOT}/servers/server.mjs"],
      "cwd": "${PLUGIN_ROOT}"
    },
    "api": {
      "type": "streamable-http",
      "url": "https://api.example.com/mcp"
    }
  }
}
```

Rules to follow:
- Never put `${inputs.*}` in `mcp.json` — keep a plain default URL/env in `mcp.json` and put input references in `extensions["work.fide"].mcpServers.<name>`.
- For stdio servers:
  - `command` must be a bare executable name (no spaces or `/`) or a `./`-relative path inside the plugin folder (spaces are allowed in `./`-relative paths; do not shell-split arguments into `command`).
  - `cwd`, if set, must start with `./`, `${PLUGIN_ROOT}`, or `${PLUGIN_DATA}` and stay inside its folder.
  - Never set `PLUGIN_ROOT` or `PLUGIN_DATA` in `env` — Fide supplies both automatically.
- For remote servers:
  - Prefer `"type": "streamable-http"` (Fide does not connect to legacy `"sse"`).
  - `url` must be `https://` (or `http://` for loopback `localhost`, `127.x.x.x`, `[::1]`) with no `userinfo` (`user:pass@`) and no `#fragment`.
  - Header names must be valid HTTP tokens with no case-insensitive duplicates; values must not contain CR/LF/NUL.
  - `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` are not expanded in remote `url` or `headers`.

## 3. Write skills (`skills/<name>/SKILL.md`)

Each skill lives in `skills/<name>/SKILL.md` with YAML frontmatter:

```markdown
---
name: tell
description: Tell one short programming joke.
---

Instructions for the agent...
```

- `name` must match the folder name `<name>`.
- `description` must be non-empty (it is shown to providers that support automatic skill discovery).
- Reference sibling files in `references/`, `scripts/`, or `assets/` by paths relative to the skill folder.

## 4. Validate in milliseconds

Run the bundled validator (`scripts/validate-plugin.mjs` in this skill's folder) before installing or committing:

```bash
node <skill-dir>/scripts/validate-plugin.mjs <path-to-plugin-dir>
```

Pass `--strict` to fail on warnings (e.g. unknown top-level `plugin.json` fields, skipped MCP servers, or invalid sibling skills) as well as errors.

## Cross-client & dual-manifest support

- **Other Agent Plugins clients:** Standard `plugin.json`, `mcp.json`, and `skills/` work across Agent Plugins clients; clients that don't implement `extensions["work.fide"]` ignore it.
- **Dual-manifest (Agent Plugins + Claude Code / Grok Build):** To ship one repo that installs in both ecosystems, keep the shared `skills/` folder at the repo root and add `.claude-plugin/plugin.json` (and `.mcp.json` if needed) alongside root `plugin.json` and `mcp.json`. Fide prefers root `plugin.json` + `mcp.json` when both exist, and `validate-plugin.mjs --strict` ignores the Claude files.
- **Existing Claude-only plugins:** Fide reads `.claude-plugin/plugin.json`, `.mcp.json`, `skills/`, `commands/*.md`, and `userConfig`, and lists unsupported Claude-specific features (`hooks/`, `agents/`, LSPs, `output-styles/`, `monitors/`) during install review without failing the plugin.
