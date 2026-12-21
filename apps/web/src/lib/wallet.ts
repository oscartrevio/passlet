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

const appleCredentials = readAppleCredentials();
const googleCredentials = readGoogleCredentials();

// Reused across requests so X.509 certs, Google OAuth tokens, and Google class
// checks stay cached; null when credentials are absent (e.g. local/CI builds).
const appleWallet = appleCredentials
  ? new Wallet({ apple: appleCredentials })
  : null;

const googleWallet = googleCredentials
  ? new Wallet({ google: googleCredentials })
  : null;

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
  const wallet = provider === "apple" ? appleWallet : googleWallet;
  if (wallet) {
    return wallet;
  }
  const keys = MISSING_ENV[provider];
  const missing = keys.find((key) => !process.env[key]) ?? keys[0];
  throw new Error(`Missing environment variable: ${missing}`);
}
