import fs from "node:fs";
import path from "node:path";

let envLoaded = false;

/**
 * Loads the nearest `.env` file (walking up from cwd up to 3 levels) using Node's
 * native `process.loadEnvFile` without overriding already-set environment variables.
 */
export function loadWorkspaceEnvOnce(): void {
  if (envLoaded || process.env.NODE_ENV === "test") {
    return;
  }
  envLoaded = true;

  if (typeof process.loadEnvFile !== "function") {
    return;
  }

  let dir = process.cwd();
  for (let i = 0; i < 4; i += 1) {
    const candidate = path.join(dir, ".env");
    if (fs.existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        // Ignore parse issues; runtime validation will surface missing required vars
      }
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}
