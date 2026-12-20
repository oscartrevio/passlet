import { spawnSync } from "node:child_process";
// Builds the published ESM entries, `.d.ts` declarations, and CLI binary with
// Bun's native bundler (`Bun.build` + `--dts`). Removes `.aot.ts` artifacts
// that are only used by `bun compile` consumers.
import { rmSync } from "node:fs";

const run = (args: string[]) => {
  // oxlint-disable-next-line sonarjs/no-os-command-from-path -- local build script invokes bun from PATH
  const result = spawnSync("bun", args, { stdio: "inherit" });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

rmSync("dist", { force: true, recursive: true });

run([
  "build",
  "src/index.ts",
  "src/inspect.ts",
  "src/testing.ts",
  "--outdir",
  "dist",
  "--target",
  "node",
  "--format",
  "esm",
  "--dts",
  "--no-minify",
]);

run([
  "build",
  "src/cli.ts",
  "--outdir",
  "dist",
  "--target",
  "node",
  "--format",
  "esm",
  "--no-minify",
]);

for (const name of ["index", "inspect", "testing"]) {
  rmSync(`dist/${name}.aot.ts`, { force: true });
}
