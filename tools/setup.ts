import { spawnSync } from "node:child_process";
import { join } from "node:path";

import manifest from "../package.json" with { type: "json" };

const MINIMUM_NODE = ">=22.12.0";

const CONTRACT_TOOLS = [
  { command: "cargo", source: "https://rustup.rs" },
  {
    command: "stellar",
    source:
      "https://github.com/stellar/stellar-cli/releases/tag/v30.0.1 (Stellar CLI 30.0.1)",
  },
];

const root = join(import.meta.dirname, "..");

const fail = (problem: string): never => {
  process.stderr.write(`setup: ${problem}\n`);
  process.exit(1);
};

const report = (progress: string) =>
  process.stdout.write(`setup: ${progress}\n`);

const run = (...command: ReadonlyArray<string>) => {
  const { status } = spawnSync("bun", command, { cwd: root, stdio: "inherit" });

  if (status !== 0) fail(`\`bun ${command.join(" ")}\` failed.`);
};

const version = (command: string) => {
  const { status, stdout } = spawnSync(command, ["--version"], {
    encoding: "utf8",
  });

  return status === 0 ? stdout.trim() : undefined;
};

const checkRuntimes = () => {
  if (!Bun.semver.satisfies(Bun.version, manifest.engines.bun)) {
    fail(`Bun ${manifest.engines.bun} is required; this is ${Bun.version}.`);
  }

  const node = version("node");

  if (!node || !Bun.semver.satisfies(node.replace("v", ""), MINIMUM_NODE)) {
    fail(`Node ${MINIMUM_NODE} is required; found ${node ?? "none"}.`);
  }

  for (const { command, source } of CONTRACT_TOOLS) {
    if (!version(command)) {
      report(
        `warning: ${command} is missing, so the contracts cannot build or run their tests. Install it from ${source}.`,
      );
    }
  }
};

checkRuntimes();

run("install");

run("run", "--cwd", "packages/relayer", "provision");

report("done. Start the app, the indexer and the keeper with `bun run dev`.");
