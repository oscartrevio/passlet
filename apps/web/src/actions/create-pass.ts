"use server";

import { randomUUID } from "node:crypto";

import { headers } from "next/headers";
import { field } from "passlet";

import { COLORS, PATTERNS } from "@/lib/data";
import type { ColorValue, PatternType } from "@/lib/data";
import type { StripImages } from "@/lib/patterns";
import { checkRateLimit, recordPassCreated } from "@/lib/rate-limit";
import { SITE_MANIFEST } from "@/lib/site";
import { getWallet } from "@/lib/wallet";
import type { WalletProvider } from "@/types/pass";

import { version } from "../../../../packages/passlet/package.json";

interface CreatePassInput {
  banner?: StripImages;
  colorValue: ColorValue;
  /** When the pass was made, already formatted in the visitor's locale. */
  created: string;
  memberName: string;
  memberNo: string;
  pattern: PatternType;
  provider: WalletProvider;
  since: string;
}

interface CreatePassResult {
  appleBytes?: number[];
  googleJwt?: string;
}

const APPLE_ICON_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7nWJ0AAAAASUVORK5CYII=";

const MAX_MEMBER_NAME_LENGTH = 64;
// 512 KB of base64 text per strip slot is far above the real 1x/2x/3x PNGs
// (rendered by the playground) while keeping request payloads bounded.
const MAX_BANNER_BASE64_CHARS = 512 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47] as const;

function parseProvider(value: unknown): WalletProvider {
  if (value === "apple" || value === "google") {
    return value;
  }
  throw new Error("Unknown wallet provider.");
}

function readStripImage(value: unknown, slot: string): Buffer {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing ${slot} image.`);
  }
  if (value.length > MAX_BANNER_BASE64_CHARS) {
    throw new Error(`${slot} image is too large.`);
  }
  const bytes = Buffer.from(value, "base64");
  // Node's base64 decoder is lenient, so check the magic bytes (PNG signature)
  // explicitly instead of trusting that the text decoded to a real image.
  if (
    bytes.length < PNG_SIGNATURE.length ||
    PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)
  ) {
    throw new Error(`${slot} image must be a PNG.`);
  }
  return bytes;
}

function readBanner(banner: StripImages | undefined) {
  return banner
    ? {
        base: readStripImage(banner.base, "Strip"),
        retina: readStripImage(banner.retina, "Retina strip"),
        superRetina: readStripImage(banner.superRetina, "Super Retina strip"),
      }
    : undefined;
}

export async function createPassAction(
  input: CreatePassInput
): Promise<CreatePassResult> {
  // Throttle by client IP so the public playground can't be scripted to spam
  // Apple signing (CPU) or the Google Wallet API (writes to the real issuer).
  // Prefer proxy-set headers and the right-most `x-forwarded-for` hop; the
  // left-most entry is attacker-controlled on many proxies.
  const hdrs = await headers();
  const ip =
    hdrs.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ??
    hdrs.get("x-real-ip")?.trim() ??
    hdrs.get("x-forwarded-for")?.split(",").at(-1)?.trim() ??
    "unknown";
  const allowed = await checkRateLimit(ip);
  if (!allowed) {
    throw new Error(
      "You're creating passes too quickly. Please wait a minute and try again."
    );
  }

  const provider = parseProvider(input.provider);

  const color = COLORS.find((c) => c.value === input.colorValue);
  const pattern = PATTERNS.find((p) => p.value === input.pattern);
  if (!(color && pattern)) {
    throw new Error("Unknown colour or pattern.");
  }

  const memberName = input.memberName.trim().slice(0, MAX_MEMBER_NAME_LENGTH);
  if (memberName.length === 0) {
    throw new Error("Enter a name for the pass.");
  }

  const strip = readBanner(input.banner);
  const wallet = getWallet(provider);

  const google = provider === "google";
  // Google fetches the hero image itself, so pin its origin to the canonical
  // deployment URL instead of request headers (which a caller can spoof).
  // Docs: https://developers.google.com/wallet/generic/guides/loyalty
  const hero = `${SITE_MANIFEST.url}/hero/${color.value}/${pattern.value}`;

  const pass = wallet.loyalty({
    // Google keeps the colour and hero on the class, so each design gets one
    // class shared by every visitor who picks it; the member number lives on
    // the pass object. Existing classes are never rewritten, so the colours
    // come from COLORS rather than the request.
    id: `passlet-${color.value}-${pattern.value}`,
    // Google shows issuerName beside the logo and name as the big title, so
    // "Passlet" twice there; Apple uses name as the organisation name.
    name: google ? "Member card" : "Passlet",
    color: color.color,
    fields: [
      field.header("memberId", "ID"),
      field.secondary("member", "Member"),
      field.secondary("since", "Since"),
      // Back of the pass: Apple's (i) details screen, Google's text modules.
      // Apple turns attributedValue into links; Google gets google.links.
      field.back("design", "Your design"),
      field.back("created", "Created"),
      field.back("about", "About passlet", {
        value: "One API for Apple Wallet and Google Wallet passes.",
        attributedValue: `One API for Apple Wallet and Google Wallet passes.\n<a href="${SITE_MANIFEST.url}">Website</a> · <a href="${SITE_MANIFEST.github}">GitHub</a> · <a href="https://www.npmjs.com/package/passlet">npm</a>`,
      }),
      field.back(
        "terms",
        "Terms",
        "This is a demo pass. It opens no doors, earns no points and never expires. It just looks good in your Wallet."
      ),
      field.back("builtBy", "Made by", {
        value: "Oscar Treviño",
        attributedValue: '<a href="https://www.oscartrev.io">Oscar Treviño</a>',
      }),
      field.back("serial", "Serial number"),
      field.back(
        "generator",
        "Generated by",
        `passlet v${version} · a loyalty pass (storeCard on Apple, loyaltyObject on Google)`
      ),
    ],
    apple: {
      logoText: "Passlet",
      icon: Buffer.from(APPLE_ICON_BASE64, "base64"),
      strip,
      foregroundColor: color.text,
      labelColor: color.text,
    },
    google: {
      logo: process.env.GOOGLE_LOGO_URL,
      issuerName: "Passlet",
      hero,
      links: [
        { uri: SITE_MANIFEST.url, description: "Website" },
        { uri: SITE_MANIFEST.github, description: "GitHub" },
        { uri: "https://www.npmjs.com/package/passlet", description: "npm" },
        { uri: "https://www.oscartrev.io", description: "Oscar Treviño" },
      ],
    },
  });

  // Google object IDs only accept alphanumerics and a few punctuation marks,
  // so use 16 hex chars from a UUID (no hyphens, unlike a timestamp that can
  // collide under concurrent requests) to keep the serial Google-safe.
  const serial = randomUUID().replaceAll("-", "").slice(0, 16);
  const serialNumber = `passlet-${serial}`;
  const issued = await pass.create({
    serialNumber,
    values: {
      memberId: input.memberNo,
      member: memberName,
      since: input.since,
      design: `${color.label} · ${pattern.label}`,
      created: input.created,
      serial,
    },
    barcode: {
      format: "QR",
      value: "https://github.com/oscartrevio/passlet",
      // Google's default card has no free text slot except under the QR.
      altText: google ? `Member since ${input.since}` : "",
    },
  });

  // Only non-identifying design metadata is recorded — never the member name.
  await recordPassCreated({
    color: color.value,
    pattern: pattern.value,
    provider,
  });

  return {
    appleBytes:
      provider === "apple" && issued.apple ? [...issued.apple] : undefined,
    googleJwt: provider === "google" ? (issued.google ?? undefined) : undefined,
  };
}
