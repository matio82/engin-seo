---
name: knowledge-graph-sync
description: >-
  Rebuilds, validates, and verifies the code-driven SEO Engine knowledge graph
  (docs/knowledge-graph.html, docs/knowledge-graph-data.json, docs/knowledge-graph-history.json).
  Use after changing DB tables, migrations, SEO rules, API routes, or editing the graph UI.
---

# Knowledge Graph Sync & Verification

1. Update `KNOWLEDGE_GRAPH.md` (and `scripts/knowledge-graph-engine.mjs` if adding new top-level architectural nodes/edges).
2. Rebuild and validate graph integrity:
   `npm run graph:build; npm run graph:check`
3. Verify zero `innerHTML` code regressions in `docs/knowledge-graph.html`:
   `Select-String -Path d:\SEO\docs\knowledge-graph.html -Pattern "innerHTML"`
4. Validate embedded JSON and JS syntax in `docs/knowledge-graph.html` using a PowerShell literal here-string (avoids `node -e` quote-escaping errors):
   ```powershell
   @'
   const fs = require("fs");
   const vm = require("vm");
   const html = fs.readFileSync("docs/knowledge-graph.html", "utf8");
   const m = html.match(/<script type="application\/json" id="embedded-graph-data">([\s\S]*?)<\/script>/);
   if (!m) throw new Error("Missing embedded JSON");
   JSON.parse(m[1]);
   const js = html.slice(html.lastIndexOf("  <script>") + 10, html.lastIndexOf("  </script>"));
   new vm.Script(js);
   console.log("Graph HTML & JSON valid.");
   '@ | node
   ```
