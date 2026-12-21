import type { AppleCredentials } from "../config";
import { fieldValue, fieldValueByKey } from "../field";
import type {
  AppleBoardingPassOptions,
  AppleEventTicketOptions,
  RelevantDate,
} from "../schema/apple";
import type { ParsedContent } from "../schema/content";
import { TIMEZONE_RE } from "../schema/parts";
import type { FieldDef, ParsedBarcode } from "../schema/parts";
import type { ParsedTemplate, TemplateType } from "../schema/template";
import {
  APPLE_BARCODE_FORMAT,
  APPLE_DATA_DETECTOR_TYPE,
  APPLE_DATE_STYLE,
  APPLE_NUMBER_STYLE,
  APPLE_TEXT_ALIGNMENT,
  hexToRgb,
  LEGACY_BARCODE_FORMATS,
  toAppleMessageEncoding,
} from "./utils";

// The top-level keys of Apple's Pass dictionary.
// https://developer.apple.com/documentation/walletpasses/pass
type PassKey =
  | "accessibilityURL"
  | "addOnURL"
  | "appLaunchURL"
  | "associatedStoreIdentifiers"
  | "authenticationToken"
  | "auxiliaryStoreIdentifiers"
  | "backgroundColor"
  | "bagPolicyURL"
  | "barcode"
  | "barcodes"
  | "beacons"
  | "boardingPass"
  | "changeSeatURL"
  | "contactVenueEmail"
  | "contactVenuePhoneNumber"
  | "contactVenueWebsite"
  | "coupon"
  | "description"
  | "directionsInformationURL"
  | "entertainmentURL"
  | "eventLogoText"
  | "eventTicket"
  | "expirationDate"
  | "featuredActions"
  | "footerBackgroundColor"
  | "foregroundColor"
  | "formatVersion"
  | "generic"
  | "groupingIdentifier"
  | "labelColor"
  | "locations"
  | "logoText"
  | "managementURL"
  | "maxDistance"
  | "merchandiseURL"
  | "nfc"
  | "orderFoodURL"
  | "organizationName"
  | "parkingInformationURL"
  | "passTypeIdentifier"
  | "posterGeneric"
  | "preferredStyleSchemes"
  | "purchaseAdditionalBaggageURL"
  | "purchaseLoungeAccessURL"
  | "purchaseParkingURL"
  | "purchaseWifiURL"
  | "registerServiceAnimalURL"
  | "relevantDate"
  | "relevantDates"
  | "reportLostBagURL"
  | "requestWheelchairURL"
  | "sellURL"
  | "semantics"
  | "serialNumber"
  | "sharingProhibited"
  | "storeCard"
  | "suppressHeaderDarkening"
  | "suppressStripShine"
  | "teamIdentifier"
  | "trackBagsURL"
  | "transferURL"
  | "transitInformationURL"
  | "transitProviderEmail"
  | "transitProviderPhoneNumber"
  | "transitProviderWebsiteURL"
  | "upcomingPassInformation"
  | "upgradeURL"
  | "useAutomaticColors"
  | "userInfo"
  | "voided"
  | "webServiceURL";

export type PassJson = { [K in PassKey]?: unknown };

const PASS_TYPE_KEY = {
  loyalty: "storeCard",
  coupon: "coupon",
  eventTicket: "eventTicket",
  boardingPass: "boardingPass",
  giftCard: "storeCard",
  generic: "generic",
} as const satisfies Record<TemplateType, PassKey>;

const TRANSIT_TYPE: Record<
  NonNullable<Extract<ParsedTemplate, { type: "boardingPass" }>["transitType"]>,
  string
> = {
  air: "PKTransitTypeAir",
  train: "PKTransitTypeTrain",
  bus: "PKTransitTypeBus",
  boat: "PKTransitTypeBoat",
  generic: "PKTransitTypeGeneric",
};

type StandardSlot = Exclude<FieldDef["slot"], "footer" | "additionalInfo">;

const SLOT_KEY: Record<
  StandardSlot,
  keyof Omit<AppleSlots, "footerFields" | "additionalInfoFields">
> = {
  header: "headerFields",
  primary: "primaryFields",
  secondary: "secondaryFields",
  auxiliary: "auxiliaryFields",
  back: "backFields",
};

interface AppleField {
  attributedValue?: string;
  changeMessage?: string;
  currencyCode?: string;
  dataDetectorTypes?: string[];
  dateStyle?: string;
  ignoresTimeZone?: boolean;
  isRelative?: boolean;
  key: string;
  label?: string;
  numberStyle?: string;
  row?: 0 | 1;
  semantics?: Record<string, unknown>;
  textAlignment?: string;
  timeStyle?: string;
  value: string;
}

interface AppleSlots {
  additionalInfoFields?: AppleField[];
  auxiliaryFields: AppleField[];
  backFields: AppleField[];
  footerFields?: AppleField[];
  headerFields: AppleField[];
  primaryFields: AppleField[];
  secondaryFields: AppleField[];
}

function buildField(f: FieldDef, value: string): AppleField {
  return {
    key: f.key,
    label: f.label,
    value,
    changeMessage: f.changeMessage,
    dateStyle: f.dateStyle && APPLE_DATE_STYLE[f.dateStyle],
    timeStyle: f.timeStyle && APPLE_DATE_STYLE[f.timeStyle],
    numberStyle: f.numberStyle && APPLE_NUMBER_STYLE[f.numberStyle],
    currencyCode:
      f.currencyCode && f.currencyCode.length > 0 ? f.currencyCode : undefined,
    // attributedValue overrides value on iOS and is ignored on watchOS.
    attributedValue: f.attributedValue,
    // Only back fields support detectors; [] explicitly disables them.
    dataDetectorTypes:
      f.dataDetectorTypes !== undefined && f.slot === "back"
        ? f.dataDetectorTypes.map((type) => APPLE_DATA_DETECTOR_TYPE[type])
        : undefined,
    ignoresTimeZone: f.ignoresTimeZone,
    isRelative: f.isRelative,
    semantics: f.semantics,
    // Apple ignores textAlignment on primary and back fields.
    textAlignment:
      f.textAlignment && f.slot !== "primary" && f.slot !== "back"
        ? APPLE_TEXT_ALIGNMENT[f.textAlignment]
        : undefined,
    // Apple only supports `row` on auxiliary fields (event tickets).
    row: f.slot === "auxiliary" ? f.row : undefined,
  };
}

function buildSlots(
  fields: FieldDef[],
  values: Readonly<Record<string, string | null>>
): AppleSlots {
  const slots: AppleSlots = {
    headerFields: [],
    primaryFields: [],
    secondaryFields: [],
    auxiliaryFields: [],
    backFields: [],
  };
  const footerFields: AppleField[] = [];
  const additionalInfoFields: AppleField[] = [];

  for (const f of fields) {
    const value = fieldValue(f, values);
    if (value === undefined) {
      continue;
    }
    const built = buildField(f, value);
    if (f.slot === "footer") {
      footerFields.push(built);
    } else if (f.slot === "additionalInfo") {
      additionalInfoFields.push(built);
    } else {
      slots[SLOT_KEY[f.slot]].push(built);
    }
  }

  if (footerFields.length > 0) {
    slots.footerFields = footerFields;
  }
  if (additionalInfoFields.length > 0) {
    slots.additionalInfoFields = additionalInfoFields;
  }

  return slots;
}

interface PosterGenericSlots {
  additionalInfoFields?: AppleField[];
  backFields: AppleField[];
  footerFields?: AppleField[];
  headerFields: AppleField[];
  primaryFields: AppleField[];
}

// Apple's posterGeneric style uses headerFields, primaryFields, footerFields,
// backFields and additionalInfoFields (no secondary/auxiliary sections).
// https://developer.apple.com/documentation/walletpasses/creating-a-poster-generic-pass
function buildPosterGenericSlots(slots: AppleSlots): PosterGenericSlots {
  const primaryFields = [
    ...slots.primaryFields,
    ...slots.secondaryFields,
    ...slots.auxiliaryFields,
  ];
  return {
    headerFields: slots.headerFields,
    primaryFields,
    backFields: slots.backFields,
    footerFields: slots.footerFields,
    additionalInfoFields: slots.additionalInfoFields,
  };
}

type EventTicketConfig = Extract<ParsedTemplate, { type: "eventTicket" }>;
type BoardingPassConfig = Extract<ParsedTemplate, { type: "boardingPass" }>;

// Omit seats with no populated seat/row/section fields.
function buildSeats(
  fields: FieldDef[],
  values: Readonly<Record<string, string | null>>
): Record<string, string>[] | undefined {
  const seat: Record<string, string> = {};
  const number = fieldValueByKey(fields, values, "seat");
  const row = fieldValueByKey(fields, values, "row");
  const section = fieldValueByKey(fields, values, "section");
  if (number) {
    seat.seatNumber = number;
  }
  if (row) {
    seat.seatRow = row;
  }
  if (section) {
    seat.seatSection = section;
  }
  return number || row || section ? [seat] : undefined;
}

// Apple's date keys take W3C timestamps ("YYYY-MM-DDThh:mmTZD"), which always
// carry a time zone designator: https://www.w3.org/TR/NOTE-datetime, cited by
// https://developer.apple.com/documentation/walletpasses/pass (relevantDate).
// Google takes venue-local times without one ("with or without an offset",
// https://developers.google.com/wallet/reference/rest/v1/eventticketclass), so
// a zone-less template time still reaches Google but stays out of pass.json
// rather than becoming a date Wallet cannot place.
function zoned(value: string | undefined): string | undefined {
  return value && TIMEZONE_RE.test(value) ? value : undefined;
}

// Top-level semantics enable Wallet flight tracking and event relevance.
function buildBoardingPassSemantics(
  template: BoardingPassConfig,
  values: Readonly<Record<string, string | null>>
): Record<string, unknown> | undefined {
  const { carrier, flightNumber, origin, destination } = template;
  const semantics: Record<string, unknown> = {};
  if (carrier) {
    semantics.airlineCode = carrier;
  }
  if (carrier && flightNumber) {
    semantics.flightCode = `${carrier}${flightNumber}`;
  }
  if (flightNumber) {
    // SemanticTagType.flightNumber is the numeric portion, as a JSON number
    // (e.g. "1234A" -> 1234).
    const leadingDigits = /^\d+/.exec(flightNumber);
    if (leadingDigits) {
      semantics.flightNumber = Number(leadingDigits[0]);
    }
  }
  if (origin) {
    semantics.departureAirportCode = origin;
  }
  if (destination) {
    semantics.destinationAirportCode = destination;
  }
  const departure = zoned(template.departure);
  const arrival = zoned(template.arrival);
  if (departure) {
    semantics.originalDepartureDate = departure;
  }
  if (arrival) {
    semantics.originalArrivalDate = arrival;
  }
  const gate = fieldValueByKey(template.fields, values, "gate");
  const terminal = fieldValueByKey(template.fields, values, "terminal");
  const boardingGroup =
    fieldValueByKey(template.fields, values, "boardingZone") ??
    fieldValueByKey(template.fields, values, "boardingGroup");
  if (gate) {
    semantics.departureGate = gate;
  }
  if (terminal) {
    semantics.departureTerminal = terminal;
  }
  if (boardingGroup) {
    semantics.boardingGroup = boardingGroup;
  }
  const seats = buildSeats(template.fields, values);
  if (seats) {
    semantics.seats = seats;
  }
  return Object.keys(semantics).length > 0 ? semantics : undefined;
}

interface EventTicketSemantics {
  [key: string]: unknown;
  eventEndDate?: string;
  eventName: string;
  eventStartDate?: string;
  seats?: Record<string, string>[];
  venueName?: string;
}

function buildEventTicketSemantics(
  template: EventTicketConfig,
  values: Readonly<Record<string, string | null>>
): EventTicketSemantics {
  const semantics: EventTicketSemantics = { eventName: template.name };
  const startsAt = zoned(template.startsAt);
  const endsAt = zoned(template.endsAt);
  if (startsAt) {
    semantics.eventStartDate = startsAt;
  }
  if (endsAt) {
    semantics.eventEndDate = endsAt;
  }
  // A per-pass `venue` field wins over the template's venue; when the field
  // is hidden (`venue: null`), the tag stays unset rather than emitting null.
  // https://developer.apple.com/documentation/walletpasses/semantictags (venueName)
  const hasVenueField = template.fields.some((f) => f.key === "venue");
  const venue =
    fieldValueByKey(template.fields, values, "venue") ??
    (hasVenueField && values.venue === null ? undefined : template.venue?.name);
  if (venue) {
    semantics.venueName = venue;
  }
  const seats = buildSeats(template.fields, values);
  if (seats) {
    semantics.seats = seats;
  }
  return semantics;
}

// Poster event tickets use eventLogoText instead of logoText.
function resolveLogoText(template: ParsedTemplate): string | undefined {
  if (
    template.type === "eventTicket" &&
    (template.apple?.eventLogoText ||
      template.apple?.preferredStyleSchemes?.includes("posterEventTicket"))
  ) {
    return undefined;
  }
  const text = template.apple?.logoText;
  return text && text.length > 0 ? text : undefined;
}

// Explicit semantic tags override derived values for every pass type.
function buildSemantics(
  template: ParsedTemplate,
  values: Readonly<Record<string, string | null>>
): Record<string, unknown> | undefined {
  let derived: Record<string, unknown> | undefined;
  if (template.type === "boardingPass") {
    derived = buildBoardingPassSemantics(template, values);
  } else if (template.type === "eventTicket") {
    derived = buildEventTicketSemantics(template, values);
  }
  const user = template.apple?.semantics;
  if (!user) {
    return derived;
  }
  const merged = { ...derived, ...user };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

// A date, or an interval when the end is known too.
function relevantInterval(
  start: string | undefined,
  end: string | undefined
): RelevantDate[] | undefined {
  const startDate = zoned(start);
  if (!startDate) {
    return;
  }
  const endDate = zoned(end);
  return endDate ? [{ startDate, endDate }] : [{ date: startDate }];
}

// Explicit relevance dates override event/flight times.
function deriveRelevantDates(
  template: ParsedTemplate
): RelevantDate[] | undefined {
  if (template.apple?.relevantDates) {
    return template.apple.relevantDates;
  }
  if (template.type === "eventTicket") {
    return relevantInterval(template.startsAt, template.endsAt);
  }
  if (template.type === "boardingPass") {
    return relevantInterval(template.departure, template.arrival);
  }
  return undefined;
}

// `relevantDates` needs iOS 18; earlier systems read only the deprecated
// singular `relevantDate`, so it carries the first entry's start.
// https://developer.apple.com/documentation/walletpasses/pass/relevantdates-data.dictionary
function legacyRelevantDate(
  relevantDates: RelevantDate[] | undefined
): string | undefined {
  const first = relevantDates?.[0];
  if (!first) {
    return;
  }
  return "date" in first ? first.date : first.startDate;
}

// `barcodes` (plural) wins when both are given; a lone `barcode` becomes a
// single-entry array so the modern key is always populated.
function resolveBarcodes(content: ParsedContent): ParsedBarcode[] | undefined {
  if (content.barcodes?.length) {
    return content.barcodes;
  }
  return content.barcode ? [content.barcode] : undefined;
}

interface AppleBarcode {
  altText?: string;
  format: string;
  message: string;
  messageEncoding: string;
}

function toAppleBarcode(barcode: ParsedBarcode): AppleBarcode {
  return {
    message: barcode.value,
    format: APPLE_BARCODE_FORMAT[barcode.format],
    messageEncoding: toAppleMessageEncoding(barcode.format),
    altText: barcode.altText,
  };
}

/** Where a pass's device fetches updates, and the token it presents there. */
export interface AppleUpdateTarget {
  authenticationToken: string;
  url: string;
}

export function buildPassJson(
  template: ParsedTemplate,
  content: ParsedContent,
  credentials: Pick<AppleCredentials, "passTypeIdentifier" | "teamId">,
  update?: AppleUpdateTarget
): PassJson {
  const values = content.values ?? {};
  const slots: AppleSlots & { transitType?: string } = buildSlots(
    template.fields,
    values
  );
  if (template.type === "boardingPass" && template.transitType) {
    slots.transitType = TRANSIT_TYPE[template.transitType];
  }
  // Every pass type's options at once; the template schema already keeps
  // each type's keys to its own type.
  const apple: AppleEventTicketOptions & AppleBoardingPassOptions =
    template.apple ?? {};
  const {
    // Archive files, not pass.json keys.
    icon,
    logo,
    primaryLogo,
    secondaryLogo,
    strip,
    background,
    artwork,
    thumbnail,
    footer,
    // Style switch handled below.
    poster,
    // Hex in the template, rgb() in pass.json.
    foregroundColor,
    labelColor,
    footerBackgroundColor,
    // Derived from the rest of the template below.
    description,
    logoText,
    relevantDates: explicitRelevantDates,
    semantics,
    ...rest
  } = apple;
  // Every other option already has its pass.json name and shape, so it is
  // copied as is; an option that isn't a pass.json key fails to compile here.
  const verbatim: Pick<PassJson, keyof typeof rest> = rest;
  const barcodes = resolveBarcodes(content);
  // The deprecated singular key accepts only QR, PDF417 and Aztec.
  const legacy = barcodes?.find((b) => LEGACY_BARCODE_FORMATS.has(b.format));
  const relevantDates = deriveRelevantDates(template);

  return {
    formatVersion: 1,
    passTypeIdentifier: credentials.passTypeIdentifier,
    serialNumber: content.serialNumber,
    teamIdentifier: credentials.teamId,
    organizationName: template.name,
    description: description ?? template.name,
    logoText: resolveLogoText(template),
    ...verbatim,
    backgroundColor: template.color ? hexToRgb(template.color) : undefined,
    foregroundColor: foregroundColor ? hexToRgb(foregroundColor) : undefined,
    labelColor: labelColor ? hexToRgb(labelColor) : undefined,
    footerBackgroundColor: footerBackgroundColor
      ? hexToRgb(footerBackgroundColor)
      : undefined,
    expirationDate: content.expiresAt,
    voided: content.apple?.voided,
    barcodes: barcodes?.map(toAppleBarcode),
    barcode: legacy ? toAppleBarcode(legacy) : undefined,
    locations: template.locations,
    relevantDates,
    relevantDate: legacyRelevantDate(relevantDates),
    // Wallet groups only boarding passes and event tickets.
    groupingIdentifier:
      template.type === "eventTicket" || template.type === "boardingPass"
        ? content.group
        : undefined,
    semantics: buildSemantics(template, values),
    ...(update && {
      webServiceURL: update.url,
      authenticationToken: update.authenticationToken,
    }),
    // When `apple.poster` is set, emit `posterGeneric` for iOS/watchOS 27+
    // alongside the legacy style dictionary for backward compatibility.
    ...(poster && { posterGeneric: buildPosterGenericSlots(slots) }),
    [PASS_TYPE_KEY[template.type]]: slots,
  };
}
