import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { runCli as execCli } from "../../src/cli";
import { field, Wallet } from "../../src/index";
import { createTestAppleCredentials, TEST_PNG } from "../../src/testing";

async function runCli(args: string[], env?: Record<string, string>) {
  const out: string[] = [];
  const err: string[] = [];
  const stdoutSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
  const stderrSpy = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk: string | Uint8Array) => {
      err.push(String(chunk));
      return true;
    });
  const prev = new Map<string, string | undefined>();
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      prev.set(k, process.env[k]);
      process.env[k] = v;
    }
  }
  try {
    const status = await execCli(args);
    return { status, stdout: out.join(""), stderr: err.join("") };
  } finally {
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
    for (const [k, v] of prev) {
      if (v === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = v;
      }
    }
  }
}

describe("passlet CLI", () => {
  it("inspects a signed .pkpass file and outputs structured JSON", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "passlet-cli-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const apple = createTestAppleCredentials();
    const wallet = new Wallet({ apple });
    const { apple: bytes } = await wallet
      .loyalty({
        id: "cli-test",
        name: "CLI Rewards",
        apple: { icon: { base: TEST_PNG, retina: TEST_PNG } },
        fields: [field.primary("points", "Points", "50")],
      })
      .create({ serialNumber: "cli-001" });

    const pkpassPath = path.join(dir, "cli-001.pkpass");
    writeFileSync(pkpassPath, bytes as Uint8Array);

    const res = await runCli(["inspect", pkpassPath, "--json"]);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      passJson: { serialNumber: string };
      signature: { valid: boolean };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.passJson.serialNumber).toBe("cli-001");
    expect(parsed.signature.valid).toBe(true);
  });

  it("validates template + content JSON files and reports schema issues", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "passlet-cli-val-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const goodPath = path.join(dir, "good.json");
    writeFileSync(
      goodPath,
      JSON.stringify({ type: "generic", id: "ok", name: "OK" })
    );
    const ok = await runCli(["validate", goodPath, "--json"]);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({ ok: true });

    const badPath = path.join(dir, "bad.json");
    writeFileSync(
      badPath,
      JSON.stringify({ type: "generic", id: "", name: "Bad", color: "nope" })
    );
    const bad = await runCli(["validate", badPath, "--json"]);
    expect(bad.status).toBe(1);
    expect(JSON.parse(bad.stdout)).toMatchObject({
      ok: false,
      code: "PASS_CONFIG_INVALID",
    });
  });

  it("doctor verifies credentials from --env and flags mismatched certs", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "passlet-cli-doc-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const apple = createTestAppleCredentials({
      passTypeIdentifier: "pass.com.cli.test",
      teamId: "CLITEAM123",
    });
    const envFile = path.join(dir, ".env");
    writeFileSync(
      envFile,
      [
        `APPLE_PASS_TYPE_IDENTIFIER="${apple.passTypeIdentifier}"`,
        `APPLE_TEAM_ID="${apple.teamId}"`,
        `APPLE_SIGNER_CERT="${apple.signerCert.replaceAll("\n", "\\n")}"`,
        `APPLE_SIGNER_KEY="${apple.signerKey.replaceAll("\n", "\\n")}"`,
        `APPLE_WWDR="${apple.wwdr.replaceAll("\n", "\\n")}"`,
      ].join("\n")
    );

    const res = await runCli(["doctor", "--env", envFile, "--json"], {
      APPLE_SIGNER_CERT: "",
      APPLE_SIGNER_KEY: "",
      APPLE_WWDR: "",
      APPLE_PASS_TYPE_IDENTIFIER: "",
      APPLE_TEAM_ID: "",
      GOOGLE_ISSUER_ID: "",
      GOOGLE_CLIENT_EMAIL: "",
      GOOGLE_PRIVATE_KEY: "",
      GOOGLE_LOGO_URL: "",
    });
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout) as {
      checks: { name: string; status: string }[];
      ok: boolean;
    };
    expect(report.ok).toBe(true);
    expect(report.checks).toContainEqual(
      expect.objectContaining({ name: "apple.signing", status: "ok" })
    );
  });

  it("errors command prints error catalog entries", async () => {
    const res = await runCli(["errors", "APPLE_MISSING_ICON", "--json"]);
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({
      code: "APPLE_MISSING_ICON",
      status: 400,
    });
  });

  it("returns exit code 2 for unknown CLI flags", async () => {
    const res = await runCli(["doctor", "--unknown-flag"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("--unknown-flag");
  });

  it("reports a missing explicit --env file with a non-zero exit", async () => {
    const missingEnv = path.join(tmpdir(), `passlet-missing-${Date.now()}.env`);
    const res = await runCli(["doctor", "--env", missingEnv, "--json"]);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout) as { error?: string; ok: boolean };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain(missingEnv);
  });

  it("treats a missing .pkpass path as a file error rather than a Google JWT", async () => {
    const res = await runCli(["inspect", "./missing.pkpass", "--json"]);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      error?: string;
      ok: boolean;
      saveUrl?: string;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("./missing.pkpass");
    expect(parsed.saveUrl).toBeUndefined();
  });

  it("validate reports invalid JSON with a structured error when --json is passed", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "passlet-cli-json-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const invalidJson = path.join(dir, "invalid.json");
    writeFileSync(invalidJson, "{ not valid json");
    const res = await runCli(["validate", invalidJson, "--json"]);
    expect(res.status).not.toBe(0);
    const parsed = JSON.parse(res.stdout) as { error?: string; ok: boolean };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("invalid.json");
  });

  it("inspect reports a missing file to stderr without --json", async () => {
    const res = await runCli(["inspect", "./missing.pkpass"]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("./missing.pkpass");
    expect(res.stdout).toBe("");
  });
});
