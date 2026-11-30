import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { parse } from "jsonc-parser";
import {
  releaseEnvironment,
  releaseTarget,
  releaseTargetManifest,
} from "./cloudflare-release-target.mjs";

const cli = path.resolve(
  "node_modules/@opennextjs/cloudflare/dist/cli/index.js",
);
const config = parse(fs.readFileSync("wrangler.jsonc", "utf8"));
const environment = releaseEnvironment(process.argv.slice(2));
const target = releaseTarget(config, environment);
const result = spawnSync(
  process.execPath,
  [cli, "build", ...(environment ? ["--env", environment] : [])],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      // Use the same public values at build time and runtime. Empty CI variables
      // must not replace these with empty strings in Next.js browser/server code.
      ...target.vars,
      CLOUDFLARE_BUILD: "1",
      WRANGLER_LOG_PATH: path.resolve(".cache/wrangler/logs"),
    },
  },
);
if (result.status === 0)
  fs.writeFileSync(
    ".open-next/riway-release.json",
    JSON.stringify(releaseTargetManifest(target)) + "\n",
  );
process.exit(result.status ?? 1);
