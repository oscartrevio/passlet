import { Wallet } from "passlet";

import type { WalletProvider } from "@/types/pass";

function readAppleCredentials() {
  const passTypeIdentifier = process.env.APPLE_PASS_TYPE_IDENTIFIER;
  const teamId = process.env.APPLE_TEAM_ID;
  const signerCert = process.env.APPLE_SIGNER_CERT;
  const signerKey = process.env.APPLE_SIGNER_KEY;
  const wwdr = process.env.APPLE_WWDR;
  if (!(passTypeIdentifier && teamId)) {
    return null;
  }
  if (!(signerCert && signerKey && wwdr)) {
    return null;
  }
  return { passTypeIdentifier, teamId, signerCert, signerKey, wwdr };
}

function readGoogleCredentials() {
  const issuerId = process.env.GOOGLE_ISSUER_ID;
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY;
  if (!(issuerId && clientEmail && privateKey)) {
    return null;
  }
  return { issuerId, clientEmail, privateKey };
}

type WalletInit =
  | { status: "failed"; error: unknown }
  | { status: "ok"; wallet: Wallet };

// A malformed credential for one provider must not crash module import and
// take the other provider down with it: capture each failure and only throw
// it when that provider is actually requested.
function initWallet<T extends object>(
  credentials: T | null,
  create: (credentials: T) => Wallet
): WalletInit | null {
  if (!credentials) {
    return null;
  }
  try {
    return { status: "ok", wallet: create(credentials) };
  } catch (error) {
    return { status: "failed", error };
  }
}

const appleCredentials = readAppleCredentials();
const googleCredentials = readGoogleCredentials();

// Reused across requests so X.509 certs, Google OAuth tokens, and Google class
// checks stay cached; null when credentials are absent (e.g. local/CI builds).
const appleWallet = initWallet(
  appleCredentials,
  (creds) => new Wallet({ apple: creds })
);
const googleWallet = initWallet(
  googleCredentials,
  (creds) => new Wallet({ google: creds })
);

const MISSING_ENV: Record<WalletProvider, readonly string[]> = {
  apple: [
    "APPLE_PASS_TYPE_IDENTIFIER",
    "APPLE_TEAM_ID",
    "APPLE_SIGNER_CERT",
    "APPLE_SIGNER_KEY",
    "APPLE_WWDR",
  ],
  google: ["GOOGLE_ISSUER_ID", "GOOGLE_CLIENT_EMAIL", "GOOGLE_PRIVATE_KEY"],
};

export function getWallet(provider: WalletProvider): Wallet {
  const init = provider === "apple" ? appleWallet : googleWallet;
  if (init?.status === "ok") {
    return init.wallet;
  }
  if (init?.status === "failed") {
    throw init.error instanceof Error
      ? init.error
      : new Error(String(init.error));
  }
  const keys = MISSING_ENV[provider];
  const missing = keys.find((key) => !process.env[key]) ?? keys[0];
  throw new Error(`Missing environment variable: ${missing}`);
}
