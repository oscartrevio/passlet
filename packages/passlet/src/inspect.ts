import { hash, verify, X509Certificate } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";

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

/** Reads stored (method 0) and deflated (method 8) ZIP archives using Node built-ins only. */
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory scanning backwards from the tail.
  let eocd = -1;
  const minOffset = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL_DIRECTORY) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error("Not a ZIP archive (missing end of central directory)");
  }

  const entryCount = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();

  for (let i = 0; i < entryCount; i++) {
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
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) {
      continue;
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

    let data: Uint8Array;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      data = new Uint8Array(inflateRawSync(raw));
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${method} for "${name}"`
      );
    }
    if (data.length !== uncompressedSize || crc32(data) !== expectedCrc) {
      throw new Error(`CRC or length mismatch for "${name}"`);
    }
    files.set(name, data);
  }
  return files;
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

function subjectAttr(
  cert: X509Certificate,
  key: "UID" | "OU"
): string | undefined {
  const prefix = `${key}=`;
  for (const line of cert.subject.split("\n")) {
    if (line.startsWith(prefix)) {
      return line.slice(prefix.length);
    }
  }
  return undefined;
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

function resolveSignerChain(certs: readonly X509Certificate[], now: Date) {
  const signerCert =
    certs.find((c) => !c.ca) ??
    certs.find(
      (c) => !certs.some((other) => other !== c && other.checkIssued(c))
    ) ??
    certs[0];
  const issuerCert = signerCert
    ? certs.find((c) => c !== signerCert && signerCert.checkIssued(c))
    : undefined;
  const nowMs = now.getTime();
  const expired = signerCert
    ? nowMs > Date.parse(signerCert.validTo) ||
      nowMs < Date.parse(signerCert.validFrom)
    : true;
  const chainValid = Boolean(
    signerCert &&
    issuerCert &&
    signerCert.verify(issuerCert.publicKey) &&
    !expired
  );
  return { chainValid, expired, signerCert };
}

function inspectSignature(
  sigDer: Uint8Array,
  manifestBytes: Uint8Array | undefined,
  now: Date
): InspectedSignature {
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
  const siParts = derChildren(signerInfo);
  const digestAlgSeq = siParts[2] ? derChildren(siParts[2]) : [];
  const digestOid = digestAlgSeq[0] ? decodeOid(digestAlgSeq[0]) : "";
  const digestAlgorithm =
    digestOid === "1.3.14.3.2.26" || digestOid === "2.16.840.1.101.3.4.2.1"
      ? DIGEST_OIDS[digestOid]
      : digestOid;

  const signedAttrsNode = siParts.find((p) => p.tag === 0xa0);
  const { hasContentType, messageDigestHex } =
    parseSignedAttrs(signedAttrsNode);
  const { chainValid, expired, signerCert } = resolveSignerChain(certs, now);
  const valid = verifyCmsDigestAndRsa({
    signerCert,
    signedAttrsNode,
    signatureValue: siParts.at(-1),
    manifestBytes,
    hasContentType,
    messageDigestHex,
    digestAlgorithm,
  });

  return {
    digestAlgorithm,
    detached,
    chainValid,
    valid,
    signer: signerCert
      ? {
          subject: signerCert.subject,
          issuer: signerCert.issuer,
          passTypeIdentifier: subjectAttr(signerCert, "UID"),
          teamId: subjectAttr(signerCert, "OU"),
          validFrom: signerCert.validFrom,
          validTo: signerCert.validTo,
          expired,
        }
      : undefined,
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

function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | null {
  const parsed: unknown = JSON.parse(decoder.decode(bytes));
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    // SAFETY: Verified non-null, non-array JSON object above.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- narrowed JSON object
    return parsed as Record<string, unknown>;
  }
  return null;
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
    return null;
  }
  const manifest: Record<string, string> = {};
  for (const [key, val] of Object.entries(parsed)) {
    if (typeof val === "string") {
      manifest[key] = val;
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
  try {
    signature = inspectSignature(sigBytes, manifestBytes, now);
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
  options: { now?: Date } = {}
): InspectedPkpass {
  const now = options.now ?? new Date();
  const issues: InspectIssue[] = [];
  let entries: Map<string, Uint8Array>;
  try {
    entries = readZip(bytes);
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
  const prefix = "https://pay.google.com/gp/v/save/";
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

  let header: Record<string, unknown> | null = null;
  let payload: Record<string, unknown> | null = null;
  try {
    header = parseJsonObject(Buffer.from(rawHeader, "base64url"));
  } catch {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_HEADER",
      message: "JWT header is not valid base64url JSON.",
    });
  }
  try {
    payload = parseJsonObject(Buffer.from(rawPayload, "base64url"));
  } catch {
    issues.push({
      severity: "error",
      code: "INVALID_JWT_PAYLOAD",
      message: "JWT payload is not valid base64url JSON.",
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
