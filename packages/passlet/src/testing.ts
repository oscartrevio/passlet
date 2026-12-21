import { generateKeyPairSync, randomBytes, randomInt, sign } from "node:crypto";

import {
  context0,
  NULL,
  OCTET_STRING,
  oid,
  sequence,
  set,
  time,
  tlv,
} from "./apple/der";
import type {
  AppleCredentials,
  GoogleCredentials,
  PassRegistration,
  PassRegistrations,
} from "./config";

/** Options for {@link createTestAppleCredentials}. */
export interface TestAppleCredentialsOptions {
  /** RSA key size in bits; defaults to `2048` for OpenSSL 3 and Bun TLS compatibility. */
  modulusLength?: number;
  /** Certificate validity window; defaults to 1 year from now. */
  notAfter?: Date;
  notBefore?: Date;
  /** Pass Type ID embedded in the certificate `UID` attribute. */
  passTypeIdentifier?: string;
  /** 10-character Apple Team ID embedded in the certificate `OU` attribute. */
  teamId?: string;
}

/** In-memory Apple credentials with a real X.509 CA + Pass Type ID certificate chain. */
export type TestAppleCredentials = AppleCredentials & {
  signerKey: string;
};

/** In-memory {@link PassRegistrations} store for local tests, exposing current rows. */
export interface MemoryPassRegistrations extends PassRegistrations {
  rows(): PassRegistration[];
}

/**
 * Minimal valid 1×1 RGB PNG (69 bytes): valid IHDR/IDAT/IEND chunks with CRCs,
 * and a zlib stream whose scanline is `[0, 255, 255, 255]`. Inflating IDAT
 * with `zlib.inflateSync` yields that scanline, so it also matches Wallet's
 * structural checks.
 */
export const TEST_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xff, 0xff, 0x3f, 0x00, 0x05, 0xfe, 0x02,
  0xfe, 0x0d, 0xef, 0x46, 0xb8, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

const SHA256_WITH_RSA = sequence(oid("1.2.840.113549.1.1.11"), NULL);
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const UTF8_STRING = 0x0c;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

// basicConstraints, critical, cA TRUE.
const CA_CONSTRAINTS = sequence(
  oid("2.5.29.19"),
  tlv(0x01, Uint8Array.of(0xff)),
  tlv(OCTET_STRING, sequence(tlv(0x01, Uint8Array.of(0xff))))
);

function rdn(attrOid: string, value: string): Uint8Array {
  return set(sequence(oid(attrOid), tlv(UTF8_STRING, encoder.encode(value))));
}

function buildName(parts: {
  cn: string;
  ou?: string;
  uid?: string;
}): Uint8Array {
  const rdns: Uint8Array[] = [];
  if (parts.uid) {
    // userId (0.9.2342.19200300.100.1.1) — Apple Pass Type ID
    rdns.push(rdn("0.9.2342.19200300.100.1.1", parts.uid));
  }
  rdns.push(rdn("2.5.4.3", parts.cn));
  if (parts.ou) {
    // organizationalUnitName (2.5.4.11) — Apple Team ID
    rdns.push(rdn("2.5.4.11", parts.ou));
  }
  return sequence(...rdns);
}

interface IssuedCert {
  cert: string;
  key: string;
  subject: Uint8Array;
}

function issueCert(
  subject: Uint8Array,
  validity: { modulusLength: number; notAfter: Date; notBefore: Date },
  options: { ca?: boolean; issuer?: { key: string; name: Uint8Array } } = {}
): IssuedCert {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: validity.modulusLength,
  });
  const serial = Buffer.concat([
    Uint8Array.of(0x00, 0x80 + randomInt(0x80)),
    randomBytes(7),
  ]);
  const extensions = options.ca ? [CA_CONSTRAINTS] : [];
  const tbs = sequence(
    context0(tlv(INTEGER, Uint8Array.of(2))), // v3
    tlv(INTEGER, serial),
    SHA256_WITH_RSA,
    options.issuer ? options.issuer.name : subject,
    sequence(time(validity.notBefore), time(validity.notAfter)),
    subject,
    publicKey.export({ type: "spki", format: "der" }),
    ...(extensions.length > 0 ? [tlv(0xa3, sequence(...extensions))] : [])
  );
  const sig = sign("sha256", tbs, options.issuer?.key ?? privateKey);
  const der = sequence(
    tbs,
    SHA256_WITH_RSA,
    tlv(BIT_STRING, Buffer.concat([Uint8Array.of(0), sig]))
  );
  const lines =
    Buffer.from(der)
      .toString("base64")
      .match(/.{1,64}/g) ?? [];
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    subject,
  };
}

/**
 * Generates an in-memory Apple Pass Type ID certificate and WWDR CA chain
 * whose subject `UID` and `OU` match `passTypeIdentifier` and `teamId`.
 * Never use generated test certificates in production.
 */
export function createTestAppleCredentials(
  options: TestAppleCredentialsOptions = {}
): TestAppleCredentials {
  const passTypeIdentifier =
    options.passTypeIdentifier ?? "pass.com.example.test";
  const teamId = options.teamId ?? "TEST123456";
  const notBefore = options.notBefore ?? new Date(Date.now() - 60_000);
  const notAfter = options.notAfter ?? new Date(notBefore.getTime() + YEAR_MS);
  const modulusLength = options.modulusLength ?? 2048;
  const validity = { modulusLength, notBefore, notAfter };

  const wwdr = issueCert(buildName({ cn: "Test Apple WWDR CA" }), validity, {
    ca: true,
  });
  const signer = issueCert(
    buildName({
      cn: `Pass Type ID: ${passTypeIdentifier}`,
      uid: passTypeIdentifier,
      ou: teamId,
    }),
    validity,
    { issuer: { name: wwdr.subject, key: wwdr.key } }
  );

  return {
    passTypeIdentifier,
    teamId,
    signerCert: signer.cert,
    signerKey: signer.key,
    wwdr: wwdr.cert,
  };
}

/**
 * Generates an in-memory Google service-account credential pair backed by a
 * fresh RSA key. Never use generated test credentials in production.
 */
export function createTestGoogleCredentials(
  overrides: Partial<GoogleCredentials> = {}
): GoogleCredentials {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    issuerId: "3388000000022801234",
    clientEmail: "test@example.iam.gserviceaccount.com",
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ...overrides,
  };
}

/**
 * In-memory implementation of {@link PassRegistrations} for local development
 * and automated tests. Never use in production on serverless deployments.
 */
export function createMemoryRegistrations(
  initial: readonly PassRegistration[] = []
): MemoryPassRegistrations {
  const store = new Map<string, PassRegistration>();
  const keyOf = (deviceLibraryIdentifier: string, serialNumber: string) =>
    `${deviceLibraryIdentifier}\0${serialNumber}`;
  for (const row of initial) {
    store.set(keyOf(row.deviceLibraryIdentifier, row.serialNumber), { ...row });
  }
  return {
    rows: () => [...store.values()],
    add(registration) {
      const k = keyOf(
        registration.deviceLibraryIdentifier,
        registration.serialNumber
      );
      const created = !store.has(k);
      store.set(k, { ...registration });
      return Promise.resolve(created);
    },
    remove(deviceLibraryIdentifier, serialNumber) {
      store.delete(keyOf(deviceLibraryIdentifier, serialNumber));
      return Promise.resolve();
    },
    devices(serialNumber) {
      const matched: { deviceLibraryIdentifier: string; pushToken: string }[] =
        [];
      for (const r of store.values()) {
        if (r.serialNumber === serialNumber) {
          matched.push({
            deviceLibraryIdentifier: r.deviceLibraryIdentifier,
            pushToken: r.pushToken,
          });
        }
      }
      return Promise.resolve(matched);
    },
    serialNumbers(deviceLibraryIdentifier) {
      const matched: string[] = [];
      for (const r of store.values()) {
        if (r.deviceLibraryIdentifier === deviceLibraryIdentifier) {
          matched.push(r.serialNumber);
        }
      }
      return Promise.resolve(matched);
    },
  };
}
