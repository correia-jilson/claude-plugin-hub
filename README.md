# Plugin Hub

A website for browsing **Claude Code plugins and skills**. It reads your local Claude Code
setup (`~/.claude`) and shows:

- **Plugins**: every plugin in every marketplace you've added (`/plugin marketplace add …`).
  Each one shows its author, category, version, homepage and copy-ready `/plugin install` command.
  For plugins whose files are on disk, it also lists the skills, slash commands, agents, hooks
  and MCP servers they ship.
- **Skills**: every skill from those plugins plus your personal skills in `~/.claude/skills`,
  with the full `SKILL.md` rendered and the `/plugin:skill` command to call it.

It has search (press `/`), category chips, marketplace and "installed only" filters, sorting,
light and dark themes, and links you can share (`#/plugins/<id>`, `#/skills/<id>`).

No dependencies. Node 18+ is all you need.

## Run it

```bash
npm run dev        # builds the catalog, then serves at http://localhost:4321
```

Or step by step:

```bash
npm run build      # scan ~/.claude → public/catalog.json
npm run serve      # static server for public/ (optional port: npm run serve -- 8080)
```

Run `npm run build` again after you install plugins or add marketplaces.
To scan a different directory, run `node scripts/build-catalog.mjs --claude-dir /path/to/.claude`.

## Layout

```
scripts/build-catalog.mjs   scans marketplaces, installed plugins and skills
scripts/serve.mjs           zero-dependency static server
public/index.html           page shell
public/styles.css           styles (light and dark)
public/app.js               search, filters, routing, detail drawer, Markdown rendering
public/catalog.json         generated, git-ignored
```

## Deploy

`public/` is a static site. After `npm run build`, upload it to any static host
(Vercel, Netlify, GitHub Pages). Note that `catalog.json` contains your installed
plugins and local file paths, so check it before you publish it.
