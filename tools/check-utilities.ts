import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const paths = execFileSync(
  "git",
  [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "packages/ui",
    "apps/web",
  ],
  { encoding: "utf8" },
).split("\0");

const arbitrary =
  /(?:[-/@]\[|[-/]\((?:[\w-]+:)?--|\[--|(?:^|[\s:!"'`])\[\S+\]:|\[[-\w]+:[^\s\]]+\])/;

for (const path of paths) {
  if (!/\.(?:[cm]?[jt]sx?|css|html|mdx)$/.test(path)) continue;

  const lines = (await readFile(path, "utf8")).split("\n");

  for (const [index, line] of lines.entries()) {
    if (!arbitrary.test(line)) continue;

    console.error(
      `${path}:${index + 1}: Use a named Tailwind utility instead of an arbitrary value.`,
    );
    process.exitCode = 1;
  }
}
