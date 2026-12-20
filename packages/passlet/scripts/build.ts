// Builds the published ESM entries, `.d.ts` declarations, and CLI binary with
// Bun's native bundler (`bun build --dts` on Bun 1.5+, falling back to `tsc`
// declaration emit on Bun 1.4 containers such as Vercel's build image).
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const run = (command: string, args: string[]) => {
  // oxlint-disable-next-line sonarjs/no-os-command-from-path -- local build script invokes bun/tsc from PATH
  const result = spawnSync(command, args, { stdio: "inherit" });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

rmSync("dist", { force: true, recursive: true });

run("bun", [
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

run("bun", [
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

// Bun 1.4 silently ignores `--dts`; emit declarations via tsc when missing.
if (!existsSync("dist/index.d.ts")) {
  run("bun", [
    "x",
    "tsc",
    "--ignoreConfig",
    "--emitDeclarationOnly",
    "--declaration",
    "--rootDir",
    "src",
    "--outDir",
    "dist",
    "--moduleResolution",
    "bundler",
    "--module",
    "ESNext",
    "--target",
    "ESNext",
    "--strict",
    "--noUncheckedIndexedAccess",
    "--skipLibCheck",
    "--verbatimModuleSyntax",
    "--isolatedModules",
    "--lib",
    "ESNext,DOM",
    "--types",
    "node",
    "src/index.ts",
    "src/inspect.ts",
    "src/testing.ts",
  ]);
}

for (const name of ["index", "inspect", "testing"]) {
  rmSync(`dist/${name}.aot.ts`, { force: true });
}
