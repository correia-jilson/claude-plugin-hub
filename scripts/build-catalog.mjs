#!/usr/bin/env node
// Scans your local Claude Code install (~/.claude) and writes public/catalog.json:
//   - every plugin listed in every known marketplace
//   - what each installed / locally-available plugin ships (skills, commands, agents, hooks, MCP servers)
//   - your personal skills in ~/.claude/skills
// Usage: node scripts/build-catalog.mjs [--claude-dir <path>]

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const argIdx = process.argv.indexOf("--claude-dir");
const CLAUDE = argIdx > -1 ? path.resolve(process.argv[argIdx + 1]) : path.join(os.homedir(), ".claude");
const PLUGINS = path.join(CLAUDE, "plugins");
const OUT = path.join(root, "public", "catalog.json");

// ---------- helpers ----------
const readJSON = (p, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
};
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const ls = (p) => { try { return fs.readdirSync(p); } catch { return []; } };
const home = os.homedir();
const tidyPath = (p) => (p && p.startsWith(home) ? "~" + p.slice(home.length) : p);

// Minimal YAML front-matter parser: top-level scalar keys, quoted strings, | and > block scalars.
function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  const lines = m[1].split(/\r?\n/);
  const data = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    let val = raw.trim();
    if (/^[|>][-+]?$/.test(val)) {
      const folded = val.startsWith(">");
      const block = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")) block.push(lines[++i].trim());
      val = block.join(folded ? " " : "\n").trim();
    } else if (val === "") {
      // nested map / list: skip its indented lines
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) i++;
      continue;
    } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    data[key] = val;
  }
  return { data, body: text.slice(m[0].length) };
}

function readMd(file) {
  try {
    const text = fs.readFileSync(file, "utf8");
    return parseFrontmatter(text);
  } catch { return null; }
}

const firstParagraph = (body) =>
  (body || "").split(/\n\s*\n/).map((s) => s.trim()).find((s) => s && !s.startsWith("#"))?.slice(0, 300) || "";

const MAX_BODY = 12000;

function scanSkillsDir(dir, extra = {}) {
  const out = [];
  for (const name of ls(dir)) {
    const file = path.join(dir, name, "SKILL.md");
    if (!isFile(file)) continue;
    const md = readMd(file);
    if (!md) continue;
    const files = ls(path.join(dir, name)).filter((f) => f !== "SKILL.md" && !f.startsWith("."));
    out.push({
      name: md.data.name || name,
      description: md.data.description || firstParagraph(md.body),
      summary: md.data.summary || "",
      body: md.body.length > MAX_BODY ? md.body.slice(0, MAX_BODY) + "\n\n…(truncated)" : md.body,
      files,
      path: tidyPath(file),
      ...extra,
    });
  }
  return out;
}

function scanMdDir(dir) {
  return ls(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const md = readMd(path.join(dir, f)) || { data: {}, body: "" };
      return {
        name: md.data.name || f.replace(/\.md$/, ""),
        description: md.data.description || firstParagraph(md.body),
      };
    });
}

function scanHooks(dir) {
  const cfg = readJSON(path.join(dir, "hooks", "hooks.json"));
  if (!cfg) return [];
  const hooks = cfg.hooks || cfg;
  return Object.keys(hooks).filter((k) => /^[A-Z]/.test(k));
}

function scanMcp(dir, manifest) {
  const cfg = readJSON(path.join(dir, ".mcp.json")) || readJSON(path.join(dir, "mcp.json"));
  const servers = { ...(cfg?.mcpServers || cfg || {}), ...(typeof manifest?.mcpServers === "object" ? manifest.mcpServers : {}) };
  return Object.entries(servers)
    .filter(([, v]) => v && typeof v === "object")
    .map(([name, v]) => ({ name, type: v.type || (v.command ? "stdio" : v.url ? "http" : "") }));
}

function scanPluginDir(dir) {
  if (!isDir(dir)) return null;
  const manifest = readJSON(path.join(dir, ".claude-plugin", "plugin.json"), {});
  return {
    manifest,
    skills: scanSkillsDir(path.join(dir, "skills")),
    commands: scanMdDir(path.join(dir, "commands")),
    agents: scanMdDir(path.join(dir, "agents")),
    hooks: scanHooks(dir),
    mcpServers: scanMcp(dir, manifest),
  };
}

function sourceUrl(src) {
  if (!src) return "";
  if (typeof src === "string") return "";
  if (src.source === "github" && src.repo) return `https://github.com/${src.repo}`;
  if (src.url) return src.url.replace(/\.git$/, "");
  return "";
}

// ---------- marketplaces ----------
const known = readJSON(path.join(PLUGINS, "known_marketplaces.json"), {});
const installed = readJSON(path.join(PLUGINS, "installed_plugins.json"), { plugins: {} }).plugins || {};
const settings = readJSON(path.join(CLAUDE, "settings.json"), {});
const enabled = settings.enabledPlugins || {};

const marketplaces = [];
const plugins = [];
const seen = new Set();

for (const [mkName, mk] of Object.entries(known)) {
  const loc = mk.installLocation || path.join(PLUGINS, "marketplaces", mkName);
  const manifest = readJSON(path.join(loc, ".claude-plugin", "marketplace.json"), { plugins: [] });
  marketplaces.push({
    name: mkName,
    description: manifest.description || "",
    owner: manifest.owner?.name || "",
    url: sourceUrl(mk.source),
    count: (manifest.plugins || []).length,
  });

  for (const p of manifest.plugins || []) {
    const id = `${p.name}@${mkName}`;
    seen.add(id);
    const inst = installed[id]?.[0];
    // Prefer the installed copy; otherwise a local folder inside the marketplace repo.
    const localDir = inst?.installPath || (typeof p.source === "string" ? path.join(loc, p.source) : null);
    const scan = localDir ? scanPluginDir(localDir) : null;
    plugins.push(makePlugin(p, mkName, inst, scan));
  }
}

// Installed plugins whose marketplace isn't known any more
for (const [id, entries] of Object.entries(installed)) {
  if (seen.has(id)) continue;
  const [name, mkName] = id.split("@");
  const inst = entries[0];
  const scan = scanPluginDir(inst.installPath);
  plugins.push(makePlugin({ name, ...(scan?.manifest || {}) }, mkName, inst, scan));
}

function makePlugin(p, mkName, inst, scan) {
  const id = `${p.name}@${mkName}`;
  const m = scan?.manifest || {};
  return {
    id,
    name: p.name,
    displayName: p.displayName || m.displayName || "",
    description: p.description || m.description || "",
    author: p.author?.name || m.author?.name || "",
    category: p.category || "uncategorized",
    tags: [...new Set([...(p.tags || []), ...(p.keywords || []), ...(m.keywords || [])])].slice(0, 12),
    marketplace: mkName,
    homepage: p.homepage || m.homepage || (typeof m.repository === "string" ? m.repository : "") || sourceUrl(p.source),
    version: inst?.version || p.version || m.version || "",
    license: m.license || "",
    installed: !!inst,
    enabled: inst ? enabled[id] !== false : false,
    installedAt: inst?.installedAt || null,
    install: `/plugin install ${id}`,
    scanned: !!scan,
    skills: (scan?.skills || []).map((s) => ({ ...s, plugin: id })),
    commands: scan?.commands || [],
    agents: scan?.agents || [],
    hooks: scan?.hooks || [],
    mcpServers: scan?.mcpServers || [],
  };
}

// ---------- skills (flattened) ----------
const personal = scanSkillsDir(path.join(CLAUDE, "skills"), { plugin: null, source: "personal" });
const fromPlugins = plugins.flatMap((p) =>
  p.skills.map((s) => ({ ...s, source: "plugin", installed: p.installed, category: p.category, marketplace: p.marketplace })),
);
const skills = [...personal.map((s) => ({ ...s, installed: true, category: "personal" })), ...fromPlugins].map((s) => ({
  ...s,
  id: s.plugin ? `${s.plugin.split("@")[0]}:${s.name}` : s.name,
}));

// Skills are listed in full under `skills`; keep plugin entries light.
for (const p of plugins) p.skills = p.skills.map((s) => s.name);

const catalog = {
  generatedAt: new Date().toISOString(),
  claudeDir: tidyPath(CLAUDE),
  marketplaces,
  plugins: plugins.sort((a, b) => b.installed - a.installed || a.name.localeCompare(b.name)),
  skills: skills.sort((a, b) => b.installed - a.installed || a.name.localeCompare(b.name)),
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(catalog, null, 1));
console.log(
  `catalog.json: ${marketplaces.length} marketplaces, ${plugins.length} plugins ` +
    `(${plugins.filter((p) => p.installed).length} installed), ${skills.length} skills → ${path.relative(root, OUT)}`,
);
