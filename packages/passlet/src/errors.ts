/** One entry of {@link WALLET_ERROR_CODES}. */
export interface WalletErrorDefinition {
  /** What to change. */
  fix: string;
  /** Default `message` of the error. */
  message: string;
  /** Default HTTP status, used when no upstream status is known. */
  status: number;
  /** What went wrong. */
  why: string;
}

/** Every error code passlet throws, with its default status and guidance. */
export const WALLET_ERROR_CODES = {
  PASS_CONFIG_INVALID: {
    status: 400,
    message: "Invalid pass template.",
    why: "The template does not satisfy the pass schema.",
    fix: "Correct each field listed in issues before constructing the template.",
  },
  CREATE_CONFIG_INVALID: {
    status: 400,
    message: "Invalid recipient data.",
    why: "The issuance or update data does not satisfy the recipient schema.",
    fix: "Correct each field listed in issues before retrying the operation.",
  },
  PASS_BUNDLE_INVALID: {
    status: 400,
    message: "Invalid pass bundle.",
    why: "createBundle needs 1 to 10 passes with distinct serial numbers, and Apple caps a bundle at 150 MB.",
    fix: "Split the batch, give every pass its own serialNumber, or shrink the images.",
  },
  APPLE_INVALID_SIGNER_CERT: {
    status: 500,
    message: "Invalid Apple signing certificate.",
    why: "signerCert could not be parsed as a PEM certificate, or its Pass Type ID (UID) or Team ID (OU) does not match passTypeIdentifier / teamId.",
    fix: "Export the Pass Type ID certificate matching passTypeIdentifier and teamId as PEM and pass its contents as signerCert.",
  },
  APPLE_INVALID_SIGNER_KEY: {
    status: 500,
    message: "Invalid Apple signing key.",
    why: "signerKey is missing, is not an unencrypted RSA PEM private key, or does not match signerCert; or signer.digestAlgorithm is neither sha256 nor sha1.",
    fix: "Export the private key matching signerCert as unencrypted PEM, or set signer.digestAlgorithm to sha256.",
  },
  APPLE_INVALID_WWDR: {
    status: 500,
    message: "Invalid Apple WWDR certificate.",
    why: "wwdr could not be parsed as a PEM certificate, or is not the intermediate that issued signerCert.",
    fix: "Download the Apple WWDR intermediate that issued your Pass Type ID certificate (G4 for current certificates) and convert DER to PEM.",
  },
  APPLE_SIGNING_FAILED: {
    status: 500,
    message: "Apple pass signing failed.",
    why: "The signer could not produce the pass's detached PKCS#7 signature.",
    fix: "Check the certificate/key pair; for an external signer, check the digest and RSA padding.",
  },
  APPLE_MISSING_ICON: {
    status: 400,
    message: "Apple pass icon is missing.",
    why: "Apple Wallet requires an icon on every pass.",
    fix: "Set apple.icon to PNG bytes or an accessible image URL, with an @2x variant.",
  },
  APPLE_BOARDING_MISSING_TRANSIT_TYPE: {
    status: 400,
    message: "Boarding pass transit type is missing.",
    why: "Apple boarding passes require a transitType.",
    fix: "Set transitType to air, train, bus, boat, or generic.",
  },
  APPLE_WEB_SERVICE_INVALID: {
    status: 500,
    message: "Invalid Apple web service configuration.",
    why: "apple.webService needs an http(s) url, a secret of 32 or more characters, and push credentials when apple.signer is used.",
    fix: "Use a stable HTTPS url, generate a secret with `openssl rand -base64 32`, and set webService.push when signing with an external signer.",
  },
  APPLE_PUSH_FAILED: {
    status: 502,
    message: "Apple push notification failed.",
    why: "APNs rejected the connection or certificate, so registered devices were not told about the update.",
    fix: "Check that the push certificate is a valid Pass Type ID certificate for passTypeIdentifier and that the server can reach api.push.apple.com:443.",
  },
  APPLE_REGISTRATIONS_FAILED: {
    status: 500,
    message: "Apple device registrations could not be read or removed.",
    why: "apple.webService.registrations threw or rejected while wallet.update() read a pass's devices or removed the ones APNs reported as gone.",
    fix: "Check your registrations storage; cause holds its error. Retry the update once it is reachable.",
  },
  UPDATES_NOT_CONFIGURED: {
    status: 500,
    message: "Pass updates are not configured.",
    why: "wallet.update() needs a load function to read the pass's current content.",
    fix: "Pass load to new Wallet() before calling update().",
  },
  PASS_NOT_FOUND: {
    status: 404,
    message: "Pass not found.",
    why: "load returned null for this serial number.",
    fix: "Check the serial number, and that load finds passes your app has issued.",
  },
  APPLE_APP_LAUNCH_URL_REQUIRES_STORE_IDS: {
    status: 400,
    message: "Associated App Store identifiers are missing.",
    why: "Apple requires associatedStoreIdentifiers when appLaunchURL is set.",
    fix: "Set apple.associatedStoreIdentifiers to your app's numeric App Store IDs.",
  },
  GOOGLE_INVALID_PRIVATE_KEY: {
    status: 500,
    message: "Invalid Google service-account private key.",
    why: "privateKey could not be imported as a PEM RSA private key.",
    fix: "Use private_key unchanged from the service-account JSON, not the filename or entire JSON.",
  },
  GOOGLE_SIGNING_FAILED: {
    status: 500,
    message: "Google JWT signing failed.",
    why: "The service-account key could not sign the OAuth assertion or Wallet JWT.",
    fix: "Check that the service-account key is a valid RSA private key usable with RS256.",
  },
  GOOGLE_API_ERROR: {
    status: 502,
    message: "Google rejected the Wallet request.",
    why: "The Wallet API returned an error not covered by a more specific code.",
    fix: "Check status and verify the pass fields against Google's resource requirements.",
  },
  GOOGLE_AUTH_FAILED: {
    status: 401,
    message: "Google authentication failed.",
    why: "Google rejected the service-account assertion or access token.",
    fix: "Check clientEmail, the active service-account key, and the system clock.",
  },
  GOOGLE_ACCESS_DENIED: {
    status: 403,
    message: "Google denied access to the issuer.",
    why: "The credentials do not have permission to perform this Wallet operation.",
    fix: "Enable the Wallet API and grant the service-account email Developer access to your issuer.",
  },
  GOOGLE_NOT_FOUND: {
    status: 404,
    message: "Google Wallet resource was not found.",
    why: "The requested class or saved pass object does not exist for this issuer.",
    fix: "Check the issuer, template ID, and serial number; a pass must be saved before updating it.",
  },
  GOOGLE_CONFLICT: {
    status: 409,
    message: "Google Wallet resource already exists.",
    why: "Another resource already uses the requested ID.",
    fix: "Use the existing resource or a different ID; publish shared template changes explicitly.",
  },
  GOOGLE_RATE_LIMITED: {
    status: 429,
    message: "Google request quota was exceeded.",
    why: "Google is limiting requests for the issuer or project.",
    fix: "Reduce request volume and wait before retrying; respect retryAfter when provided.",
  },
  GOOGLE_UNAVAILABLE: {
    status: 503,
    message: "Google Wallet is temporarily unavailable.",
    why: "Google returned a server error.",
    fix: "Retry later with backoff and respect retryAfter when provided.",
  },
  GOOGLE_NETWORK_ERROR: {
    status: 502,
    message: "Could not reach Google.",
    why: "The OAuth or Wallet request failed before a complete response could be read.",
    fix: "Check DNS, TLS, proxies, and network access to Google's OAuth and Wallet endpoints.",
  },
  GOOGLE_INVALID_RESPONSE: {
    status: 502,
    message: "Google returned an invalid response.",
    why: "A successful response was malformed or missing required data.",
    fix: "Check for an upstream service or proxy failure before retrying.",
  },
  GOOGLE_NOT_CONFIGURED: {
    status: 500,
    message: "Google Wallet is not configured.",
    why: "A Google-only operation (publish, expire or sendMessage) was requested without Google credentials.",
    fix: "Configure google credentials on Wallet before calling publish(), expire() or sendMessage().",
  },
  GOOGLE_MISSING_LOGO: {
    status: 400,
    message: "Google Wallet logo is missing.",
    why: "Google loyalty and transit classes require a publicly accessible logo URL.",
    fix: "Set google.logo to a hosted image URL; image bytes are not supported by Google.",
  },
  GOOGLE_FLIGHT_MISSING_CLASS_FIELDS: {
    status: 400,
    message: "Google flight details are incomplete.",
    why: "The flight class is missing required header or departure data.",
    fix: "Set carrier, flightNumber, origin, destination, and departure on the boardingPass template.",
  },
  GOOGLE_FLIGHT_MISSING_PASSENGER_NAME: {
    status: 400,
    message: "Google flight passenger name is missing.",
    why: "Google requires passengerName on each flight pass object.",
    fix: "Set values.passengerName when issuing the flight pass.",
  },
  IMAGE_FETCH_NETWORK_ERROR: {
    status: 502,
    message: "Could not download the image.",
    why: "The image request failed, or took over 10 seconds, before its bytes could be read.",
    fix: "Check the image URL and network access, or supply Apple image bytes directly.",
  },
  IMAGE_FETCH_FAILED: {
    status: 502,
    message: "The image server rejected the download.",
    why: "The image URL returned a non-success HTTP status.",
    fix: "Check that the URL is accessible and has not expired; inspect status for the response code.",
  },
} satisfies Record<string, WalletErrorDefinition>;

export type WalletErrorCode = keyof typeof WALLET_ERROR_CODES;

/** One failed validation rule. */
export interface WalletValidationIssue {
  /** What is wrong, in English, without the path. */
  message: string;
  /** Where: object keys and list indexes from the root of the input. */
  path: readonly (string | number)[];
}

/** How each platform's side of one call settled, as `Promise.allSettled` reports it. */
export interface PlatformResults {
  /** Apple's outcome: its result, or the error it threw. */
  apple: PromiseSettledResult<unknown>;
  /** Google's outcome: its result, or the error it threw. */
  google: PromiseSettledResult<unknown>;
}

export interface WalletErrorOptions extends ErrorOptions {
  /** Every failed validation rule, for the `*_CONFIG_INVALID` codes. */
  issues?: readonly WalletValidationIssue[];
  /**
   * How Apple and Google each settled, when both are configured and this
   * error failed one of them. The other may already have applied its change.
   */
  results?: PlatformResults;
  /** Seconds to wait, as requested by the remote server. No retry is performed. */
  retryAfter?: number;
  /** Upstream HTTP status, when available; otherwise the catalog default is used. */
  status?: number;
}

export class WalletError extends Error {
  readonly code: WalletErrorCode;
  readonly status: number;
  readonly why: string;
  readonly fix: string;
  readonly retryAfter: number | undefined;
  readonly issues: readonly WalletValidationIssue[];
  readonly results: PlatformResults | undefined;

  constructor(
    code: WalletErrorCode,
    message?: string,
    options?: WalletErrorOptions
  ) {
    const definition = WALLET_ERROR_CODES[code];
    super(message ?? definition.message, options);
    this.name = "WalletError";
    this.code = code;
    this.status = options?.status ?? definition.status;
    this.why = definition.why;
    this.fix = definition.fix;
    this.retryAfter = options?.retryAfter;
    this.issues = options?.issues ?? [];
    this.results = options?.results;
  }
}

/**
 * A copy of `error` carrying `results`. Concurrent calls can share one
 * rejection (e.g. a template's image download), so each gets its own copy.
 */
export function withResults(
  error: WalletError,
  results: PlatformResults
): WalletError {
  const copy = new WalletError(error.code, error.message, {
    ...("cause" in error && { cause: error.cause }),
    issues: error.issues,
    results,
    retryAfter: error.retryAfter,
    status: error.status,
  });
  copy.stack = error.stack;
  return copy;
}
