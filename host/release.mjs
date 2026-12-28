import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(
  readFileSync("src-tauri/tauri.conf.json", "utf8"),
);
if (execFileSync("git", ["status", "--porcelain"]).length) {
  console.error("请先提交要发布的改动，并保持工作区干净。");
  process.exit(1);
}
execFileSync("git", ["push", "origin", `HEAD:refs/tags/v${version}`], {
  stdio: "inherit",
});
