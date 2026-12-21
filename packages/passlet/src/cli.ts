#!/usr/bin/env node
import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs as parseCliArgs, parseEnv } from "node:util";

import { parseSigningIdentity, unescapePem } from "./apple/signature";
import { WALLET_ERROR_CODES, WalletError } from "./errors";
import {
  inspectGoogleJwt,
  inspectPkpass,
  validateTemplateInput,
} from "./inspect";
import type { InspectedGoogleJwt, InspectedPkpass } from "./inspect";

interface DoctorCheck {
  detail: string;
  name: string;
  status: "ok" | "warn" | "error" | "skip";
}

const GOOGLE_SAVE_PREFIX = "https://pay.google.com/gp/v/save/";
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ParsedJsonFile {
  value: unknown;
}

function readJsonFile(filePath: string, label: string): ParsedJsonFile {
  let source: string;
  try {
    source = readFileSync(path.resolve(filePath), "utf-8");
  } catch (error) {
    throw new CliError(
      `Could not read ${label} "${filePath}": ${errorMessage(error)}`,
      2
    );
  }
  try {
    return { value: JSON.parse(source) };
  } catch (error) {
    throw new CliError(
      `Could not parse ${label} "${filePath}" as JSON: ${errorMessage(error)}`,
      2
    );
  }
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
  const isJwt =
    target.startsWith(GOOGLE_SAVE_PREFIX) ||
    (JWT_PATTERN.test(target) &&
      !target.toLowerCase().endsWith(".pkpass") &&
      !existsSync(target));

  if (isJwt) {
    const result = inspectGoogleJwt(target);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      formatGoogleReport(result);
    }
    return result.ok ? 0 : 1;
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(path.resolve(target)));
  } catch (error) {
    throw new CliError(
      `Could not read pass file "${target}": ${errorMessage(error)}`,
      2
    );
  }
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
  const parsedTemplate = readJsonFile(templateFile, "template");
  const parsedContent = contentFile
    ? readJsonFile(contentFile, "content")
    : undefined;
  const result = validateTemplateInput(
    parsedTemplate.value,
    parsedContent?.value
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

function resolveFileEnv(envPath = ".env"): Record<string, string | undefined> {
  if (!existsSync(envPath)) {
    return {};
  }
  return parseEnv(readFileSync(path.resolve(envPath), "utf-8"));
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
  if (envPath !== undefined && !existsSync(path.resolve(envPath))) {
    throw new CliError(`Env file not found: "${envPath}"`, 2);
  }
  let fileEnv: Record<string, string | undefined>;
  try {
    fileEnv = resolveFileEnv(envPath);
  } catch (error) {
    throw new CliError(
      `Could not read env file "${envPath ?? ".env"}": ${errorMessage(error)}`,
      2
    );
  }
  const env = (key: string) => {
    const proc = process.env[key];
    if (proc) {
      return proc;
    }
    return fileEnv[key] ?? "";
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
export async function runCli(argv: string[]): Promise<number> {
  let parsed: {
    positionals: string[];
    values: {
      content?: string;
      env?: string;
      help?: boolean;
      json?: boolean;
    };
  };
  try {
    parsed = parseCliArgs({
      args: argv,
      allowPositionals: true,
      options: {
        content: { type: "string" },
        env: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        json: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    printHelp();
    return 2;
  }

  const [command, arg] = parsed.positionals;
  const asJson = Boolean(parsed.values.json);

  try {
    if (!command || parsed.values.help) {
      printHelp();
      return 0;
    }
    if (command === "inspect") {
      return cmdInspect(arg, asJson);
    }
    if (command === "validate") {
      const contentFile =
        typeof parsed.values.content === "string"
          ? parsed.values.content
          : undefined;
      return cmdValidate(arg, contentFile, asJson);
    }
    if (command === "doctor") {
      const envFile =
        typeof parsed.values.env === "string" ? parsed.values.env : undefined;
      return await cmdDoctor(envFile, asJson);
    }
    if (command === "errors") {
      return cmdErrors(arg, asJson);
    }
    process.stderr.write(`Unknown command: ${command}\n`);
    printHelp();
    return 2;
  } catch (error) {
    const exitCode = error instanceof CliError ? error.exitCode : 1;
    const message = errorMessage(error);
    if (asJson) {
      process.stdout.write(
        `${JSON.stringify({ ok: false, error: message }, null, 2)}\n`
      );
    } else {
      process.stderr.write(`${message}\n`);
    }
    return exitCode;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await runCli(process.argv.slice(2));
}
