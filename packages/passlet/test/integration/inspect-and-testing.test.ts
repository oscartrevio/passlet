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

    const badZip = inspectPkpass(new TextEncoder().encode("not a zip"));
    expect(badZip.ok).toBe(false);
    expect(badZip.issues[0]?.code).toBe("INVALID_ZIP");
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
