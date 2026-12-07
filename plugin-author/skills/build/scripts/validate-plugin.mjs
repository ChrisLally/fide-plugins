#!/usr/bin/env node
/**
 * Fast, zero-dependency validator for Agent Plugins 1.0.0 packages targeting Fide.
 *
 * Usage:
 *   node scripts/validate-plugin.mjs <plugin-dir> [--strict]
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

const PLUGIN_SCHEMA_URL = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const MCP_SCHEMA_URL = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
const FIDE_EXT = "work.fide";

const NAME_RE = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const INPUT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const PLUGIN_PATH_RE = /\$\{PLUGIN_(?:ROOT|DATA)\}/;
const KNOWN_PLUGIN_FIELDS = new Set([
  "$schema",
  "name",
  "version",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "keywords",
  "extensions",
]);

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const exists = async (file) => {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
};

const leavesFolder = (relative) => {
  let depth = 0;
  for (const segment of relative.split("/")) {
    if (segment === "..") depth -= 1;
    else if (segment !== "" && segment !== ".") depth += 1;
    if (depth < 0) return true;
  }
  return false;
};

const isAllowedRemoteUrl = (value) => {
  if (typeof value !== "string" || value.includes("#") || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") return false;
  const loopback =
    parsed.hostname === "localhost" ||
    parsed.hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(parsed.hostname);
  return parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback);
};

const validateHeaders = (headers, label) => {
  const seen = new Set();
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value !== "string") return `${label}.headers.${key} must be a string`;
    if (!HEADER_NAME_RE.test(key)) {
      return `${label}.headers has invalid header name ${JSON.stringify(key)}`;
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) {
      return `${label}.headers defines duplicate header "${lower}" (case-insensitive)`;
    }
    seen.add(lower);
    if (/[\r\n\0]/.test(value)) {
      return `${label}.headers.${key} contains a line break or null character`;
    }
  }
  return undefined;
};

const parseSimpleFrontmatter = (text) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return { error: "has no YAML frontmatter" };
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return { fields };
};

const validatePlugin = async (rootDir) => {
  const root = path.resolve(rootDir);
  const errors = [];
  const warnings = [];
  const skills = [];
  const mcpServers = new Map();
  const skippedServers = new Set();
  let mcpDocumentFailed = false;

  const pluginFile = path.join(root, "plugin.json");
  if (!(await exists(pluginFile))) {
    errors.push(`${pluginFile}: missing plugin.json`);
    return { root, errors, warnings, skills, mcpServers: [], inputs: [] };
  }

  let rawPlugin;
  try {
    rawPlugin = JSON.parse(await fs.readFile(pluginFile, "utf8"));
  } catch (cause) {
    errors.push(`plugin.json: invalid JSON (${cause.message})`);
    return { root, errors, warnings, skills, mcpServers: [], inputs: [] };
  }
  if (!isObject(rawPlugin)) {
    errors.push("plugin.json: root must be a JSON object");
    return { root, errors, warnings, skills, mcpServers: [], inputs: [] };
  }

  if (rawPlugin.$schema !== PLUGIN_SCHEMA_URL) {
    errors.push(`plugin.json: $schema must be "${PLUGIN_SCHEMA_URL}"`);
  }
  if (
    typeof rawPlugin.name !== "string" ||
    rawPlugin.name.length < 1 ||
    rawPlugin.name.length > 64 ||
    !NAME_RE.test(rawPlugin.name)
  ) {
    errors.push(
      `plugin.json: name ${JSON.stringify(rawPlugin.name)} must be 1-64 lowercase letters, digits, '.' or '-'`,
    );
  }
  for (const key of Object.keys(rawPlugin)) {
    if (!KNOWN_PLUGIN_FIELDS.has(key)) {
      warnings.push(`plugin.json: ignored unknown field "${key}"`);
    }
  }

  // Validate extensions["work.fide"].inputs
  const fideExt = isObject(rawPlugin.extensions) ? rawPlugin.extensions[FIDE_EXT] : undefined;
  if (fideExt !== undefined && !isObject(fideExt)) {
    errors.push(`plugin.json: extensions["${FIDE_EXT}"] must be an object`);
  }
  const rawInputs = isObject(fideExt) && fideExt.inputs !== undefined ? fideExt.inputs : {};
  const inputs = {};
  if (!isObject(rawInputs)) {
    errors.push(`plugin.json: extensions["${FIDE_EXT}"].inputs must be an object`);
  } else {
    for (const [key, spec] of Object.entries(rawInputs)) {
      const where = `extensions["${FIDE_EXT}"].inputs.${key}`;
      if (!INPUT_KEY_RE.test(key)) {
        errors.push(`plugin.json: ${where} key must match ${INPUT_KEY_RE}`);
        continue;
      }
      if (!isObject(spec)) {
        errors.push(`plugin.json: ${where} must be an object`);
        continue;
      }
      if (!["string", "number", "boolean"].includes(spec.type)) {
        errors.push(`plugin.json: ${where}.type must be "string", "number", or "boolean"`);
      }
      if (typeof spec.title !== "string" || spec.title.trim() === "") {
        errors.push(`plugin.json: ${where}.title must be a non-empty string`);
      }
      if (typeof spec.description !== "string" || spec.description.trim() === "") {
        errors.push(`plugin.json: ${where}.description must be a non-empty string`);
      }
      if (spec.sensitive === true && spec.type !== "string") {
        errors.push(`plugin.json: ${where}: only string inputs can be sensitive`);
      }
      if (spec.options !== undefined) {
        if (spec.type !== "string") {
          errors.push(`plugin.json: ${where}.options is only allowed on string inputs`);
        }
        if (spec.sensitive === true) {
          errors.push(`plugin.json: ${where} cannot be both sensitive and use options`);
        }
        if (!Array.isArray(spec.options) || spec.options.length === 0) {
          errors.push(`plugin.json: ${where}.options must be a non-empty array`);
        } else {
          const vals = new Set(spec.options.map((o) => (isObject(o) ? o.value : undefined)));
          if (spec.default !== undefined && !vals.has(spec.default)) {
            errors.push(`plugin.json: ${where}.default is not one of its options`);
          }
        }
      }
      inputs[key] = spec;
    }

    // Validate `when` references and cycles
    for (const [key, spec] of Object.entries(inputs)) {
      if (spec.when === undefined) continue;
      if (!isObject(spec.when)) {
        errors.push(`plugin.json: extensions["${FIDE_EXT}"].inputs.${key}.when must be an object`);
        continue;
      }
      for (const [dep, expected] of Object.entries(spec.when)) {
        if (dep === key) {
          errors.push(`plugin.json: inputs.${key}.when cannot reference itself`);
        } else if (!Object.hasOwn(inputs, dep)) {
          errors.push(`plugin.json: inputs.${key}.when references unknown input "${dep}"`);
        } else if (Array.isArray(inputs[dep].options)) {
          const allowed = new Set(inputs[dep].options.map((o) => o.value));
          const list = Array.isArray(expected) ? expected : [expected];
          for (const v of list) {
            if (!allowed.has(v)) {
              errors.push(
                `plugin.json: inputs.${key}.when.${dep} value ${JSON.stringify(v)} is not one of "${dep}" options`,
              );
            }
          }
        }
      }
    }
    const visit = (key, stack) => {
      if (stack.includes(key)) {
        errors.push(
          `plugin.json: inputs.${key}.when creates a cycle (${[...stack, key].join(" -> ")})`,
        );
        return;
      }
      const when = inputs[key]?.when;
      if (!isObject(when)) return;
      for (const dep of Object.keys(when)) {
        if (Object.hasOwn(inputs, dep)) visit(dep, [...stack, key]);
      }
    };
    for (const key of Object.keys(inputs)) visit(key, []);
  }

  // Validate mcp.json with narrowest-boundary isolation
  const mcpFile = path.join(root, "mcp.json");
  if (await exists(mcpFile)) {
    let rawMcp;
    try {
      rawMcp = JSON.parse(await fs.readFile(mcpFile, "utf8"));
    } catch (cause) {
      warnings.push(`mcp.json: invalid JSON (${cause.message})`);
      mcpDocumentFailed = true;
    }
    if (!mcpDocumentFailed && !isObject(rawMcp)) {
      warnings.push("mcp.json: root must be a JSON object");
      mcpDocumentFailed = true;
    }
    if (!mcpDocumentFailed) {
      if (rawMcp.$schema !== MCP_SCHEMA_URL) {
        warnings.push(`mcp.json: $schema must be "${MCP_SCHEMA_URL}"`);
        mcpDocumentFailed = true;
      } else {
        const extra = Object.keys(rawMcp).find((k) => k !== "$schema" && k !== "mcpServers");
        if (extra !== undefined) {
          warnings.push(`mcp.json: unexpected top-level field "${extra}"`);
          mcpDocumentFailed = true;
        }
      }
    }
    if (!mcpDocumentFailed && !isObject(rawMcp.mcpServers)) {
      warnings.push("mcp.json: mcpServers must be an object");
      mcpDocumentFailed = true;
    }

    if (!mcpDocumentFailed) {
      for (const [name, server] of Object.entries(rawMcp.mcpServers)) {
        const label = `mcp.json mcpServers.${name}`;
        const skip = (msg) => {
          warnings.push(msg);
          skippedServers.add(name);
        };
        if (!isObject(server)) {
          skip(`${label}: must be an object`);
          continue;
        }
        if (server.type === "stdio") {
          const allowedKeys = new Set(["type", "command", "args", "env", "cwd"]);
          const unknown = Object.keys(server).find((k) => !allowedKeys.has(k));
          if (unknown) {
            skip(`${label}: unexpected field "${unknown}"`);
            continue;
          }
          if (typeof server.command !== "string" || server.command === "") {
            skip(`${label}.command must be a non-empty string`);
            continue;
          }
          const isRelative = server.command.startsWith("./");
          if (
            /[\r\n\0]/.test(server.command) ||
            (!isRelative &&
              (/\s/.test(server.command) ||
                server.command.includes("/") ||
                server.command.includes("\\")))
          ) {
            skip(`${label}.command must be a bare executable name or a ./-relative path`);
            continue;
          }
          if (isRelative && leavesFolder(server.command)) {
            skip(`${label}.command leads outside the plugin folder`);
            continue;
          }
          if (server.env !== undefined) {
            if (!isObject(server.env)) {
              skip(`${label}.env must be an object`);
              continue;
            }
            if ("PLUGIN_ROOT" in server.env || "PLUGIN_DATA" in server.env) {
              skip(`${label}.env must not set PLUGIN_ROOT or PLUGIN_DATA`);
              continue;
            }
          }
          if (server.cwd !== undefined) {
            if (
              typeof server.cwd !== "string" ||
              !/^(?:\.\/|\$\{PLUGIN_ROOT\}(?:\/|$)|\$\{PLUGIN_DATA\}(?:\/|$))/.test(server.cwd)
            ) {
              skip(`${label}.cwd must start with ./, \${PLUGIN_ROOT}, or \${PLUGIN_DATA}`);
              continue;
            }
            if (leavesFolder(server.cwd.replace(/^\$\{PLUGIN_(?:ROOT|DATA)\}/, "."))) {
              skip(`${label}.cwd leads outside its folder`);
              continue;
            }
          }
          const values = [
            ...(Array.isArray(server.args) ? server.args : []),
            ...(isObject(server.env) ? Object.values(server.env) : []),
          ];
          if (values.some((v) => typeof v === "string" && /\$\{inputs\./.test(v))) {
            skip(
              `${label}: mcp.json can't reference \${inputs.*}; move to extensions["${FIDE_EXT}"].mcpServers.${name}.env`,
            );
            continue;
          }
          mcpServers.set(name, { transport: "stdio" });
        } else if (server.type === "streamable-http" || server.type === "sse") {
          const allowedKeys = new Set(["type", "url", "headers"]);
          const unknown = Object.keys(server).find((k) => !allowedKeys.has(k));
          if (unknown) {
            skip(`${label}: unexpected field "${unknown}"`);
            continue;
          }
          if (typeof server.url !== "string" || !isAllowedRemoteUrl(server.url)) {
            skip(
              `${label}.url must be an absolute https URL (http only for localhost, no userinfo or fragment)`,
            );
            continue;
          }
          if (server.headers !== undefined) {
            if (!isObject(server.headers)) {
              skip(`${label}.headers must be an object`);
              continue;
            }
            const headerErr = validateHeaders(server.headers, label);
            if (headerErr) {
              skip(headerErr);
              continue;
            }
          }
          const values = [
            server.url,
            ...(isObject(server.headers) ? Object.values(server.headers) : []),
          ];
          if (values.some((v) => typeof v === "string" && /\$\{inputs\./.test(v))) {
            skip(
              `${label}: mcp.json can't reference \${inputs.*}; move to extensions["${FIDE_EXT}"].mcpServers.${name}`,
            );
            continue;
          }
          if (server.type === "sse") {
            warnings.push(`${label}: Fide does not connect to legacy "sse"; use "streamable-http"`);
          }
          mcpServers.set(name, { transport: server.type });
        } else {
          skip(`${label}.type must be "stdio", "streamable-http", or "sse"`);
        }
      }
    }
  }

  // Validate extensions["work.fide"].mcpServers
  const extServers = isObject(fideExt) && fideExt.mcpServers !== undefined ? fideExt.mcpServers : {};
  const checkInputRefs = (where, value) => {
    for (const match of value.matchAll(/\$\{inputs\.([^}]*)\}/g)) {
      if (!Object.hasOwn(inputs, match[1])) {
        errors.push(`plugin.json: ${where} uses \${inputs.${match[1]}} which is not declared`);
      }
    }
  };
  if (!isObject(extServers)) {
    errors.push(`plugin.json: extensions["${FIDE_EXT}"].mcpServers must be an object`);
  } else {
    for (const [name, cfg] of Object.entries(extServers)) {
      const where = `extensions["${FIDE_EXT}"].mcpServers.${name}`;
      const declared = mcpServers.get(name);
      if (!declared) {
        if (!mcpDocumentFailed && !skippedServers.has(name)) {
          errors.push(`plugin.json: ${where} names no server in mcp.json`);
        }
        continue;
      }
      if (!isObject(cfg)) {
        errors.push(`plugin.json: ${where} must be an object`);
        continue;
      }
      if (cfg.env !== undefined && isObject(cfg.env)) {
        for (const v of Object.values(cfg.env)) {
          if (typeof v === "string") checkInputRefs(`${where}.env`, v);
        }
      }
      if (cfg.headers !== undefined && isObject(cfg.headers)) {
        const headerErr = validateHeaders(cfg.headers, where);
        if (headerErr) errors.push(`plugin.json: ${headerErr}`);
        for (const v of Object.values(cfg.headers)) {
          if (typeof v !== "string") continue;
          if (PLUGIN_PATH_RE.test(v)) {
            errors.push(`plugin.json: ${where}.headers cannot use \${PLUGIN_ROOT}/\${PLUGIN_DATA}`);
          }
          checkInputRefs(`${where}.headers`, v);
        }
      }
      if (cfg.url !== undefined) {
        if (declared.transport === "stdio") {
          errors.push(`plugin.json: ${where}.url applies only to remote MCP servers`);
        } else if (typeof cfg.url !== "string" || cfg.url === "") {
          errors.push(`plugin.json: ${where}.url must be a non-empty string`);
        } else {
          if (PLUGIN_PATH_RE.test(cfg.url)) {
            errors.push(`plugin.json: ${where}.url cannot use \${PLUGIN_ROOT}/\${PLUGIN_DATA}`);
          }
          checkInputRefs(`${where}.url`, cfg.url);
          for (const match of cfg.url.matchAll(/\$\{inputs\.([^}]*)\}/g)) {
            if (inputs[match[1]]?.sensitive === true) {
              errors.push(`plugin.json: ${where}.url cannot reference sensitive input "${match[1]}"`);
            }
          }
          if (!/\$\{inputs\./.test(cfg.url) && !isAllowedRemoteUrl(cfg.url)) {
            errors.push(`plugin.json: ${where}.url must be an absolute https URL (or loopback http)`);
          }
        }
      }
      if (cfg.auth !== undefined && declared.transport === "stdio") {
        errors.push(`plugin.json: ${where}.auth applies only to remote MCP servers`);
      }
    }
  }

  // Validate skills/<name>/SKILL.md
  let hasSkillScripts = false;
  let skippedCount = skippedServers.size;
  const skillsDir = path.join(root, "skills");
  if (await exists(skillsDir)) {
    const entries = (await fs.readdir(skillsDir)).toSorted();
    for (const entry of entries) {
      const dir = path.join(skillsDir, entry);
      const stat = await fs.stat(dir);
      if (!stat.isDirectory()) continue;
      const skillFile = path.join(dir, "SKILL.md");
      if (!(await exists(skillFile))) continue;
      const text = await fs.readFile(skillFile, "utf8");
      const { fields, error } = parseSimpleFrontmatter(text);
      if (error) {
        warnings.push(`skills/${entry}/SKILL.md: ${error}`);
        skippedCount += 1;
        continue;
      }
      if (fields.name !== entry) {
        warnings.push(
          `skills/${entry}/SKILL.md: frontmatter name ${JSON.stringify(fields.name)} must match folder "${entry}"`,
        );
        skippedCount += 1;
        continue;
      }
      if (!fields.description || fields.description.trim() === "") {
        warnings.push(`skills/${entry}/SKILL.md: missing non-empty description`);
        skippedCount += 1;
        continue;
      }
      if (!hasSkillScripts) {
        const scriptsDir = path.join(dir, "scripts");
        if (await exists(scriptsDir)) {
          try {
            const scriptsStat = await fs.stat(scriptsDir);
            if (scriptsStat.isDirectory() && (await fs.readdir(scriptsDir)).length > 0) {
              hasSkillScripts = true;
            }
          } catch {
            // ignore unreadable scripts dir
          }
        }
      }
      skills.push(entry);
    }
  }

  const executionTier =
    hasSkillScripts || [...mcpServers.values()].some((server) => server.transport === "stdio")
      ? "local-code"
      : "no-local-code";

  return {
    root,
    name: rawPlugin.name,
    executionTier,
    skippedCount,
    errors,
    warnings,
    skills,
    mcpServers: [...mcpServers.keys()],
    inputs: Object.keys(inputs),
  };
};

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const target = args.find((a) => !a.startsWith("--"));

if (!target) {
  console.error("Usage: node validate-plugin.mjs <plugin-dir> [--strict]");
  process.exit(2);
}

const result = await validatePlugin(target);
const skippedNote = result.skippedCount > 0 ? `, ${result.skippedCount} skipped` : "";
console.log(
  `Plugin "${result.name ?? "(unnamed)"}" (${result.root}): ${result.skills.length} skill(s), ${result.mcpServers.length} MCP server(s), ${result.inputs.length} input(s), tier: ${result.executionTier}${skippedNote}`,
);
for (const warning of result.warnings) console.warn(`  WARN: ${warning}`);
for (const error of result.errors) console.error(`  ERROR: ${error}`);

if (result.errors.length > 0 || (strict && result.warnings.length > 0)) {
  process.exit(1);
}
