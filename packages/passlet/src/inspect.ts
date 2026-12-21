import { hash, verify, X509Certificate } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";

import { subjectAttribute } from "./apple/utils";
import { WalletError } from "./errors";
import type { WalletValidationIssue } from "./errors";
import { parseUnknownContent } from "./schema/content";
import type { ParsedContent } from "./schema/content";
import { parseUnknownTemplate } from "./schema/template";
import type { ParsedTemplate } from "./schema/template";

/** Severity of one inspection finding. */
export type InspectSeverity = "error" | "warning";

/** One diagnostic produced while inspecting a pass, JWT, or config. */
export interface InspectIssue {
  /** Machine-readable code for branching (e.g. `"MANIFEST_HASH_MISMATCH"`). */
  code: string;
  /** Human-readable explanation and fix. */
  message: string;
  /** `"error"` blocks Wallet acceptance; `"warning"` highlights a risk. */
  severity: InspectSeverity;
}

/** One entry extracted from a `.pkpass` archive. */
export interface InspectedFile {
  /** Uncompressed size in bytes. */
  bytes: number;
  /** Path inside the zip archive. */
  name: string;
  /** PNG dimensions, when the file is a valid PNG image. */
  png?: { height: number; width: number };
  /** Lowercase hex SHA-1 digest of the file's bytes. */
  sha1: string;
}

/** Summary of a detached PKCS#7 signature inside a `.pkpass`. */
export interface InspectedSignature {
  /** Whether the embedded signer cert was issued by an embedded intermediate (WWDR) and not expired. */
  chainValid: boolean;
  /** Whether the signature covers `manifest.json` without embedding it. */
  detached: boolean;
  /** Digest algorithm used by SignerInfo (e.g. `"sha256"`, `"sha1"`). */
  digestAlgorithm: string;
  /** Signer certificate metadata, when found. */
  signer?: {
    expired: boolean;
    issuer: string;
    passTypeIdentifier?: string;
    subject: string;
    teamId?: string;
    validFrom: string;
    validTo: string;
  };
  /** Whether the RSA signature and messageDigest match `manifest.json`. */
  valid: boolean;
}

/** Structured report returned by {@link inspectPkpass}. */
export interface InspectedPkpass {
  /** Every file inside the archive, sorted by name. */
  files: InspectedFile[];
  /** Errors and warnings found while checking the archive. */
  issues: InspectIssue[];
  /** Parsed `manifest.json`, when present and valid JSON. */
  manifest: Record<string, string> | null;
  /** True when `issues` contains no `"error"` entries. */
  ok: boolean;
  /** Parsed `pass.json`, when present and valid JSON. */
  passJson: Record<string, unknown> | null;
  /** Parsed PKCS#7 signature summary, when `signature` is present. */
  signature: InspectedSignature | null;
  /** Total `.pkpass` archive size in bytes. */
  sizeBytes: number;
}

/** Structured report returned by {@link inspectGoogleJwt}. */
export interface InspectedGoogleJwt {
  /** Decoded JWT header. */
  header: Record<string, unknown> | null;
  /** Errors and warnings found in the JWT structure or claims. */
  issues: InspectIssue[];
  /** True when `issues` contains no `"error"` entries. */
  ok: boolean;
  /** Decoded JWT payload claims. */
  payload: Record<string, unknown> | null;
  /** Save URL (`https://pay.google.com/gp/v/save/<jwt>`). */
  saveUrl: string;
}

const PNG_MAGIC = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const END_OF_CENTRAL_DIRECTORY = 0x06_05_4b_50;
const CENTRAL_FILE_HEADER = 0x02_01_4b_50;
const LOCAL_FILE_HEADER = 0x04_03_4b_50;
const MAX_ZIP_ENTRIES = 1024;
const MAX_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const JWT_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const GOOGLE_SAVE_PREFIX = "https://pay.google.com/gp/v/save/";

const DIGEST_OIDS = {
  "1.3.14.3.2.26": "sha1",
  "2.16.840.1.101.3.4.2.1": "sha256",
} satisfies Record<string, string>;
const SIGNED_DATA_OID = "1.2.840.113549.1.7.2";
const CONTENT_TYPE_OID = "1.2.840.113549.1.9.3";
const MESSAGE_DIGEST_OID = "1.2.840.113549.1.9.4";

const decoder = new TextDecoder("utf-8", { fatal: false });

function readPngSize(
  bytes: Uint8Array
): { width: number; height: number } | undefined {
  if (bytes.length < 24) {
    return;
  }
  for (let i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) {
      return;
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return { width, height };
}

interface ZipArchive {
  duplicates: string[];
  entries: Map<string, Uint8Array>;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL_DIRECTORY) {
      return i;
    }
  }
  throw new Error("Not a ZIP archive (missing end of central directory)");
}

function decodeZipEntryData(
  name: string,
  method: number,
  raw: Uint8Array,
  compressedSize: number
): Uint8Array {
  if (method === 0) {
    if (compressedSize > MAX_ENTRY_BYTES) {
      throw new Error(
        `ZIP entry "${name}" exceeds the ${MAX_ENTRY_BYTES}-byte limit`
      );
    }
    return raw;
  }
  if (method === 8) {
    try {
      return new Uint8Array(
        inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES })
      );
    } catch (error) {
      throw new Error(
        `ZIP entry "${name}" could not be inflated within the ${MAX_ENTRY_BYTES}-byte limit: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      );
    }
  }
  throw new Error(`Unsupported ZIP compression method ${method} for "${name}"`);
}

interface ExtractedZipEntry {
  data: Uint8Array;
  name: string;
  nextOffset: number;
}

function extractZipEntry(
  bytes: Uint8Array,
  view: DataView,
  offset: number
): ExtractedZipEntry {
  if (
    offset + 46 > bytes.length ||
    view.getUint32(offset, true) !== CENTRAL_FILE_HEADER
  ) {
    throw new Error(`Corrupt central directory entry at offset ${offset}`);
  }
  const method = view.getUint16(offset + 10, true);
  const expectedCrc = view.getUint32(offset + 16, true);
  const compressedSize = view.getUint32(offset + 20, true);
  const uncompressedSize = view.getUint32(offset + 24, true);
  const nameLength = view.getUint16(offset + 28, true);
  const extraLength = view.getUint16(offset + 30, true);
  const commentLength = view.getUint16(offset + 32, true);
  const localOffset = view.getUint32(offset + 42, true);

  const name = decoder.decode(
    bytes.subarray(offset + 46, offset + 46 + nameLength)
  );
  const nextOffset = offset + 46 + nameLength + extraLength + commentLength;
  if (name.endsWith("/")) {
    return { data: new Uint8Array(), name, nextOffset };
  }
  if (
    localOffset + 30 > bytes.length ||
    view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER
  ) {
    throw new Error(`Corrupt local header for "${name}"`);
  }
  const localNameLen = view.getUint16(localOffset + 26, true);
  const localExtraLen = view.getUint16(localOffset + 28, true);
  const dataStart = localOffset + 30 + localNameLen + localExtraLen;
  const raw = bytes.subarray(dataStart, dataStart + compressedSize);
  const data = decodeZipEntryData(name, method, raw, compressedSize);
  if (data.length !== uncompressedSize || crc32(data) !== expectedCrc) {
    throw new Error(`CRC or length mismatch for "${name}"`);
  }
  return { data, name, nextOffset };
}

/** Reads stored (method 0) and deflated (method 8) ZIP archives using Node built-ins only. */
function readZip(bytes: Uint8Array): ZipArchive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocdOffset(bytes, view);
  const entryCount = view.getUint16(eocd + 10, true);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Error(
      `ZIP archive has ${entryCount} entries, exceeding the ${MAX_ZIP_ENTRIES} entry limit`
    );
  }
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map<string, Uint8Array>();
  const duplicates: string[] = [];
  let totalBytes = 0;

  for (let i = 0; i < entryCount; i++) {
    const entry = extractZipEntry(bytes, view, offset);
    offset = entry.nextOffset;
    if (entry.name.endsWith("/")) {
      continue;
    }
    if (entries.has(entry.name)) {
      duplicates.push(entry.name);
    } else {
      totalBytes += entry.data.length;
      if (totalBytes > MAX_ARCHIVE_BYTES) {
        throw new Error(
          `ZIP archive expands beyond the ${MAX_ARCHIVE_BYTES}-byte limit`
        );
      }
      entries.set(entry.name, entry.data);
    }
  }
  return { duplicates, entries };
}

interface DerNode {
  content: Uint8Array;
  raw: Uint8Array;
  tag: number;
}

function readDer(der: Uint8Array, start: number): DerNode {
  const tag = der[start];
  const first = der[start + 1];
  if (tag === undefined || first === undefined) {
    throw new Error(`DER truncated at offset ${start}`);
  }
  let length = first;
  let contentStart = start + 2;
  if (first >= 0x80) {
    const count = first - 0x80;
    if (count === 0 || count > 4) {
      throw new Error(`Unsupported DER length at offset ${start}`);
    }
    length = 0;
    for (let i = 0; i < count; i++) {
      const b = der[contentStart + i];
      if (b === undefined) {
        throw new Error(`DER truncated at offset ${start}`);
      }
      length = length * 256 + b;
    }
    contentStart += count;
  }
  const end = contentStart + length;
  if (end > der.length) {
    throw new Error(`DER element at offset ${start} overflows buffer`);
  }
  return {
    tag,
    content: der.subarray(contentStart, end),
    raw: der.subarray(start, end),
  };
}

function derChildren(node: DerNode): DerNode[] {
  const out: DerNode[] = [];
  for (let pos = 0; pos < node.content.length;) {
    const c = readDer(node.content, pos);
    out.push(c);
    pos += c.raw.length;
  }
  return out;
}

function decodeOid(node: DerNode): string {
  if (node.tag !== 0x06 || node.content.length === 0) {
    throw new Error("Invalid DER OID");
  }
  const [first = 0, ...rest] = node.content;
  const arcs = [Math.min(Math.floor(first / 40), 2), 0];
  arcs[1] = first - (arcs[0] ?? 0) * 40;
  let val = 0;
  for (const b of rest) {
    val = val * 128 + (b % 0x80);
    if (b < 0x80) {
      arcs.push(val);
      val = 0;
    }
  }
  return arcs.join(".");
}

interface ParsedSignedAttrs {
  hasContentType: boolean;
  messageDigestHex?: string;
}

function parseSignedAttrs(
  signedAttrsNode: DerNode | undefined
): ParsedSignedAttrs {
  if (!signedAttrsNode) {
    return { hasContentType: false };
  }
  let hasContentType = false;
  let messageDigestHex: string | undefined;
  for (const attr of derChildren(signedAttrsNode)) {
    const attrParts = derChildren(attr);
    const oidStr = attrParts[0] ? decodeOid(attrParts[0]) : "";
    const valSet = attrParts[1] ? derChildren(attrParts[1])[0] : undefined;
    if (oidStr === CONTENT_TYPE_OID) {
      hasContentType = true;
    } else if (oidStr === MESSAGE_DIGEST_OID && valSet) {
      messageDigestHex = Buffer.from(valSet.content).toString("hex");
    }
  }
  return { hasContentType, messageDigestHex };
}

function verifyCmsDigestAndRsa(params: {
  digestAlgorithm: string;
  hasContentType: boolean;
  manifestBytes: Uint8Array | undefined;
  messageDigestHex: string | undefined;
  signatureValue: DerNode | undefined;
  signedAttrsNode: DerNode | undefined;
  signerCert: X509Certificate | undefined;
}): boolean {
  const {
    signerCert,
    signedAttrsNode,
    signatureValue,
    manifestBytes,
    hasContentType,
    messageDigestHex,
    digestAlgorithm,
  } = params;
  if (!(signerCert && signedAttrsNode && signatureValue)) {
    return false;
  }
  if (!(manifestBytes && hasContentType && messageDigestHex)) {
    return false;
  }
  if (digestAlgorithm !== "sha1" && digestAlgorithm !== "sha256") {
    return false;
  }
  if (hash(digestAlgorithm, manifestBytes, "hex") !== messageDigestHex) {
    return false;
  }
  const signedSet = Uint8Array.from(signedAttrsNode.raw);
  signedSet[0] = 0x31; // Re-tag [0] IMPLICIT to SET OF for verification.
  return verify(
    digestAlgorithm,
    signedSet,
    signerCert.publicKey,
    signatureValue.content
  );
}

function derInteger(node: DerNode): bigint {
  let value = 0n;
  for (const byte of node.content) {
    value = value * 256n + BigInt(byte);
  }
  return value;
}

function isIssuedBy(cert: X509Certificate, issuer: X509Certificate): boolean {
  try {
    return cert.checkIssued(issuer) && cert.verify(issuer.publicKey);
  } catch {
    return false;
  }
}

function certMatchesIssuerAndSerial(
  cert: X509Certificate,
  issuerRaw: Uint8Array,
  serial: bigint
): boolean {
  let certSeq: DerNode;
  try {
    certSeq = readDer(new Uint8Array(cert.raw), 0);
  } catch {
    return false;
  }
  const [tbs] = derChildren(certSeq);
  if (!tbs) {
    return false;
  }
  const tbsParts = derChildren(tbs);
  const start = tbsParts[0]?.tag === 0xa0 ? 1 : 0;
  const certSerialNode = tbsParts[start];
  const certIssuerNode = tbsParts[start + 2];
  if (certSerialNode?.tag !== 0x02 || certIssuerNode?.tag !== 0x30) {
    return false;
  }
  if (derInteger(certSerialNode) !== serial) {
    return false;
  }
  return (
    Buffer.compare(Buffer.from(certIssuerNode.raw), Buffer.from(issuerRaw)) ===
    0
  );
}

/** Matches SignerInfo's IssuerAndSerialNumber against SignedData certificates. */
function matchSignerCertificate(
  certs: readonly X509Certificate[],
  sidNode: DerNode
): X509Certificate | undefined {
  if (sidNode.tag !== 0x30) {
    return;
  }
  const [issuerNode, serialNode] = derChildren(sidNode);
  if (!(issuerNode && serialNode) || serialNode.tag !== 0x02) {
    return;
  }
  const serial = derInteger(serialNode);
  return certs.find((cert) =>
    certMatchesIssuerAndSerial(cert, issuerNode.raw, serial)
  );
}

function findFallbackLeafCert(
  certs: readonly X509Certificate[]
): X509Certificate | undefined {
  const nonCa = certs.find((c) => !c.ca);
  if (nonCa) {
    return nonCa;
  }
  return (
    certs.find(
      (c) => !certs.some((other) => other !== c && isIssuedBy(c, other))
    ) ?? certs[0]
  );
}

function resolveSignerChain(
  certs: readonly X509Certificate[],
  sidNode: DerNode | undefined,
  now: Date
) {
  const matched = sidNode ? matchSignerCertificate(certs, sidNode) : undefined;
  // SubjectKeyIdentifier identifiers cannot be matched by issuer/serial; fall
  // back to the non-CA leaf certificate only for that alternate form.
  const fallback =
    sidNode && sidNode.tag !== 0x30 ? findFallbackLeafCert(certs) : undefined;
  const signerCert = matched ?? fallback;
  const issuerCert = signerCert
    ? certs.find((c) => c !== signerCert && isIssuedBy(signerCert, c))
    : undefined;
  const nowMs = now.getTime();
  const expired = signerCert
    ? nowMs > Date.parse(signerCert.validTo) ||
      nowMs < Date.parse(signerCert.validFrom)
    : true;
  // chainValid is purely cryptographic; expiry is reported separately.
  const chainValid = Boolean(signerCert && issuerCert);
  return { chainValid, expired, signerCert };
}

function verifyTrustedRoot(
  signerCert: X509Certificate | undefined,
  certs: readonly X509Certificate[],
  trustedRoot: string | X509Certificate
): boolean {
  if (!signerCert) {
    return false;
  }
  let root: X509Certificate;
  try {
    root =
      typeof trustedRoot === "string"
        ? new X509Certificate(trustedRoot)
        : trustedRoot;
  } catch {
    return false;
  }
  const seen = new Set<string>();
  let current: X509Certificate | undefined = signerCert;
  while (current && !seen.has(current.fingerprint256)) {
    if (current.fingerprint256 === root.fingerprint256) {
      return true;
    }
    if (isIssuedBy(current, root)) {
      return true;
    }
    seen.add(current.fingerprint256);
    const child: X509Certificate = current;
    current = certs.find((c) => c !== child && isIssuedBy(child, c));
  }
  return false;
}

interface ParsedSignerInfo {
  digestAlgorithm: string;
  sidNode: DerNode;
  signatureValue: DerNode;
  signedAttrsNode: DerNode | undefined;
}

// SignerInfo ::= SEQUENCE { version, sid, digestAlgorithm, [0] signedAttrs
// OPTIONAL, signatureAlgorithm, signature OCTET STRING, [1] unsignedAttrs
// OPTIONAL } — read the signature by position, not as the last field.
function parseSignerInfo(signerInfo: DerNode): ParsedSignerInfo {
  const siParts = derChildren(signerInfo);
  const [versionNode, sidNode, digestAlgNode] = siParts;
  let fieldIndex = 3;
  let signedAttrsNode: DerNode | undefined;
  if (siParts[fieldIndex]?.tag === 0xa0) {
    signedAttrsNode = siParts[fieldIndex];
    fieldIndex += 1;
  }
  const signatureAlgorithmNode = siParts[fieldIndex];
  const signatureValue = siParts[fieldIndex + 1];
  const hasRequired = Boolean(
    versionNode && sidNode && digestAlgNode && signatureAlgorithmNode
  );
  if (
    !hasRequired ||
    signatureValue?.tag !== 0x04 ||
    !sidNode ||
    !digestAlgNode
  ) {
    throw new Error("Malformed SignerInfo: missing signature OCTET STRING");
  }
  const [digestOidNode] = derChildren(digestAlgNode);
  const digestOid = digestOidNode ? decodeOid(digestOidNode) : "";
  const digestAlgorithm =
    digestOid === "1.3.14.3.2.26" || digestOid === "2.16.840.1.101.3.4.2.1"
      ? DIGEST_OIDS[digestOid]
      : digestOid;
  return { digestAlgorithm, sidNode, signatureValue, signedAttrsNode };
}

interface SignatureInspection {
  rootVerified: boolean;
  signature: InspectedSignature;
}

function inspectSignature(
  sigDer: Uint8Array,
  manifestBytes: Uint8Array | undefined,
  now: Date,
  trustedRoot?: string | X509Certificate
): SignatureInspection {
  const [contentTypeNode, signedDataWrapper] = derChildren(readDer(sigDer, 0));
  const contentType = contentTypeNode ? decodeOid(contentTypeNode) : "";
  if (contentType !== SIGNED_DATA_OID || !signedDataWrapper) {
    throw new Error("Signature is not a PKCS#7 SignedData structure");
  }
  const [signedData] = derChildren(signedDataWrapper);
  if (!signedData) {
    throw new Error("Missing SignedData sequence");
  }
  const parts = derChildren(signedData);
  const detached = (parts[2] ? derChildren(parts[2]) : []).length === 1;

  const certBlock = parts.find((p) => p.tag === 0xa0);
  const certs = certBlock
    ? derChildren(certBlock).map((c) => new X509Certificate(c.raw))
    : [];
  const signerInfosNode = parts.at(-1);
  const signerInfo = signerInfosNode ? derChildren(signerInfosNode)[0] : null;
  if (!signerInfo) {
    throw new Error("Missing SignerInfo in PKCS#7 signature");
  }
  const { digestAlgorithm, sidNode, signatureValue, signedAttrsNode } =
    parseSignerInfo(signerInfo);

  const { hasContentType, messageDigestHex } =
    parseSignedAttrs(signedAttrsNode);
  const { chainValid, expired, signerCert } = resolveSignerChain(
    certs,
    sidNode,
    now
  );
  const rootVerified =
    trustedRoot === undefined ||
    verifyTrustedRoot(signerCert, certs, trustedRoot);
  const valid = verifyCmsDigestAndRsa({
    signerCert,
    signedAttrsNode,
    signatureValue,
    manifestBytes,
    hasContentType,
    messageDigestHex,
    digestAlgorithm,
  });

  return {
    rootVerified,
    signature: {
      digestAlgorithm,
      detached,
      chainValid,
      valid,
      signer: signerCert
        ? {
            subject: signerCert.subject,
            issuer: signerCert.issuer,
            passTypeIdentifier: subjectAttribute(signerCert, "UID"),
            teamId: subjectAttribute(signerCert, "OU"),
            validFrom: signerCert.validFrom,
            validTo: signerCert.validTo,
            expired,
          }
        : undefined,
    },
  };
}

const REQUIRED_PASS_KEYS = [
  "passTypeIdentifier",
  "serialNumber",
  "teamIdentifier",
  "organizationName",
  "description",
] as const;
const PASS_STYLE_KEYS = [
  "boardingPass",
  "coupon",
  "eventTicket",
  "generic",
  "storeCard",
  "posterGeneric",
] as const;

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | null {
  const parsed: unknown = JSON.parse(decoder.decode(bytes));
  return isJsonObject(parsed) ? parsed : null;
}

function checkPassJson(
  passBytes: Uint8Array | undefined,
  issues: InspectIssue[]
): Record<string, unknown> | null {
  if (!passBytes) {
    issues.push({
      severity: "error",
      code: "MISSING_PASS_JSON",
      message: "Archive is missing pass.json.",
    });
    return null;
  }
  let passJson: Record<string, unknown> | null = null;
  try {
    passJson = parseJsonObject(passBytes);
    if (!passJson) {
      issues.push({
        severity: "error",
        code: "INVALID_PASS_JSON",
        message: "pass.json must be a JSON object.",
      });
      return null;
    }
  } catch (error) {
    issues.push({
      severity: "error",
      code: "INVALID_PASS_JSON",
      message: `pass.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }
  if (passJson.formatVersion !== 1) {
    issues.push({
      severity: "error",
      code: "INVALID_FORMAT_VERSION",
      message: `pass.json formatVersion must be 1, got ${JSON.stringify(passJson.formatVersion)}.`,
    });
  }
  for (const key of REQUIRED_PASS_KEYS) {
    if (typeof passJson[key] !== "string" || !passJson[key]) {
      issues.push({
        severity: "error",
        code: "MISSING_PASS_KEY",
        message: `pass.json is missing required string key "${key}".`,
      });
    }
  }
  if (!PASS_STYLE_KEYS.some((k) => k in passJson)) {
    issues.push({
      severity: "error",
      code: "MISSING_PASS_STYLE",
      message:
        "pass.json must include at least one pass style dictionary (storeCard, eventTicket, boardingPass, coupon, generic, or posterGeneric).",
    });
  }
  return passJson;
}

function checkImages(
  entries: Map<string, Uint8Array>,
  files: readonly InspectedFile[],
  issues: InspectIssue[]
): void {
  if (!entries.has("icon.png")) {
    issues.push({
      severity: "error",
      code: "MISSING_ICON",
      message: "Apple Wallet requires icon.png in every .pkpass archive.",
    });
  } else if (!entries.has("icon@2x.png")) {
    issues.push({
      severity: "warning",
      code: "MISSING_RETINA_ICON",
      message:
        "icon@2x.png is missing; Apple recommends supplying @2x (and @3x) variants for Retina displays.",
    });
  }
  for (const file of files) {
    if (file.name.endsWith(".png") && !file.png) {
      issues.push({
        severity: "error",
        code: "INVALID_PNG",
        message: `${file.name} does not start with a valid PNG header.`,
      });
    }
  }
}

function checkManifest(
  manifestBytes: Uint8Array | undefined,
  entries: Map<string, Uint8Array>,
  files: readonly InspectedFile[],
  issues: InspectIssue[]
): Record<string, string> | null {
  if (!manifestBytes) {
    issues.push({
      severity: "error",
      code: "MISSING_MANIFEST",
      message: "Archive is missing manifest.json.",
    });
    return null;
  }
  let parsed: Record<string, unknown> | null;
  try {
    parsed = parseJsonObject(manifestBytes);
  } catch (error) {
    issues.push({
      severity: "error",
      code: "INVALID_MANIFEST",
      message: `manifest.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }
  if (!parsed) {
    issues.push({
      severity: "error",
      code: "INVALID_MANIFEST",
      message: "manifest.json must be a JSON object.",
    });
    return null;
  }
  const manifest: Record<string, string> = {};
  for (const [key, val] of Object.entries(parsed)) {
    if (typeof val === "string") {
      manifest[key] = val;
    } else {
      issues.push({
        severity: "error",
        code: "INVALID_MANIFEST_ENTRY",
        message: `manifest.json entry for "${key}" must be a string hash.`,
      });
    }
  }
  for (const file of files) {
    if (file.name === "manifest.json" || file.name === "signature") {
      continue;
    }
    const expected = manifest[file.name];
    if (!expected) {
      issues.push({
        severity: "error",
        code: "MANIFEST_MISSING_FILE",
        message: `manifest.json is missing hash for "${file.name}".`,
      });
    } else if (expected.toLowerCase() !== file.sha1) {
      issues.push({
        severity: "error",
        code: "MANIFEST_HASH_MISMATCH",
        message: `manifest.json SHA-1 for "${file.name}" does not match file bytes.`,
      });
    }
  }
  for (const name of Object.keys(manifest)) {
    if (!entries.has(name)) {
      issues.push({
        severity: "error",
        code: "MANIFEST_EXTRA_FILE",
        message: `manifest.json lists "${name}" which is not in the archive.`,
      });
    }
  }
  return manifest;
}

function checkSignatureEntry(
  sigBytes: Uint8Array | undefined,
  manifestBytes: Uint8Array | undefined,
  passJson: Record<string, unknown> | null,
  now: Date,
  trustedRoot: string | X509Certificate | undefined,
  issues: InspectIssue[]
): InspectedSignature | null {
  if (!sigBytes) {
    issues.push({
      severity: "error",
      code: "MISSING_SIGNATURE",
      message: "Archive is missing the detached PKCS#7 signature file.",
    });
    return null;
  }
  let signature: InspectedSignature;
  let rootVerified: boolean;
  try {
    ({ rootVerified, signature } = inspectSignature(
      sigBytes,
      manifestBytes,
      now,
      trustedRoot
    ));
  } catch (error) {
    issues.push({
      severity: "error",
      code: "INVALID_SIGNATURE",
      message: `Could not parse PKCS#7 signature: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }
  if (!signature.detached) {
    issues.push({
      severity: "error",
      code: "SIGNATURE_NOT_DETACHED",
      message: "PKCS#7 signature must be detached.",
    });
  }
  if (!signature.valid) {
    issues.push({
      severity: "error",
      code: "INVALID_SIGNATURE",
      message:
        "Detached PKCS#7 signature does not verify against manifest.json.",
    });
  }
  if (signature.signer?.expired) {
    issues.push({
      severity: "error",
      code: "SIGNER_CERT_EXPIRED",
      message: `Signing certificate is expired or not yet valid (${signature.signer.validFrom} – ${signature.signer.validTo}).`,
    });
  }
  if (!signature.chainValid) {
    issues.push({
      severity: "warning",
      code: "INCOMPLETE_CERT_CHAIN",
      message:
        "Embedded certificate chain did not verify signerCert against an embedded WWDR intermediate.",
    });
  }
  if (trustedRoot !== undefined && !rootVerified) {
    issues.push({
      severity: "error",
      code: "UNTRUSTED_ROOT",
      message:
        "Embedded certificate chain does not verify against the provided trustedRoot certificate.",
    });
  }
  if (passJson && signature.signer) {
    const { passTypeIdentifier: uid, teamId: ou } = signature.signer;
    if (uid && passJson.passTypeIdentifier !== uid) {
      issues.push({
        severity: "error",
        code: "PASS_TYPE_ID_MISMATCH",
        message: `pass.json passTypeIdentifier "${String(passJson.passTypeIdentifier)}" does not match signer certificate UID "${uid}". iOS will silently reject this pass.`,
      });
    }
    if (ou && passJson.teamIdentifier !== ou) {
      issues.push({
        severity: "error",
        code: "TEAM_ID_MISMATCH",
        message: `pass.json teamIdentifier "${String(passJson.teamIdentifier)}" does not match signer certificate OU "${ou}". iOS will silently reject this pass.`,
      });
    }
  }
  return signature;
}

/**
 * Inspects a signed `.pkpass` archive without needing Apple devices or Xcode.
 *
 * Checks ZIP integrity, required files (`pass.json`, `manifest.json`,
 * `signature`, `icon.png`), SHA-1 manifest hashes, detached PKCS#7 signature
 * and certificate chain, certificate `UID`/`OU` match against `pass.json`,
 * and common silent iOS rejection pitfalls.
 */
export function inspectPkpass(
  bytes: Uint8Array,
  options: { now?: Date; trustedRoot?: string | X509Certificate } = {}
): InspectedPkpass {
  const now = options.now ?? new Date();
  const issues: InspectIssue[] = [];
  let entries: Map<string, Uint8Array>;
  let duplicates: string[];
  try {
    ({ duplicates, entries } = readZip(bytes));
  } catch (error) {
    issues.push({
      severity: "error",
      code: "INVALID_ZIP",
      message:
        error instanceof Error ? error.message : "Could not read ZIP archive.",
    });
    return {
      ok: false,
      sizeBytes: bytes.length,
      files: [],
      passJson: null,
      manifest: null,
      signature: null,
      issues,
    };
  }
  for (const name of duplicates) {
    issues.push({
      severity: "error",
      code: "DUPLICATE_ZIP_ENTRY",
      message: `ZIP archive contains duplicate entry "${name}"; later copies were ignored.`,
    });
  }

  const files: InspectedFile[] = [...entries.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, data]) => ({
      name,
      bytes: data.length,
      sha1: hash("sha1", data, "hex"),
      png: name.endsWith(".png") ? readPngSize(data) : undefined,
    }));

  const passJson = checkPassJson(entries.get("pass.json"), issues);
  checkImages(entries, files, issues);
  const manifestBytes = entries.get("manifest.json");
  const manifest = checkManifest(manifestBytes, entries, files, issues);
  const signature = checkSignatureEntry(
    entries.get("signature"),
    manifestBytes,
    passJson,
    now,
    options.trustedRoot,
    issues
  );

  return {
    ok: !issues.some((i) => i.severity === "error"),
    sizeBytes: bytes.length,
    files,
    passJson,
    manifest,
    signature,
    issues,
  };
}

/**
 * Decodes and checks a Google Wallet save JWT (or full `https://pay.google.com/gp/v/save/<jwt>` URL).
 */
export function inspectGoogleJwt(jwtOrUrl: string): InspectedGoogleJwt {
  const prefix = GOOGLE_SAVE_PREFIX;
  const jwt = jwtOrUrl.startsWith(prefix)
    ? jwtOrUrl.slice(prefix.length)
    : jwtOrUrl.trim();
  const issues: InspectIssue[] = [];
  const parts = jwt.split(".");
  const [rawHeader, rawPayload, rawSig] = parts;
  if (parts.length !== 3 || !(rawHeader && rawPayload && rawSig)) {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_FORMAT",
      message: "Expected a 3-segment compact JWS (header.payload.signature).",
    });
    return {
      ok: false,
      header: null,
      payload: null,
      saveUrl: `${prefix}${jwt}`,
      issues,
    };
  }
  if (!parts.every((part) => JWT_SEGMENT_PATTERN.test(part))) {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_FORMAT",
      message:
        "JWT segments must be un-padded base64url strings ([A-Za-z0-9_-]).",
    });
    return {
      ok: false,
      header: null,
      payload: null,
      saveUrl: `${prefix}${jwt}`,
      issues,
    };
  }

  const decodeSegment = (segment: string): Record<string, unknown> | null => {
    try {
      return parseJsonObject(Buffer.from(segment, "base64url"));
    } catch {
      return null;
    }
  };
  const header = decodeSegment(rawHeader);
  const payload = decodeSegment(rawPayload);
  if (!header) {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_HEADER",
      message: "JWT header is not a base64url-encoded JSON object.",
    });
  }
  if (!payload) {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_PAYLOAD",
      message: "JWT payload is not a base64url-encoded JSON object.",
    });
  }

  if (header && header.alg !== "RS256") {
    issues.push({
      severity: "error",
      code: "UNEXPECTED_ALG",
      message: `Google Wallet save JWTs require alg "RS256", got ${JSON.stringify(header.alg)}.`,
    });
  }
  if (payload) {
    if (payload.aud !== "google") {
      issues.push({
        severity: "error",
        code: "INVALID_AUD",
        message: `Expected aud "google", got ${JSON.stringify(payload.aud)}.`,
      });
    }
    if (payload.typ !== "savetowallet") {
      issues.push({
        severity: "error",
        code: "INVALID_TYP",
        message: `Expected typ "savetowallet", got ${JSON.stringify(payload.typ)}.`,
      });
    }
    if (typeof payload.iss !== "string" || !payload.iss) {
      issues.push({
        severity: "error",
        code: "MISSING_ISS",
        message: "JWT payload is missing service-account iss claim.",
      });
    }
    if (
      typeof payload.payload !== "object" ||
      payload.payload === null ||
      Object.keys(payload.payload).length === 0
    ) {
      issues.push({
        severity: "error",
        code: "EMPTY_WALLET_PAYLOAD",
        message: "JWT payload.payload contains no Google Wallet objects.",
      });
    }
    if (jwt.length > 1800) {
      issues.push({
        severity: "warning",
        code: "LARGE_SAVE_URL",
        message: `Save JWT is ${jwt.length} characters; very long save URLs can hit browser URL limits.`,
      });
    }
  }

  return {
    ok: !issues.some((i) => i.severity === "error"),
    header,
    payload,
    saveUrl: `${prefix}${jwt}`,
    issues,
  };
}

/** Outcome of {@link validateTemplateInput}. */
export type TemplateValidationResult =
  | {
      content?: ParsedContent;
      ok: true;
      template: ParsedTemplate;
    }
  | {
      code: string;
      issues: readonly WalletValidationIssue[];
      message: string;
      ok: false;
    };

/**
 * Validates a template (and optional recipient content) using passlet's exact
 * schema without requiring signing credentials or network calls.
 * Useful for AI agents, CI checks, and dry-run previews.
 */
export function validateTemplateInput(
  template: unknown,
  content?: unknown
): TemplateValidationResult {
  try {
    const parsedTemplate = parseUnknownTemplate(template);
    const parsedContent =
      content === undefined ? undefined : parseUnknownContent(content);
    return { ok: true, template: parsedTemplate, content: parsedContent };
  } catch (error) {
    if (error instanceof WalletError) {
      return {
        ok: false,
        code: error.code,
        message: error.message,
        issues: error.issues ?? [],
      };
    }
    throw error;
  }
}
