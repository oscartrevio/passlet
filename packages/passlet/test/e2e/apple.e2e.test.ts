// Signs every fixture with the real pass type certificate from .env and checks
// what a device would: the signature verifies, the signer chains to the
// supplied WWDR certificate and pass.json carries the certificate's
// identifiers. Skips cleanly when APPLE_SIGNER_CERT is absent.
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import JSZip from "jszip";
import { beforeAll, describe, expect, it, onTestFinished } from "vitest";

import { field, Wallet } from "../../src/index";
import type { WalletConfig } from "../../src/index";
import { inspectPkpass } from "../../src/inspect";
import { createMemoryRegistrations, TEST_PNG } from "../../src/testing";
import { expectSignedBy, parseSignature, readPkpass } from "../support/apple";
import { FIXTURES, walletTemplate } from "../support/fixtures";
import type { FixtureName } from "../support/fixtures";

const OUT_DIR = fileURLToPath(new URL("out/", import.meta.url));
const NAMES = Object.keys(FIXTURES) as FixtureName[];

const APPLE_ROOT_CA_URL =
  "https://www.apple.com/appleca/AppleIncRootCertificate.cer";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

// Node renders the subject one `SHORTNAME=value` per line; Apple puts the pass
// type identifier in UID and the team in OU.
function subjectField(cert: X509Certificate, name: "OU" | "UID"): string {
  for (const line of cert.subject.split("\n")) {
    const separator = line.indexOf("=");
    if (line.slice(0, separator) === name) {
      return line.slice(separator + 1);
    }
  }
  throw new Error(`signer certificate subject has no ${name} attribute`);
}

describe.skipIf(!process.env.APPLE_SIGNER_CERT)(
  "Apple Wallet with real signing credentials",
  () => {
    let credentials: WalletConfig;
    let signerCertPem: string;
    let signerCert: X509Certificate;
    let wwdrCert: X509Certificate;

    beforeAll(() => {
      signerCertPem = requireEnv("APPLE_SIGNER_CERT");
      const wwdr = requireEnv("APPLE_WWDR");
      credentials = {
        apple: {
          passTypeIdentifier: requireEnv("APPLE_PASS_TYPE_IDENTIFIER"),
          teamId: requireEnv("APPLE_TEAM_ID"),
          signerCert: signerCertPem,
          signerKey: requireEnv("APPLE_SIGNER_KEY"),
          wwdr,
        },
      };
      signerCert = new X509Certificate(signerCertPem);
      wwdrCert = new X509Certificate(wwdr);
      mkdirSync(OUT_DIR, { recursive: true });
      console.log(`.pkpass files written to ${OUT_DIR}`);
    });

    it("signer certificate is issued by the supplied WWDR and is still valid", () => {
      // checkIssued compares names; verify checks the signature, so a
      // WWDR from the wrong generation fails either way.
      expect(signerCert.checkIssued(wwdrCert)).toBe(true);
      expect(signerCert.verify(wwdrCert.publicKey)).toBe(true);
      expect(new Date(signerCert.validTo).getTime()).toBeGreaterThan(
        Date.now()
      );
    });

    it.each(NAMES)(
      "%s: issues a .pkpass whose signature and identifiers match the certificate",
      async (name) => {
        const { pass, create } = FIXTURES[name];
        const issued = await walletTemplate(
          new Wallet(credentials),
          pass
        ).create({
          ...create,
          serialNumber: `e2e-${create.serialNumber}`,
        });
        const bytes = issued.apple;
        if (!bytes) {
          throw new Error("no Apple pass was issued");
        }
        writeFileSync(`${OUT_DIR}${name}.pkpass`, bytes);

        const { passJson, signature } = await readPkpass(bytes);
        expectSignedBy(parseSignature(signature), {
          signerCert: signerCertPem,
          wwdr: requireEnv("APPLE_WWDR"),
        });
        expect(passJson).toMatchObject({
          passTypeIdentifier: subjectField(signerCert, "UID"),
          teamIdentifier: subjectField(signerCert, "OU"),
        });
        // Also verify through the public passlet/inspect oracle.
        const inspected = inspectPkpass(bytes);
        expect(inspected.ok).toBe(true);
        expect(inspected.issues.filter((i) => i.severity === "error")).toEqual(
          []
        );
      }
    );

    it("issues a Poster Generic Pass with artwork and Featured Actions that passes inspectPkpass", async () => {
      const wallet = new Wallet(credentials);
      const card = wallet.generic({
        id: "e2e-poster-generic",
        name: "Museum Poster",
        color: "#1c1917",
        apple: {
          poster: true,
          icon: { base: TEST_PNG, retina: TEST_PNG },
          artwork: TEST_PNG,
          primaryLogo: TEST_PNG,
          featuredActions: [
            {
              identifier: "benefits",
              type: "membershipBenefits",
              url: "https://example.com/benefits",
            },
          ],
        },
        fields: [
          field.header("memberNo", "Guest No.", "102035"),
          field.primary("memberName", "Name", "Ada Lovelace"),
          field.footer("tier", "Tier", "Family Pass"),
          field.additionalInfo("hours", "Hours", "10am-5pm"),
          field.back("terms", "Terms", "Demo poster pass."),
        ],
      });
      const { apple: bytes } = await card.create({
        serialNumber: "e2e-poster-001",
        barcode: { format: "QR", value: "POSTER-001" },
      });
      if (!bytes) {
        throw new Error("no Apple poster pass was issued");
      }
      writeFileSync(`${OUT_DIR}poster-generic.pkpass`, bytes);
      const inspected = inspectPkpass(bytes);
      expect(inspected.ok).toBe(true);
      expect(inspected.passJson).toMatchObject({
        posterGeneric: {
          footerFields: [expect.objectContaining({ key: "tier" })],
          additionalInfoFields: [expect.objectContaining({ key: "hours" })],
        },
      });
    });

    it("runs the full Apple web service device lifecycle with real signing credentials", async () => {
      const registrations = createMemoryRegistrations();
      const secret = "e2e-web-service-secret-at-least-32-chars";
      const serialNumber = "e2e-ws-001";
      const deviceId = "device-e2e-1";
      const pushToken = "0123456789abcdef0123456789abcdef";
      let points = "100";
      let updatedAt = new Date(Date.now() - 5000);
      const { apple } = credentials;
      if (!apple) {
        throw new Error("Apple credentials are not configured");
      }

      const wallet = new Wallet({
        apple: {
          ...apple,
          webService: {
            url: "https://example.com/api/wallet",
            secret,
            registrations,
          },
        },
        load(serial) {
          if (serial !== serialNumber) {
            return null;
          }
          return {
            template: card,
            content: { serialNumber, values: { points } },
            updatedAt,
          };
        },
      });
      const card = wallet.loyalty({
        id: "e2e-ws-loyalty",
        name: "Web Service Rewards",
        apple: { icon: { base: TEST_PNG, retina: TEST_PNG } },
        fields: [
          field.primary("points", "Points", {
            changeMessage: "Points updated to %@",
          }),
        ],
      });

      const initial = await card.create({
        serialNumber,
        values: { points },
      });
      const initialInspected = inspectPkpass(initial.apple as Uint8Array);
      expect(initialInspected.ok).toBe(true);
      const authToken = String(initialInspected.passJson?.authenticationToken);
      expect(authToken.length).toBeGreaterThanOrEqual(16);

      const passType = credentials.apple?.passTypeIdentifier ?? "";
      const base = "https://example.com/api/wallet/v1";

      // 1. Register device
      const regRes = await wallet.handler(
        new Request(
          `${base}/devices/${deviceId}/registrations/${passType}/${serialNumber}`,
          {
            method: "POST",
            headers: {
              authorization: `ApplePass ${authToken}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ pushToken }),
          }
        )
      );
      expect(regRes.status).toBe(201);

      // 2. Update pass state and list updatable passes
      points = "250";
      updatedAt = new Date(Date.now() - 2000);
      const listRes = await wallet.handler(
        new Request(
          `${base}/devices/${deviceId}/registrations/${passType}?passesUpdatedSince=0`
        )
      );
      expect(listRes.status).toBe(200);
      expect(await listRes.json()).toMatchObject({
        serialNumbers: [serialNumber],
      });

      // 3. Download updated signed pass and verify signature + new value
      const getRes = await wallet.handler(
        new Request(`${base}/passes/${passType}/${serialNumber}`, {
          headers: { authorization: `ApplePass ${authToken}` },
        })
      );
      expect(getRes.status).toBe(200);
      const updatedBytes = new Uint8Array(await getRes.arrayBuffer());
      const updatedInspected = inspectPkpass(updatedBytes);
      expect(updatedInspected.ok).toBe(true);
      expect(updatedInspected.passJson).toMatchObject({
        storeCard: {
          primaryFields: [
            expect.objectContaining({ key: "points", value: "250" }),
          ],
        },
      });

      // 4. Unregister device
      const delRes = await wallet.handler(
        new Request(
          `${base}/devices/${deviceId}/registrations/${passType}/${serialNumber}`,
          {
            method: "DELETE",
            headers: { authorization: `ApplePass ${authToken}` },
          }
        )
      );
      expect(delRes.status).toBe(200);
      expect(registrations.rows()).toEqual([]);
    });

    // openssl, not passlet's own parser, checks each inner pass the way
    // Wallet does: the detached CMS signature over manifest.json chains
    // through the WWDR to Apple's root.
    it("issues a two-pass .pkpasses whose inner passes verify with openssl against Apple Root CA", async () => {
      const response = await fetch(APPLE_ROOT_CA_URL);
      expect(response.ok).toBe(true);
      const root = new X509Certificate(
        new Uint8Array(await response.arrayBuffer())
      );
      const dir = mkdtempSync(path.join(tmpdir(), "passlet-bundle-"));
      onTestFinished(() => {
        rmSync(dir, { recursive: true, force: true });
      });
      writeFileSync(path.join(dir, "root.pem"), root.toString());
      writeFileSync(path.join(dir, "wwdr.pem"), requireEnv("APPLE_WWDR"));

      const wallet = new Wallet(credentials);
      const { apple: bytes } = await wallet.createBundle([
        {
          template: walletTemplate(wallet, FIXTURES.eventTicket.pass),
          content: {
            ...FIXTURES.eventTicket.create,
            serialNumber: "e2e-bundle-1",
          },
        },
        {
          template: walletTemplate(wallet, FIXTURES.boardingPass.pass),
          content: {
            ...FIXTURES.boardingPass.create,
            serialNumber: "e2e-bundle-2",
          },
        },
      ]);
      if (!bytes) {
        throw new Error("no Apple bundle was issued");
      }
      writeFileSync(`${OUT_DIR}bundle.pkpasses`, bytes);

      const zip = await JSZip.loadAsync(bytes);
      expect(Object.keys(zip.files).toSorted()).toEqual([
        "0.pkpass",
        "1.pkpass",
      ]);
      const passes = await Promise.all(
        Object.entries(zip.files).map(async ([name, entry]) => ({
          name,
          ...(await readPkpass(await entry.async("uint8array"))),
        }))
      );
      for (const { name, files, passJson } of passes) {
        const manifest = files["manifest.json"];
        const { signature } = files;
        if (!(manifest && signature)) {
          throw new Error(`${name} is missing manifest.json or signature`);
        }
        writeFileSync(path.join(dir, `${name}.manifest.json`), manifest);
        writeFileSync(path.join(dir, `${name}.signature`), signature);
        // The pass type certificate carries no S/MIME usage, so any
        // purpose is accepted; the chain itself must still verify.
        /* oxlint-disable sonarjs/no-os-command-from-path -- the e2e check needs the host's openssl binary */
        const result = spawnSync(
          "openssl",
          [
            "cms",
            "-verify",
            "-binary",
            "-inform",
            "DER",
            "-in",
            path.join(dir, `${name}.signature`),
            "-content",
            path.join(dir, `${name}.manifest.json`),
            "-CAfile",
            path.join(dir, "root.pem"),
            "-certfile",
            path.join(dir, "wwdr.pem"),
            "-purpose",
            "any",
            "-out",
            path.join(dir, `${name}.out`),
          ],
          { encoding: "utf-8" }
        );
        /* oxlint-enable sonarjs/no-os-command-from-path */
        expect(result.stderr).toContain("Verification successful");
        expect(result.status).toBe(0);
        expect(passJson.passTypeIdentifier).toBe(
          subjectField(signerCert, "UID")
        );
      }
    });
  }
);
