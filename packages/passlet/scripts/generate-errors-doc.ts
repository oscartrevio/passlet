// Generates docs/errors.md from WALLET_ERROR_CODES so the documented error
// catalog never drifts from packages/passlet/src/errors.ts.
// Run with `--check` in CI to fail on drift.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WALLET_ERROR_CODES } from "../src/errors.ts";

const OUTPUT = fileURLToPath(
  new URL("../../../docs/errors.md", import.meta.url)
);
const checkOnly = process.argv.includes("--check");

function render(): string {
  const entries = Object.entries(WALLET_ERROR_CODES);
  const rows = entries
    .map(
      ([code, def]) => `| \`${code}\` | \`${def.status}\` | ${def.message} |`
    )
    .join("\n");

  const sections = entries
    .map(
      ([code, def]) => `### \`${code}\`

- **Default status:** \`${def.status}\`
- **Message:** ${def.message}
- **Why:** ${def.why}
- **Fix:** ${def.fix}`
    )
    .join("\n\n");

  return `<!-- Auto-generated from packages/passlet/src/errors.ts by bun --filter passlet generate-docs. Do not edit by hand. -->

# Errors

Every expected failure from \`new Wallet()\`, template factories, \`create()\`, \`createBundle()\`, \`update()\`, \`publish()\`, \`expire()\`, and \`sendMessage()\` throws a \`WalletError\`.

Branch on \`error.code\`, never on \`error.message\`.

\`\`\`ts
import { WalletError } from "passlet";

try {
  const pass = await rewards.create({ serialNumber: "member-123" });
} catch (error) {
  if (error instanceof WalletError) {
    // error.code       — stable machine-readable code (see catalog below)
    // error.status     — upstream HTTP status when available, else catalog default
    // error.why        — what went wrong
    // error.fix        — what to change
    // error.issues     — every failing field path for *_CONFIG_INVALID
    // error.retryAfter — Retry-After delay in seconds from Google, when present
    // error.results    — { apple, google } PromiseSettledResult when both wallets are configured
  }
}
\`\`\`

Never forward \`error.cause\`, signing keys, pass files, or JWTs to public logs or HTTP responses.

## Summary

| Code | Default HTTP status | Message |
| --- | --- | --- |
${rows}

## Catalog

${sections}
`;
}

const next = render();

if (checkOnly) {
  let current = "";
  try {
    current = readFileSync(OUTPUT, "utf-8");
  } catch {
    // Missing file counts as drift.
  }
  if (current === next) {
    process.stdout.write("✓ docs/errors.md is up to date\n");
  } else {
    process.stderr.write(
      "docs/errors.md is out of date with packages/passlet/src/errors.ts.\nRun: bun --filter passlet generate-docs\n"
    );
    process.exitCode = 1;
  }
} else {
  mkdirSync(path.dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, next, "utf-8");
  process.stdout.write(
    `Wrote ${OUTPUT} (${Object.keys(WALLET_ERROR_CODES).length} error codes)\n`
  );
}
