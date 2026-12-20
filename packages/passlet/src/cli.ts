#!/usr/bin/env node
import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseSigningIdentity, unescapePem } from "./apple/signature";
import { WALLET_ERROR_CODES, WalletError } from "./errors";
import {
  inspectGoogleJwt,
  inspectPkpass,
  validateTemplateInput,
} from "./inspect";
import type { InspectedGoogleJwt, InspectedPkpass } from "./inspect";
import type { PassContent } from "./schema/content";
import type { TemplateConfig } from "./schema/template";

interface DoctorCheck {
  detail: string;
  name: string;
  status: "ok" | "warn" | "error" | "skip";
}

function parseArgs(argv: string[]) {
  const flags = new Set<string>();
  const positionals: string[] = [];
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === "--json" || arg === "--help" || arg === "-h") {
      flags.add(arg);
    } else if (arg === "--env" || arg === "--content") {
      const next = argv[i + 1];
      if (next) {
        values.set(arg, next);
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals, values };
}

const ENV_KEY_RE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

interface ParsedEnvEntry {
  key?: string;
  next: number;
  value?: string;
}

function parseEnvEntry(text: string, start: number): ParsedEnvEntry {
  const lineEnd = text.indexOf("\n", start);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const nextLine = lineEnd === -1 ? text.length : lineEnd + 1;
  const trimmed = text.slice(start, end).trimStart();
  const match = ENV_KEY_RE.exec(trimmed);
  if (!match || trimmed.startsWith("#")) {
    return { next: nextLine };
  }
  const [, key] = match;
  let valStart = text.indexOf("=", start) + 1;
  while (
    valStart < text.length &&
    (text[valStart] === " " || text[valStart] === "\t")
  ) {
    valStart++;
  }
  const quote = text[valStart];
  if (quote === '"' || quote === "'") {
    const closeIdx = text.indexOf(quote, valStart + 1);
    if (closeIdx !== -1) {
      const afterClose = text.indexOf("\n", closeIdx + 1);
      return {
        key,
        next: afterClose === -1 ? text.length : afterClose + 1,
        value: text.slice(valStart + 1, closeIdx),
      };
    }
  }
  const rawVal = text.slice(valStart, end);
  const commentIdx = rawVal.indexOf("#");
  return {
    key,
    next: nextLine,
    value: (commentIdx === -1 ? rawVal : rawVal.slice(0, commentIdx)).trim(),
  };
}

function loadEnvFile(filePath: string): Map<string, string> {
  const out = new Map<string, string>();
  const text = readFileSync(filePath, "utf-8");
  let index = 0;
  while (index < text.length) {
    const entry = parseEnvEntry(text, index);
    if (entry.key !== undefined && entry.value !== undefined) {
      out.set(entry.key, entry.value);
    }
    index = entry.next;
  }
  return out;
}

function printHelp(): void {
  process.stdout
    .write(`passlet — inspect passes, verify credentials, and validate templates

Usage:
  passlet inspect <file.pkpass | jwt | save-url> [--json]
  passlet validate <template.json> [--content <content.json>] [--json]
  passlet doctor [--env <path>] [--json]
  passlet errors [CODE] [--json]
`);
}

function printIssues(
  issues: readonly { code: string; message: string; severity: string }[]
): void {
  for (const issue of issues) {
    process.stdout.write(
      `  [${issue.severity}] ${issue.code}: ${issue.message}\n`
    );
  }
}

function displayScalar(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return "-";
}

function formatGoogleReport(result: InspectedGoogleJwt): void {
  const count = result.issues.length;
  process.stdout.write(
    `${result.ok ? "✓" : "✗"} Google Wallet save JWT (${count} issue${count === 1 ? "" : "s"})\n`
  );
  if (result.payload) {
    const walletPayload = result.payload.payload;
    const objects =
      typeof walletPayload === "object" && walletPayload !== null
        ? Object.keys(walletPayload).join(", ")
        : "";
    process.stdout.write(`  iss: ${displayScalar(result.payload.iss)}\n`);
    process.stdout.write(`  objects: ${objects || "none"}\n`);
  }
  printIssues(result.issues);
}

function formatPkpassReport(target: string, result: InspectedPkpass): void {
  process.stdout.write(
    `${result.ok ? "✓" : "✗"} ${target} (${result.sizeBytes} bytes, ${result.files.length} files)\n`
  );
  if (result.passJson) {
    process.stdout.write(
      `  passTypeIdentifier: ${displayScalar(result.passJson.passTypeIdentifier)}\n`
    );
    process.stdout.write(
      `  teamIdentifier:     ${displayScalar(result.passJson.teamIdentifier)}\n`
    );
    process.stdout.write(
      `  serialNumber:       ${displayScalar(result.passJson.serialNumber)}\n`
    );
  }
  if (result.signature) {
    const { valid, digestAlgorithm, chainValid, signer } = result.signature;
    process.stdout.write(
      `  signature:          ${valid ? "valid" : "INVALID"} (${digestAlgorithm}, chain ${chainValid ? "ok" : "incomplete"})\n`
    );
    if (signer) {
      process.stdout.write(
        `  signer validTo:     ${signer.validTo}${signer.expired ? " (EXPIRED)" : ""}\n`
      );
    }
  }
  for (const file of result.files) {
    const dims = file.png ? ` (${file.png.width}x${file.png.height})` : "";
    process.stdout.write(`  file: ${file.name} — ${file.bytes} B${dims}\n`);
  }
  printIssues(result.issues);
}

function cmdInspect(target: string | undefined, asJson: boolean): number {
  if (!target) {
    process.stderr.write(
      "Usage: passlet inspect <file.pkpass | jwt | save-url> [--json]\n"
    );
    return 2;
  }
  const firstDot = target.indexOf(".");
  const secondDot = firstDot === -1 ? -1 : target.indexOf(".", firstDot + 1);
  const thirdDot = secondDot === -1 ? -1 : target.indexOf(".", secondDot + 1);
  const looksLikeJwt = secondDot !== -1 && thirdDot === -1;
  const isJwt =
    target.startsWith("https://pay.google.com/gp/v/save/") ||
    (!existsSync(target) && looksLikeJwt);

  if (isJwt) {
    const result = inspectGoogleJwt(target);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      formatGoogleReport(result);
    }
    return result.ok ? 0 : 1;
  }

  const bytes = new Uint8Array(readFileSync(path.resolve(target)));
  const result = inspectPkpass(bytes);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    formatPkpassReport(target, result);
  }
  return result.ok ? 0 : 1;
}

function cmdValidate(
  templateFile: string | undefined,
  contentFile: string | undefined,
  asJson: boolean
): number {
  if (!templateFile) {
    process.stderr.write(
      "Usage: passlet validate <template.json> [--content <content.json>] [--json]\n"
    );
    return 2;
  }
  const parsedTemplate: unknown = JSON.parse(
    readFileSync(path.resolve(templateFile), "utf-8")
  );
  const parsedContent: unknown = contentFile
    ? JSON.parse(readFileSync(path.resolve(contentFile), "utf-8"))
    : undefined;
  // SAFETY: `validateTemplateInput` runs passlet's full runtime schema validator on untrusted JSON.
  const result = validateTemplateInput(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated immediately by validateTemplateInput
    parsedTemplate as TemplateConfig,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated immediately by validateTemplateInput
    parsedContent as PassContent | undefined
  );
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    const contentSuffix = result.content
      ? ` + content "${result.content.serialNumber}"`
      : "";
    process.stdout.write(
      `✓ Valid ${result.template.type} template "${result.template.id}"${contentSuffix}\n`
    );
  } else {
    process.stdout.write(`✗ ${result.code}: ${result.message}\n`);
    for (const issue of result.issues) {
      process.stdout.write(
        `  - ${issue.path.join(".") || "<root>"}: ${issue.message}\n`
      );
    }
  }
  return result.ok ? 0 : 1;
}

function resolveFileEnv(envPath: string | undefined): Map<string, string> {
  if (envPath && existsSync(envPath)) {
    return loadEnvFile(path.resolve(envPath));
  }
  if (!envPath && existsSync(".env")) {
    return loadEnvFile(path.resolve(".env"));
  }
  return new Map();
}

function checkAppleEnv(env: (key: string) => string): DoctorCheck {
  const signerCert = env("APPLE_SIGNER_CERT");
  const signerKey = env("APPLE_SIGNER_KEY");
  const wwdr = env("APPLE_WWDR");
  const passTypeIdentifier = env("APPLE_PASS_TYPE_IDENTIFIER");
  const teamId = env("APPLE_TEAM_ID");
  const fields = [signerCert, signerKey, wwdr, passTypeIdentifier, teamId];
  if (fields.every((value) => !value)) {
    return {
      name: "apple.env",
      status: "skip",
      detail: "No APPLE_* variables found.",
    };
  }
  if (fields.some((value) => !value)) {
    return {
      name: "apple.env",
      status: "error",
      detail:
        "Incomplete Apple credentials: set APPLE_PASS_TYPE_IDENTIFIER, APPLE_TEAM_ID, APPLE_SIGNER_CERT, APPLE_SIGNER_KEY, and APPLE_WWDR.",
    };
  }
  try {
    parseSigningIdentity({
      passTypeIdentifier,
      teamId,
      signerCert,
      signerKey,
      wwdr,
    });
    const cert = new X509Certificate(unescapePem(signerCert));
    const daysLeft = Math.floor(
      (Date.parse(cert.validTo) - Date.now()) / 86_400_000
    );
    let status: DoctorCheck["status"] = "ok";
    if (daysLeft < 0) {
      status = "error";
    } else if (daysLeft < 30) {
      status = "warn";
    }
    return {
      name: "apple.signing",
      status,
      detail:
        daysLeft < 0
          ? `Signer certificate expired on ${cert.validTo}.`
          : `Certificate, key, WWDR, Pass Type ID and Team ID match (expires in ${daysLeft} days on ${cert.validTo}).`,
    };
  } catch (error) {
    return {
      name: "apple.signing",
      status: "error",
      detail:
        error instanceof WalletError
          ? `${error.code}: ${error.message} — ${error.fix}`
          : String(error),
    };
  }
}

function checkGoogleEnv(env: (key: string) => string): DoctorCheck {
  const issuer = env("GOOGLE_ISSUER_ID");
  const email = env("GOOGLE_CLIENT_EMAIL");
  const keyPem = env("GOOGLE_PRIVATE_KEY");
  if (!(issuer || email || keyPem)) {
    return {
      name: "google.env",
      status: "skip",
      detail: "No GOOGLE_* variables found.",
    };
  }
  if (!(issuer && email && keyPem)) {
    return {
      name: "google.env",
      status: "error",
      detail:
        "Incomplete Google credentials: set GOOGLE_ISSUER_ID, GOOGLE_CLIENT_EMAIL, and GOOGLE_PRIVATE_KEY.",
    };
  }
  try {
    const key = createPrivateKey({ key: unescapePem(keyPem), format: "pem" });
    if (key.asymmetricKeyType !== "rsa") {
      throw new Error(`Expected RSA key, got ${key.asymmetricKeyType}`);
    }
    return {
      name: "google.key",
      status: "ok",
      detail: `Valid RSA service-account key for ${email} (issuer ${issuer}).`,
    };
  } catch (error) {
    return {
      name: "google.key",
      status: "error",
      detail: `GOOGLE_PRIVATE_KEY could not be parsed as RSA PEM: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function checkGoogleLogo(logoUrl: string): Promise<DoctorCheck> {
  try {
    const res = await fetch(logoUrl, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    const type = res.headers.get("content-type") ?? "";
    const typeLabel = type ? ` (${type})` : "";
    return {
      name: "google.logo",
      status: res.ok && type.startsWith("image/") ? "ok" : "warn",
      detail: `${logoUrl} answered HTTP ${res.status}${typeLabel}.`,
    };
  } catch (error) {
    return {
      name: "google.logo",
      status: "error",
      detail: `Could not reach GOOGLE_LOGO_URL (${logoUrl}): ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function cmdDoctor(
  envPath: string | undefined,
  asJson: boolean
): Promise<number> {
  const fileEnv = resolveFileEnv(envPath);
  const env = (key: string) => {
    const proc = process.env[key];
    if (proc) {
      return proc;
    }
    return fileEnv.get(key) ?? "";
  };
  const checks: DoctorCheck[] = [checkAppleEnv(env), checkGoogleEnv(env)];
  const googleLogo = env("GOOGLE_LOGO_URL");
  if (googleLogo) {
    checks.push(await checkGoogleLogo(googleLogo));
  }

  const ok = !checks.some((c) => c.status === "error");
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ ok, checks }, null, 2)}\n`);
  } else {
    const icon: Record<DoctorCheck["status"], string> = {
      ok: "✓",
      warn: "!",
      error: "✗",
      skip: "–",
    };
    for (const check of checks) {
      process.stdout.write(
        `${icon[check.status]} ${check.name}: ${check.detail}\n`
      );
    }
  }
  return ok ? 0 : 1;
}

function isWalletErrorCode(
  code: string
): code is keyof typeof WALLET_ERROR_CODES {
  return Object.hasOwn(WALLET_ERROR_CODES, code);
}

function cmdErrors(code: string | undefined, asJson: boolean): number {
  if (code) {
    if (!isWalletErrorCode(code)) {
      process.stderr.write(`Unknown error code: ${code}\n`);
      return 1;
    }
    const def = WALLET_ERROR_CODES[code];
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ code, ...def }, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${code} (HTTP ${def.status})\n  message: ${def.message}\n  why:     ${def.why}\n  fix:     ${def.fix}\n`
      );
    }
    return 0;
  }
  if (asJson) {
    process.stdout.write(`${JSON.stringify(WALLET_ERROR_CODES, null, 2)}\n`);
  } else {
    for (const [k, def] of Object.entries(WALLET_ERROR_CODES)) {
      process.stdout.write(`${k} (${def.status}) — ${def.message}\n`);
    }
  }
  return 0;
}

/** Runs the passlet CLI with the given arguments and returns its exit code. */
export function runCli(argv: string[]): Promise<number> {
  const { flags, positionals, values } = parseArgs(argv);
  const [command, arg] = positionals;
  const asJson = flags.has("--json");

  if (!command || flags.has("--help") || flags.has("-h")) {
    printHelp();
    return Promise.resolve(0);
  }
  if (command === "inspect") {
    return Promise.resolve(cmdInspect(arg, asJson));
  }
  if (command === "validate") {
    return Promise.resolve(cmdValidate(arg, values.get("--content"), asJson));
  }
  if (command === "doctor") {
    return cmdDoctor(values.get("--env"), asJson);
  }
  if (command === "errors") {
    return Promise.resolve(cmdErrors(arg, asJson));
  }
  process.stderr.write(`Unknown command: ${command}\n`);
  printHelp();
  return Promise.resolve(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await runCli(process.argv.slice(2));
}
