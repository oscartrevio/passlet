# Credentials

Passlet takes credentials as PEM strings in memory — never file paths — so they work identically from environment variables, secret managers, or files read at startup.

Literal `\n` escapes in environment variables are restored automatically for both Apple and Google PEM inputs.

## Apple Wallet

Apple requires five fields (or an [external signer](./deploying.md#external-signers) instead of `signerKey`):

| Option | Env variable | Source |
| --- | --- | --- |
| `passTypeIdentifier` | `APPLE_PASS_TYPE_IDENTIFIER` | Pass Type ID, e.g. `pass.com.yourcompany.rewards` |
| `teamId` | `APPLE_TEAM_ID` | 10-character Apple Developer Team ID |
| `signerCert` | `APPLE_SIGNER_CERT` | PEM contents of the Pass Type ID certificate |
| `signerKey` | `APPLE_SIGNER_KEY` | Unencrypted RSA PEM private key matching `signerCert` |
| `wwdr` | `APPLE_WWDR` | PEM contents of the Apple WWDR intermediate that issued `signerCert` (G4 for current certs) |

### Generating the PEM files

1. Create a [Pass Type ID](https://developer.apple.com/account/resources/identifiers/list/passTypeId) and generate its signing certificate in the Apple Developer portal.
2. Export the certificate and private key from Keychain Access as `certificate.p12`, then convert to PEM:

```sh
openssl pkcs12 -in certificate.p12 -clcerts -nokeys -out signerCert.pem
openssl pkcs12 -in certificate.p12 -nocerts -nodes -out signerKey.pem
```

3. Download the [Apple WWDR G4 certificate](https://www.apple.com/certificateauthority/) (`AppleWWDRCAG4.cer`, DER format) and convert it to PEM:

```sh
openssl x509 -inform der -in AppleWWDRCAG4.cer -out wwdr.pem
```

### Eager validation

`new Wallet()` immediately verifies that:

- `signerCert` and `wwdr` parse as valid X.509 PEM certificates.
- `wwdr` issued and signed `signerCert` (`APPLE_INVALID_WWDR`).
- `signerKey` is an unencrypted RSA key matching `signerCert` (`APPLE_INVALID_SIGNER_KEY`).
- When `signerCert` carries Apple's `UID` and `OU` subject attributes, they match `passTypeIdentifier` and `teamId` (`APPLE_INVALID_SIGNER_CERT`) — preventing silent iOS rejections.

## Google Wallet

Google requires three fields from a Google Cloud service account key JSON:

| Option | Env variable | Source |
| --- | --- | --- |
| `issuerId` | `GOOGLE_ISSUER_ID` | Google Pay & Wallet Console → Google Wallet API → Settings |
| `clientEmail` | `GOOGLE_CLIENT_EMAIL` | `client_email` from the service-account JSON key |
| `privateKey` | `GOOGLE_PRIVATE_KEY` | `private_key` from the same JSON key (PKCS#8 or PKCS#1 RSA PEM) |

Optional: set `origins` to the list of origins (e.g. `["https://example.com"]`) that embed an "Add to Google Wallet" web button.

### Setup checklist

1. Create an issuer account in the [Google Pay & Wallet Console](https://pay.google.com/business/console).
2. Enable the **Google Wallet API** in Google Cloud and create a service account with a JSON key.
3. In the Wallet Console → **Users**, invite `client_email` with **Developer** access. Missing this step causes `GOOGLE_ACCESS_DENIED` (`403`).

## Verifying your `.env`

Run `npx passlet doctor` (or `npx passlet doctor --env path/to/.env --json`) to validate your Apple chain, certificate expiry, Google RSA key, and `GOOGLE_LOGO_URL` reachability before deploying.
