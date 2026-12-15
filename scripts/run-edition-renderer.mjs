#!/usr/bin/env node

import { execSync } from "node:child_process";

function parseArgs(argv) {
  let edition = "official";
  let mode = "build";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--edition") {
      edition = (argv[i + 1] || "").trim().toLowerCase();
      i += 1;
    } else if (arg === "--mode") {
      mode = (argv[i + 1] || "").trim().toLowerCase();
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (edition !== "official" && edition !== "agent") {
    throw new Error(`Invalid --edition "${edition}", expected official|agent`);
  }
  if (mode !== "dev" && mode !== "build") {
    throw new Error(`Invalid --mode "${mode}", expected dev|build`);
  }
  return { edition, mode };
}

const { edition, mode } = parseArgs(process.argv.slice(2));
const script = mode === "dev" ? "dev:renderer" : "build:renderer";

execSync(`pnpm run ${script}`, {
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_APP_EDITION: edition,
  },
});
