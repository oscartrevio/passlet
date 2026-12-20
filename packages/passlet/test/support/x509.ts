// X.509 v3 certificates for tests, self-signed or CA-issued. Encoding reuses the library's
// DER writer; Node's X509Certificate and TLS parse and verify the result
// independently.
import { generateKeyPairSync, randomBytes, randomInt, sign } from "node:crypto";
import { isIPv4 } from "node:net";

import {
  context0,
  NULL,
  OCTET_STRING,
  oid,
  sequence,
  set,
  time,
  tlv,
} from "../../src/apple/der";

export interface SelfSignedOptions {
  /** Marks the certificate a CA (basicConstraints cA), as Apple's WWDR is. */
  ca?: boolean;
  commonName: string;
  /** RSA modulus size; defaults to 2048. */
  modulusLength?: number;
  notAfter: Date;
  notBefore: Date;
  /** IPv4 address for a subjectAltName extension. */
  subjectAltNameIp?: string;
}

/** A PEM certificate and its PKCS#8 PEM private key. */
export interface SelfSigned {
  cert: string;
  key: string;
}

/** The CA that signs a certificate made by {@link createIssued}. */
export interface CertificateIssuer {
  commonName: string;
  /** PKCS#8 PEM private key of the issuer. */
  key: string;
}

const SHA256_WITH_RSA = sequence(oid("1.2.840.113549.1.1.11"), NULL);
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const UTF8_STRING = 0x0c;

function name(commonName: string): Uint8Array {
  return sequence(
    set(
      sequence(
        oid("2.5.4.3"),
        tlv(UTF8_STRING, new TextEncoder().encode(commonName))
      )
    )
  );
}

function subjectAltNameIp(ip: string): Uint8Array {
  if (!isIPv4(ip)) {
    throw new Error(`not an IPv4 address: ${ip}`);
  }
  const address = Uint8Array.from(ip.split(".").map(Number));
  // GeneralName iPAddress is [7] IMPLICIT OCTET STRING.
  return sequence(
    oid("2.5.29.17"),
    tlv(OCTET_STRING, sequence(tlv(0x87, address)))
  );
}

// basicConstraints, critical, cA TRUE.
const CA_CONSTRAINTS = sequence(
  oid("2.5.29.19"),
  tlv(0x01, Uint8Array.of(0xff)),
  tlv(OCTET_STRING, sequence(tlv(0x01, Uint8Array.of(0xff))))
);

export function createSelfSigned(options: SelfSignedOptions): SelfSigned {
  return createCertificate(options);
}

/** A certificate signed by `issuer`, the way Apple's WWDR CA signs a Pass Type ID certificate. */
export function createIssued(
  options: SelfSignedOptions,
  issuer: CertificateIssuer
): SelfSigned {
  return createCertificate(options, issuer);
}

function createCertificate(
  options: SelfSignedOptions,
  issuer?: CertificateIssuer
): SelfSigned {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: options.modulusLength ?? 2048,
  });
  // Random and multi-byte like Apple's, with the high bit set so the DER
  // INTEGER needs its leading zero byte.
  const serial = Buffer.concat([
    Uint8Array.of(0x00, 0x80 + randomInt(0x80)),
    randomBytes(7),
  ]);
  const subject = name(options.commonName);
  const extensions = [
    ...(options.ca ? [CA_CONSTRAINTS] : []),
    ...(options.subjectAltNameIp
      ? [subjectAltNameIp(options.subjectAltNameIp)]
      : []),
  ];
  const tbs = sequence(
    context0(tlv(INTEGER, Uint8Array.of(2))),
    tlv(INTEGER, serial),
    SHA256_WITH_RSA,
    issuer ? name(issuer.commonName) : subject,
    sequence(time(options.notBefore), time(options.notAfter)),
    subject,
    publicKey.export({ type: "spki", format: "der" }),
    ...(extensions.length > 0 ? [tlv(0xa3, sequence(...extensions))] : [])
  );
  const signature = sign("sha256", tbs, issuer?.key ?? privateKey);
  const der = sequence(
    tbs,
    SHA256_WITH_RSA,
    tlv(BIT_STRING, Uint8Array.of(0), signature)
  );
  const base64 = Buffer.from(der)
    .toString("base64")
    .replaceAll(/.{64}/g, "$&\n");
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${base64.trimEnd()}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  };
}
