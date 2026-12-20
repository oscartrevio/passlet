<!-- Auto-generated from packages/passlet/src/errors.ts by bun --filter passlet generate-docs. Do not edit by hand. -->

# Errors

Every expected failure from `new Wallet()`, template factories, `create()`, `createBundle()`, `update()`, `publish()`, `expire()`, and `sendMessage()` throws a `WalletError`.

Branch on `error.code`, never on `error.message`.

```ts
import { WalletError } from "passlet";

try {
  const pass = await rewards.create({ serialNumber: "member-123" });
} catch (error) {
  if (error instanceof WalletError) {
    // error.code       — stable machine-readable code (see catalog below)
    // error.status     — upstream HTTP status when available, else catalog default
    // error.why        — what went wrong
    // error.fix        — what to change
    // error.issues     — every failing field path for *_CONFIG_INVALID
    // error.retryAfter — Retry-After delay in seconds from Google, when present
    // error.results    — { apple, google } PromiseSettledResult when both wallets are configured
  }
}
```

Never forward `error.cause`, signing keys, pass files, or JWTs to public logs or HTTP responses.

## Summary

| Code | Default HTTP status | Message |
| --- | --- | --- |
| `PASS_CONFIG_INVALID` | `400` | Invalid pass template. |
| `CREATE_CONFIG_INVALID` | `400` | Invalid recipient data. |
| `PASS_BUNDLE_INVALID` | `400` | Invalid pass bundle. |
| `APPLE_INVALID_SIGNER_CERT` | `500` | Invalid Apple signing certificate. |
| `APPLE_INVALID_SIGNER_KEY` | `500` | Invalid Apple signing key. |
| `APPLE_INVALID_WWDR` | `500` | Invalid Apple WWDR certificate. |
| `APPLE_SIGNING_FAILED` | `500` | Apple pass signing failed. |
| `APPLE_MISSING_ICON` | `400` | Apple pass icon is missing. |
| `APPLE_BOARDING_MISSING_TRANSIT_TYPE` | `400` | Boarding pass transit type is missing. |
| `APPLE_WEB_SERVICE_INVALID` | `500` | Invalid Apple web service configuration. |
| `APPLE_PUSH_FAILED` | `502` | Apple push notification failed. |
| `APPLE_REGISTRATIONS_FAILED` | `500` | Apple device registrations could not be read or removed. |
| `UPDATES_NOT_CONFIGURED` | `500` | Pass updates are not configured. |
| `PASS_NOT_FOUND` | `404` | Pass not found. |
| `APPLE_APP_LAUNCH_URL_REQUIRES_STORE_IDS` | `400` | Associated App Store identifiers are missing. |
| `GOOGLE_INVALID_PRIVATE_KEY` | `500` | Invalid Google service-account private key. |
| `GOOGLE_SIGNING_FAILED` | `500` | Google JWT signing failed. |
| `GOOGLE_API_ERROR` | `502` | Google rejected the Wallet request. |
| `GOOGLE_AUTH_FAILED` | `401` | Google authentication failed. |
| `GOOGLE_ACCESS_DENIED` | `403` | Google denied access to the issuer. |
| `GOOGLE_NOT_FOUND` | `404` | Google Wallet resource was not found. |
| `GOOGLE_CONFLICT` | `409` | Google Wallet resource already exists. |
| `GOOGLE_RATE_LIMITED` | `429` | Google request quota was exceeded. |
| `GOOGLE_UNAVAILABLE` | `503` | Google Wallet is temporarily unavailable. |
| `GOOGLE_NETWORK_ERROR` | `502` | Could not reach Google. |
| `GOOGLE_INVALID_RESPONSE` | `502` | Google returned an invalid response. |
| `GOOGLE_NOT_CONFIGURED` | `500` | Google Wallet is not configured. |
| `GOOGLE_MISSING_LOGO` | `400` | Google Wallet logo is missing. |
| `GOOGLE_FLIGHT_MISSING_CLASS_FIELDS` | `400` | Google flight details are incomplete. |
| `GOOGLE_FLIGHT_MISSING_PASSENGER_NAME` | `400` | Google flight passenger name is missing. |
| `IMAGE_FETCH_NETWORK_ERROR` | `502` | Could not download the image. |
| `IMAGE_FETCH_FAILED` | `502` | The image server rejected the download. |

## Catalog

### `PASS_CONFIG_INVALID`

- **Default status:** `400`
- **Message:** Invalid pass template.
- **Why:** The template does not satisfy the pass schema.
- **Fix:** Correct each field listed in issues before constructing the template.

### `CREATE_CONFIG_INVALID`

- **Default status:** `400`
- **Message:** Invalid recipient data.
- **Why:** The issuance or update data does not satisfy the recipient schema.
- **Fix:** Correct each field listed in issues before retrying the operation.

### `PASS_BUNDLE_INVALID`

- **Default status:** `400`
- **Message:** Invalid pass bundle.
- **Why:** createBundle needs 1 to 10 passes with distinct serial numbers, and Apple caps a bundle at 150 MB.
- **Fix:** Split the batch, give every pass its own serialNumber, or shrink the images.

### `APPLE_INVALID_SIGNER_CERT`

- **Default status:** `500`
- **Message:** Invalid Apple signing certificate.
- **Why:** signerCert could not be parsed as a PEM certificate, or its Pass Type ID (UID) or Team ID (OU) does not match passTypeIdentifier / teamId.
- **Fix:** Export the Pass Type ID certificate matching passTypeIdentifier and teamId as PEM and pass its contents as signerCert.

### `APPLE_INVALID_SIGNER_KEY`

- **Default status:** `500`
- **Message:** Invalid Apple signing key.
- **Why:** signerKey is missing, is not an unencrypted RSA PEM private key, or does not match signerCert; or signer.digestAlgorithm is neither sha256 nor sha1.
- **Fix:** Export the private key matching signerCert as unencrypted PEM, or set signer.digestAlgorithm to sha256.

### `APPLE_INVALID_WWDR`

- **Default status:** `500`
- **Message:** Invalid Apple WWDR certificate.
- **Why:** wwdr could not be parsed as a PEM certificate, or is not the intermediate that issued signerCert.
- **Fix:** Download the Apple WWDR intermediate that issued your Pass Type ID certificate (G4 for current certificates) and convert DER to PEM.

### `APPLE_SIGNING_FAILED`

- **Default status:** `500`
- **Message:** Apple pass signing failed.
- **Why:** The signer could not produce the pass's detached PKCS#7 signature.
- **Fix:** Check the certificate/key pair; for an external signer, check the digest and RSA padding.

### `APPLE_MISSING_ICON`

- **Default status:** `400`
- **Message:** Apple pass icon is missing.
- **Why:** Apple Wallet requires an icon on every pass.
- **Fix:** Set apple.icon to PNG bytes or an accessible image URL, with an @2x variant.

### `APPLE_BOARDING_MISSING_TRANSIT_TYPE`

- **Default status:** `400`
- **Message:** Boarding pass transit type is missing.
- **Why:** Apple boarding passes require a transitType.
- **Fix:** Set transitType to air, train, bus, boat, or generic.

### `APPLE_WEB_SERVICE_INVALID`

- **Default status:** `500`
- **Message:** Invalid Apple web service configuration.
- **Why:** apple.webService needs an http(s) url, a secret of 32 or more characters, and push credentials when apple.signer is used.
- **Fix:** Use a stable HTTPS url, generate a secret with `openssl rand -base64 32`, and set webService.push when signing with an external signer.

### `APPLE_PUSH_FAILED`

- **Default status:** `502`
- **Message:** Apple push notification failed.
- **Why:** APNs rejected the connection or certificate, so registered devices were not told about the update.
- **Fix:** Check that the push certificate is a valid Pass Type ID certificate for passTypeIdentifier and that the server can reach api.push.apple.com:443.

### `APPLE_REGISTRATIONS_FAILED`

- **Default status:** `500`
- **Message:** Apple device registrations could not be read or removed.
- **Why:** apple.webService.registrations threw or rejected while wallet.update() read a pass's devices or removed the ones APNs reported as gone.
- **Fix:** Check your registrations storage; cause holds its error. Retry the update once it is reachable.

### `UPDATES_NOT_CONFIGURED`

- **Default status:** `500`
- **Message:** Pass updates are not configured.
- **Why:** wallet.update() needs a load function to read the pass's current content.
- **Fix:** Pass load to new Wallet() before calling update().

### `PASS_NOT_FOUND`

- **Default status:** `404`
- **Message:** Pass not found.
- **Why:** load returned null for this serial number.
- **Fix:** Check the serial number, and that load finds passes your app has issued.

### `APPLE_APP_LAUNCH_URL_REQUIRES_STORE_IDS`

- **Default status:** `400`
- **Message:** Associated App Store identifiers are missing.
- **Why:** Apple requires associatedStoreIdentifiers when appLaunchURL is set.
- **Fix:** Set apple.associatedStoreIdentifiers to your app's numeric App Store IDs.

### `GOOGLE_INVALID_PRIVATE_KEY`

- **Default status:** `500`
- **Message:** Invalid Google service-account private key.
- **Why:** privateKey could not be imported as a PEM RSA private key.
- **Fix:** Use private_key unchanged from the service-account JSON, not the filename or entire JSON.

### `GOOGLE_SIGNING_FAILED`

- **Default status:** `500`
- **Message:** Google JWT signing failed.
- **Why:** The service-account key could not sign the OAuth assertion or Wallet JWT.
- **Fix:** Check that the service-account key is a valid RSA private key usable with RS256.

### `GOOGLE_API_ERROR`

- **Default status:** `502`
- **Message:** Google rejected the Wallet request.
- **Why:** The Wallet API returned an error not covered by a more specific code.
- **Fix:** Check status and verify the pass fields against Google's resource requirements.

### `GOOGLE_AUTH_FAILED`

- **Default status:** `401`
- **Message:** Google authentication failed.
- **Why:** Google rejected the service-account assertion or access token.
- **Fix:** Check clientEmail, the active service-account key, and the system clock.

### `GOOGLE_ACCESS_DENIED`

- **Default status:** `403`
- **Message:** Google denied access to the issuer.
- **Why:** The credentials do not have permission to perform this Wallet operation.
- **Fix:** Enable the Wallet API and grant the service-account email Developer access to your issuer.

### `GOOGLE_NOT_FOUND`

- **Default status:** `404`
- **Message:** Google Wallet resource was not found.
- **Why:** The requested class or saved pass object does not exist for this issuer.
- **Fix:** Check the issuer, template ID, and serial number; a pass must be saved before updating it.

### `GOOGLE_CONFLICT`

- **Default status:** `409`
- **Message:** Google Wallet resource already exists.
- **Why:** Another resource already uses the requested ID.
- **Fix:** Use the existing resource or a different ID; publish shared template changes explicitly.

### `GOOGLE_RATE_LIMITED`

- **Default status:** `429`
- **Message:** Google request quota was exceeded.
- **Why:** Google is limiting requests for the issuer or project.
- **Fix:** Reduce request volume and wait before retrying; respect retryAfter when provided.

### `GOOGLE_UNAVAILABLE`

- **Default status:** `503`
- **Message:** Google Wallet is temporarily unavailable.
- **Why:** Google returned a server error.
- **Fix:** Retry later with backoff and respect retryAfter when provided.

### `GOOGLE_NETWORK_ERROR`

- **Default status:** `502`
- **Message:** Could not reach Google.
- **Why:** The OAuth or Wallet request failed before a complete response could be read.
- **Fix:** Check DNS, TLS, proxies, and network access to Google's OAuth and Wallet endpoints.

### `GOOGLE_INVALID_RESPONSE`

- **Default status:** `502`
- **Message:** Google returned an invalid response.
- **Why:** A successful response was malformed or missing required data.
- **Fix:** Check for an upstream service or proxy failure before retrying.

### `GOOGLE_NOT_CONFIGURED`

- **Default status:** `500`
- **Message:** Google Wallet is not configured.
- **Why:** A Google-only operation (publish, expire or sendMessage) was requested without Google credentials.
- **Fix:** Configure google credentials on Wallet before calling publish(), expire() or sendMessage().

### `GOOGLE_MISSING_LOGO`

- **Default status:** `400`
- **Message:** Google Wallet logo is missing.
- **Why:** Google loyalty and transit classes require a publicly accessible logo URL.
- **Fix:** Set google.logo to a hosted image URL; image bytes are not supported by Google.

### `GOOGLE_FLIGHT_MISSING_CLASS_FIELDS`

- **Default status:** `400`
- **Message:** Google flight details are incomplete.
- **Why:** The flight class is missing required header or departure data.
- **Fix:** Set carrier, flightNumber, origin, destination, and departure on the boardingPass template.

### `GOOGLE_FLIGHT_MISSING_PASSENGER_NAME`

- **Default status:** `400`
- **Message:** Google flight passenger name is missing.
- **Why:** Google requires passengerName on each flight pass object.
- **Fix:** Set values.passengerName when issuing the flight pass.

### `IMAGE_FETCH_NETWORK_ERROR`

- **Default status:** `502`
- **Message:** Could not download the image.
- **Why:** The image request failed, or took over 10 seconds, before its bytes could be read.
- **Fix:** Check the image URL and network access, or supply Apple image bytes directly.

### `IMAGE_FETCH_FAILED`

- **Default status:** `502`
- **Message:** The image server rejected the download.
- **Why:** The image URL returned a non-success HTTP status.
- **Fix:** Check that the URL is accessible and has not expired; inspect status for the response code.
