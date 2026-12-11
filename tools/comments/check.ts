import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseSync } from "oxc-parser";

const exemptPrefixes = ["tools/oxlint/anti-slop/", ".agents/", ".claude/"];

const filenames = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
).split("\0");

const isCheckedSource = (filename: string) =>
  /\.[cm]?[jt]sx?$/.test(filename) &&
  !exemptPrefixes.some((prefix) => filename.startsWith(prefix));

for (const filename of new Set(filenames.filter(isCheckedSource))) {
  const source = await readFile(filename, "utf8");
  const parsed = parseSync(filename, source);

  for (const comment of parsed.comments) {
    if (source.startsWith("#!", comment.start)) continue;

    const line = source.slice(0, comment.start).split("\n").length;

    console.error(`${filename}:${line}: Code comments are forbidden.`);
    process.exitCode = 1;
  }
}
