import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDrizzle = path.resolve(apiRoot, "../core/drizzle");
const destDrizzle = path.resolve(apiRoot, "drizzle");

fs.rmSync(destDrizzle, { recursive: true, force: true });
fs.cpSync(srcDrizzle, destDrizzle, { recursive: true });
