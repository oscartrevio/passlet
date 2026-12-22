import { X509Certificate } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";

import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { field, Wallet } from "../../src/index";
import {
  inspectGoogleJwt,
  inspectPkpass,
  validateTemplateInput,
} from "../../src/inspect";
import {
  createMemoryRegistrations,
  createTestAppleCredentials,
  createTestGoogleCredentials,
  TEST_PNG,
} from "../../src/testing";
import { googleCredentials, stubGoogleFetch } from "../support/google";

function buildStoredZip(
  entries: readonly { data: Uint8Array; name: string }[]
): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);

    const local = new Uint8Array(30 + name.length + entry.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04_03_4b_50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(entry.data, 30 + name.length);
    parts.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02_01_4b_50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const central of centrals) {
    parts.push(central);
    centralSize += central.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06_05_4b_50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  parts.push(eocd);

  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function pngChunkData(png: Uint8Array, type: string): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  while (pos + 12 <= png.length) {
    const length = view.getUint32(pos, false);
    const chunkType = String.fromCodePoint(...png.subarray(pos + 4, pos + 8));
    const storedCrc = view.getUint32(pos + 8 + length, false);
    expect(crc32(png.subarray(pos + 4, pos + 8 + length))).toBe(storedCrc);
    if (chunkType === type) {
      return png.subarray(pos + 8, pos + 8 + length);
    }
    pos += 12 + length;
  }
  throw new Error(`PNG chunk ${type} not found`);
}

describe("passlet/inspect and passlet/testing", () => {
  it("inspectPkpass verifies a real signed pass including UID/OU cert match and PNG dimensions", async () => {
    const apple = createTestAppleCredentials({
      passTypeIdentifier: "pass.com.acme.rewards",
      teamId: "TEAM123456",
    });
    const wallet = new Wallet({ apple });
    const card = wallet.generic({
      id: "museum-poster",
      name: "Museum",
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
            url: "https://museum.example.com/benefits",
          },
        ],
      },
      fields: [
        field.header("no", "Guest No.", "102035"),
        field.primary("member", "Name", "Ryan Notch"),
        field.footer("tier", "Tier", "Family"),
        field.additionalInfo("hours", "Hours", "10am-5pm"),
        field.back("terms", "Terms", "Non-transferable"),
      ],
    });

    const { apple: bytes } = await card.create({
      serialNumber: "poster-001",
      barcode: { format: "QR", value: "POSTER-001" },
    });
    expect(bytes).toBeInstanceOf(Uint8Array);
    const report = inspectPkpass(bytes as Uint8Array);

    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.signature).toMatchObject({
      valid: true,
      detached: true,
      chainValid: true,
      digestAlgorithm: "sha256",
      signer: {
        passTypeIdentifier: "pass.com.acme.rewards",
        teamId: "TEAM123456",
        expired: false,
      },
    });
    expect(report.files.find((f) => f.name === "artwork.png")?.png).toEqual({
      width: 1,
      height: 1,
    });
    expect(report.files.find((f) => f.name === "primaryLogo.png")?.png).toEqual(
      { width: 1, height: 1 }
    );
    expect(report.passJson).toMatchObject({
      passTypeIdentifier: "pass.com.acme.rewards",
      teamIdentifier: "TEAM123456",
      featuredActions: [
        {
          identifier: "benefits",
          type: "membershipBenefits",
          url: "https://museum.example.com/benefits",
        },
      ],
      posterGeneric: {
        headerFields: [expect.objectContaining({ key: "no" })],
        primaryFields: [expect.objectContaining({ key: "member" })],
        footerFields: [expect.objectContaining({ key: "tier" })],
        additionalInfoFields: [expect.objectContaining({ key: "hours" })],
        backFields: [expect.objectContaining({ key: "terms" })],
      },
      generic: {
        primaryFields: [expect.objectContaining({ key: "member" })],
      },
    });
  });

  it("inspectPkpass catches tampered pass bytes and expired certificates", async () => {
    const expired = createTestAppleCredentials({
      notBefore: new Date(Date.now() - 86_400_000 * 30),
      notAfter: new Date(Date.now() - 86_400_000),
    });
    const wallet = new Wallet({ apple: expired });
    const { apple: bytes } = await wallet
      .generic({ id: "exp", name: "Expired", apple: { icon: TEST_PNG } })
      .create({ serialNumber: "exp-1" });

    const expiredReport = inspectPkpass(bytes as Uint8Array);
    expect(expiredReport.ok).toBe(false);
    expect(expiredReport.issues.map((i) => i.code)).toContain(
      "SIGNER_CERT_EXPIRED"
    );
    expect(expiredReport.issues.map((i) => i.code)).toContain(
      "MISSING_RETINA_ICON"
    );
    // Expiry is reported separately; the cryptographic chain still verifies.
    expect(expiredReport.signature).toMatchObject({
      chainValid: true,
      signer: { expired: true },
    });

    const badZip = inspectPkpass(new TextEncoder().encode("not a zip"));
    expect(badZip.ok).toBe(false);
    expect(badZip.issues[0]?.code).toBe("INVALID_ZIP");
  });

  it("inspectPkpass detects tampered pass files, tampered manifests, and duplicate ZIP entries", async () => {
    const apple = createTestAppleCredentials();
    const wallet = new Wallet({ apple });
    const { apple: bytes } = await wallet
      .generic({ id: "tamper", name: "Tamper", apple: { icon: TEST_PNG } })
      .create({ serialNumber: "tamper-1" });
    const original = bytes as Uint8Array;

    const tamperedPassZip = await JSZip.loadAsync(original);
    const passFile = tamperedPassZip.file("pass.json");
    if (!passFile) {
      throw new Error("pass.json missing");
    }
    const passJson: Record<string, unknown> = JSON.parse(
      await passFile.async("string")
    );
    passJson.serialNumber = "tampered";
    tamperedPassZip.file("pass.json", JSON.stringify(passJson));
    const tamperedPass = await tamperedPassZip.generateAsync({
      type: "uint8array",
    });
    const passReport = inspectPkpass(tamperedPass);
    expect(passReport.ok).toBe(false);
    expect(passReport.issues.map((i) => i.code)).toContain(
      "MANIFEST_HASH_MISMATCH"
    );

    const tamperedManifestZip = await JSZip.loadAsync(original);
    const manifestFile = tamperedManifestZip.file("manifest.json");
    if (!manifestFile) {
      throw new Error("manifest.json missing");
    }
    const manifestText = await manifestFile.async("string");
    tamperedManifestZip.file("manifest.json", `${manifestText} `);
    const tamperedManifest = await tamperedManifestZip.generateAsync({
      type: "uint8array",
    });
    const manifestReport = inspectPkpass(tamperedManifest);
    expect(manifestReport.ok).toBe(false);
    expect(manifestReport.issues.map((i) => i.code)).toContain(
      "INVALID_SIGNATURE"
    );

    const duplicateZip = buildStoredZip([
      { name: "dup.txt", data: new TextEncoder().encode("first") },
      { name: "dup.txt", data: new TextEncoder().encode("second") },
    ]);
    const duplicateReport = inspectPkpass(duplicateZip);
    expect(duplicateReport.ok).toBe(false);
    expect(duplicateReport.issues.map((i) => i.code)).toContain(
      "DUPLICATE_ZIP_ENTRY"
    );
    expect(duplicateReport.files).toHaveLength(1);
  });

  it("inspectPkpass pins trustedRoot and reports UNTRUSTED_ROOT on mismatch", async () => {
    const apple = createTestAppleCredentials();
    const other = createTestAppleCredentials();
    const wallet = new Wallet({ apple });
    const { apple: bytes } = await wallet
      .generic({
        id: "root",
        name: "Root",
        apple: { icon: { base: TEST_PNG, retina: TEST_PNG } },
      })
      .create({ serialNumber: "root-1" });

    const trusted = inspectPkpass(bytes as Uint8Array, {
      trustedRoot: new X509Certificate(apple.wwdr),
    });
    expect(trusted.ok).toBe(true);
    expect(trusted.issues).toEqual([]);

    const untrusted = inspectPkpass(bytes as Uint8Array, {
      trustedRoot: other.wwdr,
    });
    expect(untrusted.ok).toBe(false);
    expect(untrusted.issues.map((i) => i.code)).toContain("UNTRUSTED_ROOT");
  });

  it("new Wallet rejects Apple credentials whose passTypeIdentifier or teamId disagrees with signerCert UID/OU", () => {
    const valid = createTestAppleCredentials({
      passTypeIdentifier: "pass.com.acme.real",
      teamId: "REALTEAM01",
    });

    expect(
      () =>
        new Wallet({
          apple: { ...valid, passTypeIdentifier: "pass.com.acme.wrong" },
        })
    ).toThrow(
      expect.objectContaining({
        code: "APPLE_INVALID_SIGNER_CERT",
        message: expect.stringContaining("pass.com.acme.real"),
      })
    );

    expect(
      () =>
        new Wallet({
          apple: { ...valid, teamId: "WRONGTEAM9" },
        })
    ).toThrow(
      expect.objectContaining({
        code: "APPLE_INVALID_SIGNER_CERT",
        message: expect.stringContaining("REALTEAM01"),
      })
    );
  });

  it("inspectGoogleJwt validates a real save JWT and createTestGoogleCredentials produces a valid RSA key", async () => {
    // Verify createTestGoogleCredentials produces a key Wallet accepts.
    const generated = createTestGoogleCredentials();
    expect(() => new Wallet({ google: generated })).not.toThrow();

    // stubGoogleFetch verifies OAuth assertions against support/google's key.
    stubGoogleFetch();
    const google = googleCredentials();
    const wallet = new Wallet({ google });
    const { google: jwt } = await wallet
      .generic({ id: "g-1", name: "Card" })
      .create({ serialNumber: "ser-1" });

    const ok = inspectGoogleJwt(`https://pay.google.com/gp/v/save/${jwt}`);
    expect(ok.ok).toBe(true);
    expect(ok.header).toMatchObject({ alg: "RS256" });
    expect(ok.payload).toMatchObject({
      aud: "google",
      typ: "savetowallet",
      iss: google.clientEmail,
    });

    const bad = inspectGoogleJwt("not-a-jwt");
    expect(bad.ok).toBe(false);
    expect(bad.issues[0]?.code).toBe("INVALID_JWT_FORMAT");
  });

  it("inspectGoogleJwt requires JSON objects and strict base64url segments", () => {
    const nonObjects = inspectGoogleJwt("W10.MTIz.sig");
    expect(nonObjects.ok).toBe(false);
    expect(nonObjects.header).toBeNull();
    expect(nonObjects.payload).toBeNull();
    const codes = nonObjects.issues.map((i) => i.code);
    expect(codes).toContain("INVALID_JWT_HEADER");
    expect(codes).toContain("INVALID_JWT_PAYLOAD");

    const badBase64 = inspectGoogleJwt("a+b.c/d.sig");
    expect(badBase64.ok).toBe(false);
    expect(badBase64.issues.map((i) => i.code)).toContain("INVALID_JWT_FORMAT");
  });

  it("TEST_PNG is a structurally valid 1×1 PNG with inflatable IDAT", () => {
    expect([...TEST_PNG.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const ihdr = pngChunkData(TEST_PNG, "IHDR");
    const ihdrView = new DataView(
      ihdr.buffer,
      ihdr.byteOffset,
      ihdr.byteLength
    );
    expect(ihdrView.getUint32(0, false)).toBe(1);
    expect(ihdrView.getUint32(4, false)).toBe(1);
    pngChunkData(TEST_PNG, "IEND");
    const idat = pngChunkData(TEST_PNG, "IDAT");
    expect(Buffer.from(inflateSync(idat))).toEqual(
      Buffer.from([0x00, 0xff, 0xff, 0xff])
    );
  });

  it("validateTemplateInput validates templates and content without credentials", () => {
    const good = validateTemplateInput(
      {
        type: "generic",
        id: "ok",
        name: "OK",
        apple: { poster: true },
        fields: [field.footer("f", "Footer", "Val")],
      },
      { serialNumber: "s-1" }
    );
    expect(good.ok).toBe(true);

    const bad = validateTemplateInput({
      type: "generic",
      id: "",
      name: "Bad",
      color: "red",
    });
    expect(bad).toMatchObject({
      ok: false,
      code: "PASS_CONFIG_INVALID",
    });
    expect(bad.ok ? 0 : bad.issues.length).toBeGreaterThanOrEqual(2);

    const badContent = validateTemplateInput(
      { type: "generic", id: "ok", name: "OK" },
      ""
    );
    expect(badContent).toMatchObject({
      ok: false,
      code: "CREATE_CONFIG_INVALID",
    });
  });

  it("createMemoryRegistrations tracks Apple device registrations", async () => {
    const regs = createMemoryRegistrations();
    await regs.add({
      deviceLibraryIdentifier: "dev-1",
      pushToken: "aabbcc",
      serialNumber: "pass-1",
    });
    expect(await regs.devices("pass-1")).toHaveLength(1);
    expect(await regs.serialNumbers("dev-1")).toEqual(["pass-1"]);
    expect(regs.rows()).toHaveLength(1);
    await regs.remove("dev-1", "pass-1");
    expect(regs.rows()).toEqual([]);
  });
});
