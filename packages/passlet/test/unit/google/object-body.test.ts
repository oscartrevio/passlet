import { describe, expect, it } from "vitest";

import { buildObjectBody } from "../../../src/google/object-body";
import { patchBody } from "../../../src/google/utils";
import { parseContent } from "../../../src/schema/content";
import type { ParsedContent } from "../../../src/schema/content";
import type { GoogleTransitOptions } from "../../../src/schema/google";
import type { ParsedTemplate } from "../../../src/schema/template";
import { FIXTURES } from "../../support/fixtures";
import type { FixtureName } from "../../support/fixtures";
import { applyGooglePatch, ISSUER_ID, LOGO_URL } from "../../support/google";
import {
  assertGoogleSchema,
  assertRequiredKeys,
} from "../../support/google-schema";
import type { GoogleResource } from "../../support/google-schema";

const LOGO = { sourceUri: { uri: LOGO_URL } };

function en(value: string) {
  return { defaultValue: { language: "en-US", value } };
}

function build(pass: ParsedTemplate, create: ParsedContent) {
  return buildObjectBody(
    pass,
    create,
    `${ISSUER_ID}.${pass.id}`,
    `${ISSUER_ID}.${create.serialNumber}`
  );
}

function transitPass(transit: GoogleTransitOptions): ParsedTemplate {
  const { pass } = FIXTURES.transit;
  if (pass.type !== "boardingPass") {
    throw new Error("transit fixture must be a flight pass");
  }
  return { ...pass, google: { logo: LOGO_URL, transit } };
}

// `state` is set by the insert request, not the body, so updates keep it.
const BASE_REQUIRED = ["id", "classId"];

interface Golden {
  body: Record<string, unknown>;
  required: readonly string[];
  resource: GoogleResource;
}

const GOLDEN: Record<FixtureName, Golden> = {
  loyalty: {
    resource: "loyaltyObject",
    required: BASE_REQUIRED,
    body: {
      id: `${ISSUER_ID}.loyalty-001`,
      classId: `${ISSUER_ID}.fx-loyalty`,
      barcode: { type: "QR_CODE", value: "LOY-1250" },
      // points and member feed structured fields, so they stay out of
      // textModulesData even though member sits in the back slot.
      loyaltyPoints: { balance: { string: "1250" } },
      accountName: "Jane Doe",
      textModulesData: [
        {
          header: "Tier",
          body: "Gold",
          id: "tier",
          // locales.es.tier_value translates the rendered field value.
          localizedBody: {
            defaultValue: { language: "en-US", value: "Gold" },
            translatedValues: [{ language: "es", value: "Oro" }],
          },
        },
        { header: "Terms", body: "No refunds.", id: "terms" },
      ],
    },
  },
  eventTicket: {
    resource: "eventTicketObject",
    required: BASE_REQUIRED,
    body: {
      id: `${ISSUER_ID}.event-001`,
      classId: `${ISSUER_ID}.fx-event`,
      barcode: { type: "PDF_417", value: "EVT-1" },
      // seat/row/section/gate render in dedicated ticket slots; the primary
      // field has no home on eventTicketObject, so it leads textModulesData.
      seatInfo: {
        seat: en("A12"),
        row: en("12"),
        section: en("A"),
        gate: en("3"),
      },
      textModulesData: [{ header: "Venue", body: "Central Park", id: "venue" }],
    },
  },
  boardingPass: {
    resource: "flightObject",
    required: [...BASE_REQUIRED, "passengerName", "reservationInfo"],
    body: {
      id: `${ISSUER_ID}.flight-001`,
      classId: `${ISSUER_ID}.fx-flight`,
      barcode: { type: "AZTEC", value: "BP-1" },
      // The passenger name, and the seat in the card's SEAT slot, render in
      // their own slots, so neither is repeated as a text module.
      passengerName: "Jane Doe",
      reservationInfo: { confirmationCode: "flight-001" },
      boardingAndSeatingInfo: { seatNumber: "14A" },
      textModulesData: [
        { header: "Gate", body: "B22", id: "gate" },
        { header: "Terminal", body: "4", id: "terminal" },
      ],
    },
  },
  transit: {
    resource: "transitObject",
    required: [...BASE_REQUIRED, "tripType"],
    body: {
      id: `${ISSUER_ID}.transit-001`,
      classId: `${ISSUER_ID}.fx-transit`,
      tripType: "ROUND_TRIP",
      ticketNumber: "TK-9001",
      // transitObject pluralises the passenger field, and renders it, so it
      // is not repeated as a text module.
      passengerNames: "Jane Doe",
      // Google's REST API requires it alongside passengerNames.
      passengerType: "SINGLE_PASSENGER",
      // TicketLeg times accept an offset, unlike flightClass local times.
      ticketLeg: {
        originName: en("PAD"),
        destinationName: en("BRI"),
        departureDateTime: "2026-07-15T08:00:00+01:00",
        arrivalDateTime: "2026-07-15T09:45:00+01:00",
      },
      textModulesData: [{ header: "Platform", body: "4", id: "platform" }],
    },
  },
  coupon: {
    resource: "offerObject",
    required: BASE_REQUIRED,
    body: {
      id: `${ISSUER_ID}.coupon-001`,
      classId: `${ISSUER_ID}.fx-coupon`,
      validTimeInterval: { end: { date: "2026-12-31T23:59:59Z" } },
      // offerObject has no structured display fields: everything is a text
      // module, primary field first.
      textModulesData: [
        { header: "Offer", body: "20% off", id: "offer" },
        { header: "Code", body: "SUMMER20", id: "code" },
      ],
    },
  },
  giftCard: {
    resource: "giftCardObject",
    required: [...BASE_REQUIRED, "cardNumber"],
    body: {
      id: `${ISSUER_ID}.gift-001`,
      classId: `${ISSUER_ID}.fx-gift`,
      // cardNumber is required; it defaults to the serial number. The
      // balance renders as Money, so it is not repeated as a text module.
      cardNumber: "gift-001",
      // pin maps to Google's native PIN property, not a text module.
      pin: "1234",
      balance: { micros: "50000000", currencyCode: "USD" },
      textModulesData: [
        { header: "Issued", body: "2026-01-15T00:00:00Z", id: "issued" },
      ],
    },
  },
  generic: {
    resource: "genericObject",
    required: [...BASE_REQUIRED, "cardTitle", "header"],
    // genericObject carries the branding other verticals put on the class,
    // and shows the primary field as subheader (label) / header (value).
    body: {
      id: `${ISSUER_ID}.generic-001`,
      classId: `${ISSUER_ID}.fx-generic`,
      cardTitle: en("Member Card"),
      hexBackgroundColor: "#264653",
      logo: LOGO,
      subheader: en("Member ID"),
      header: en("M-98765"),
      textModulesData: [{ header: "Name", body: "Jane Doe", id: "name" }],
    },
  },
};

describe("buildObjectBody", () => {
  describe.each(Object.keys(GOLDEN) as FixtureName[])("%s", (name) => {
    const { resource, required, body: expected } = GOLDEN[name];

    it(`builds exactly the expected ${resource}`, () => {
      const { pass, create } = FIXTURES[name];
      const body = build(pass, create);
      assertGoogleSchema(resource, body);
      assertRequiredKeys(resource, body, required);
      expect(body).toEqual(expected);
    });
  });

  it("applies per-recipient values over field defaults and hides fields set to null", () => {
    const { pass, create } = FIXTURES.loyalty;
    const body = build(pass, {
      ...create,
      values: { points: "1500", tier: "Platinum", member: null, terms: null },
    });
    expect(body.loyaltyPoints).toEqual({ balance: { string: "1500" } });
    expect(body.accountName).toBeUndefined();
    expect(body.textModulesData).toEqual([
      {
        header: "Tier",
        body: "Platinum",
        id: "tier",
        localizedBody: {
          defaultValue: { language: "en-US", value: "Platinum" },
          translatedValues: [{ language: "es", value: "Oro" }],
        },
      },
    ]);

    // Nothing left to show: the key stays unset rather than an empty list.
    const hidden = build(pass, {
      ...create,
      values: { tier: null, terms: null },
    });
    expect(hidden.textModulesData).toBeUndefined();
  });

  it("falls back to the field key as header when a field has no label", () => {
    const body = build(
      {
        ...FIXTURES.loyalty.pass,
        fields: [{ slot: "secondary", key: "tier", value: "Gold" }],
      },
      FIXTURES.loyalty.create
    );
    expect(body.textModulesData).toEqual([
      {
        header: "tier",
        body: "Gold",
        id: "tier",
        localizedBody: {
          defaultValue: { language: "en-US", value: "Gold" },
          translatedValues: [{ language: "es", value: "Oro" }],
        },
      },
    ]);
  });

  it("takes the first entry of barcodes over the single barcode", () => {
    const body = build(FIXTURES.loyalty.pass, {
      serialNumber: "loyalty-002",
      barcode: { value: "LOY-1250", format: "QR" },
      barcodes: [
        { value: "12345", format: "EAN13", altText: "1 2 3 4 5" },
        { value: "ABC-123", format: "QR" },
      ],
    });
    expect(body.barcode).toEqual({
      type: "EAN_13",
      value: "12345",
      alternateText: "1 2 3 4 5",
    });
  });

  // https://developers.google.com/wallet/reference/rest/v1/BarcodeType
  it.each([
    ["QR", "QR_CODE"],
    ["PDF417", "PDF_417"],
    ["Aztec", "AZTEC"],
    ["Code128", "CODE_128"],
    ["Code39", "CODE_39"],
    ["Codabar", "CODABAR"],
    ["EAN13", "EAN_13"],
    ["ITF", "ITF_14"],
  ] as const)("sends a %s barcode as Google's %s", (format, type) => {
    const body = build(FIXTURES.loyalty.pass, {
      serialNumber: "loyalty-002",
      barcode: { value: "12345678", format },
    });
    assertGoogleSchema("loyaltyObject", body);
    expect(body.barcode).toEqual({ type, value: "12345678" });
  });

  it("throws GOOGLE_FLIGHT_MISSING_PASSENGER_NAME when no passengerName value is supplied", () => {
    expect(() =>
      build(FIXTURES.boardingPass.pass, { serialNumber: "flight-002" })
    ).toThrow(
      expect.objectContaining({ code: "GOOGLE_FLIGHT_MISSING_PASSENGER_NAME" })
    );
  });

  it.each([
    { name: "boardingPass", key: "passengerName" },
    { name: "transit", key: "passengerNames" },
  ] as const)(
    "$name: takes the passenger name from the template field's value when the recipient has none",
    ({ name, key }) => {
      const { pass, create } = FIXTURES[name];
      const body = build(
        {
          ...pass,
          fields: pass.fields.map((field) =>
            field.key === "passengerName"
              ? { ...field, value: "Default Passenger" }
              : field
          ),
        },
        { ...create, values: {} }
      );
      expect(body[key]).toBe("Default Passenger");
      expect(JSON.stringify(body.textModulesData)).not.toContain(
        "Default Passenger"
      );
    }
  );

  it("takes values.passengerName when the template has no passengerName field", () => {
    const { pass, create } = FIXTURES.boardingPass;
    const body = build(
      {
        ...pass,
        fields: pass.fields.filter((field) => field.key !== "passengerName"),
      },
      create
    );
    expect(body.passengerName).toBe("Jane Doe");
  });

  describe("transit", () => {
    it.each([
      [undefined, undefined, "ONE_WAY"],
      [undefined, "roundTrip", "ROUND_TRIP"],
      ["roundTrip", "oneWay", "ONE_WAY"],
    ] as const)(
      "resolves tripType %s with per-recipient %s to %s",
      (classLevel, perRecipient, expected) => {
        const body = build(transitPass({ tripType: classLevel }), {
          serialNumber: "transit-002",
          google: { tripType: perRecipient },
        });
        expect(body.tripType).toBe(expected);
      }
    );

    it("prefers google.transit station names over the pass origin and destination codes", () => {
      const body = build(
        transitPass({
          originName: "Market Street",
          destinationName: "Harbour",
        }),
        FIXTURES.transit.create
      );
      expect(body.ticketLeg).toMatchObject({
        originName: en("Market Street"),
        destinationName: en("Harbour"),
      });
    });
  });

  it("uses a cardNumber field over the serial number on gift cards", () => {
    const { pass, create } = FIXTURES.giftCard;
    const body = build(
      {
        ...pass,
        fields: [
          ...pass.fields,
          {
            slot: "back",
            key: "cardNumber",
            label: "Card Number",
            value: "1234-5678-9012",
          },
        ],
      },
      create
    );
    expect(body.cardNumber).toBe("1234-5678-9012");
  });

  it("maps the gift card pin to Google's pin field and clears it cleanly", () => {
    const { pass, create } = FIXTURES.giftCard;
    const body = build(pass, create);
    expect(body.pin).toBe("1234");
    expect(body.textModulesData).toEqual([
      { header: "Issued", body: "2026-01-15T00:00:00Z", id: "issued" },
    ]);

    const withoutPin = build(
      { ...pass, fields: pass.fields.filter((f) => f.key !== "pin") },
      create
    );
    expect(withoutPin.pin).toBeUndefined();
    expect(patchBody(withoutPin)).toMatchObject({ pin: null });
  });

  // Money.micros is an int64 string: $1 USD is 1000000 micros.
  // https://developers.google.com/wallet/reference/rest/v1/Money
  it.each([
    ["50", "50000000"],
    ["0.1", "100000"],
    ["19.99", "19990000"],
    ["1234567.000001", "1234567000001"],
  ])(
    "converts the gift card balance %s to exactly %s micros",
    (balance, micros) => {
      const { pass, create } = FIXTURES.giftCard;
      const body = build(pass, { ...create, values: { balance } });
      expect(body.balance).toEqual({ micros, currencyCode: "USD" });
    }
  );

  it.each(["abc", "12abc", "1e3", "1.1234567", "-5", ""])(
    "rejects the gift card balance %j as recipient data",
    (balance) => {
      const { pass, create } = FIXTURES.giftCard;
      expect(() => build(pass, { ...create, values: { balance } })).toThrow(
        expect.objectContaining({
          code: "CREATE_CONFIG_INVALID",
          issues: [expect.objectContaining({ path: ["values", "balance"] })],
        })
      );
    }
  );

  it("takes the balance currency from the balance field when the template has none", () => {
    const { pass, create } = FIXTURES.giftCard;
    if (pass.type !== "giftCard") {
      throw new Error("gift card fixture drifted");
    }
    const body = build(
      {
        ...pass,
        currency: undefined,
        fields: pass.fields.map((field) =>
          field.key === "balance" ? { ...field, currencyCode: "EUR" } : field
        ),
      },
      create
    );
    expect(body.balance).toEqual({ micros: "50000000", currencyCode: "EUR" });
  });

  describe("generic", () => {
    it("falls back header to the pass name when there is no primary field", () => {
      const { pass, create } = FIXTURES.generic;
      const body = build(
        {
          ...pass,
          fields: pass.fields.filter((field) => field.slot !== "primary"),
        },
        create
      );
      // genericObject requires header even without a primary value.
      expect(body.header).toEqual(en("Member Card"));
      expect(body.subheader).toBeUndefined();
    });

    it("translates cardTitle, subheader and header from locales, leaving translatedValues unset when no locale matches", () => {
      const { pass, create } = FIXTURES.generic;
      const body = build(
        {
          ...pass,
          locales: {
            es: {
              name: "Tarjeta de Socio",
              mid: "ID de socio",
              mid_value: "S-98765",
            },
            fr: { name: "Carte de Membre" },
          },
        },
        create
      );
      expect(body.cardTitle).toEqual({
        ...en("Member Card"),
        translatedValues: [
          { language: "es", value: "Tarjeta de Socio" },
          { language: "fr", value: "Carte de Membre" },
        ],
      });
      expect(body.subheader).toEqual({
        ...en("Member ID"),
        translatedValues: [{ language: "es", value: "ID de socio" }],
      });
      // "<key>_value" translates the field value shown as header.
      expect(body.header).toEqual({
        ...en("M-98765"),
        translatedValues: [{ language: "es", value: "S-98765" }],
      });

      // toEqual ignores undefined but not an empty translatedValues list.
      const unmatched = build(
        { ...pass, locales: { es: { name: "Tarjeta de Socio" } } },
        create
      );
      expect(unmatched.subheader).toEqual(en("Member ID"));
      expect(unmatched.header).toEqual(en("M-98765"));
    });
  });

  it("translates text module labels and values from locales", () => {
    const { pass, create } = FIXTURES.loyalty;
    const body = build(
      {
        ...pass,
        locales: {
          es: { tier: "Nivel", tier_value: "Oro" },
          fr: { tier: "Niveau" },
        },
      },
      create
    );
    assertGoogleSchema("loyaltyObject", body);
    expect(body.textModulesData).toEqual([
      {
        header: "Tier",
        body: "Gold",
        id: "tier",
        localizedHeader: {
          defaultValue: { language: "en-US", value: "Tier" },
          translatedValues: [
            { language: "es", value: "Nivel" },
            { language: "fr", value: "Niveau" },
          ],
        },
        localizedBody: {
          defaultValue: { language: "en-US", value: "Gold" },
          translatedValues: [{ language: "es", value: "Oro" }],
        },
      },
      { header: "Terms", body: "No refunds.", id: "terms" },
    ]);
  });

  it("omits localized text module fields when no locale translates them", () => {
    const { pass, create } = FIXTURES.loyalty;
    const body = build(
      { ...pass, locales: { es: { name: "Recompensas Acme" } } },
      create
    );
    expect(body.textModulesData).toEqual([
      { header: "Tier", body: "Gold", id: "tier" },
      { header: "Terms", body: "No refunds.", id: "terms" },
    ]);
  });

  it.each(["toString", "constructor", "__proto__"])(
    "does not treat inherited Object.prototype key %s as a translation",
    (key) => {
      const { pass, create } = FIXTURES.loyalty;
      const body = build(
        {
          ...pass,
          fields: [{ slot: "secondary", key, label: "Tier", value: "Gold" }],
          locales: { es: {} },
        },
        create
      );
      expect(body.textModulesData).toEqual([
        { header: "Tier", body: "Gold", id: key },
      ]);
    }
  );

  it("lands per-recipient modules and messages on the object", () => {
    const body = build(FIXTURES.loyalty.pass, {
      serialNumber: "loyalty-002",
      google: {
        links: [{ uri: "https://example.com/me" }],
        images: [{ url: "https://example.com/me.png" }],
        valueAdded: [{ header: "Perks", uri: "https://example.com/perks" }],
        messages: [
          {
            header: "Welcome",
            body: "Thanks for joining",
            messageType: "TEXT",
          },
        ],
      },
    });
    assertGoogleSchema("loyaltyObject", body);
    expect(body.linksModuleData).toEqual({
      uris: [{ uri: "https://example.com/me" }],
    });
    expect(body.imageModulesData).toEqual([
      { mainImage: { sourceUri: { uri: "https://example.com/me.png" } } },
    ]);
    expect(body.valueAddedModuleData).toEqual([
      { header: en("Perks"), uri: "https://example.com/perks" },
    ]);
    expect(body.messages).toEqual([
      { header: "Welcome", body: "Thanks for joining", messageType: "TEXT" },
    ]);
  });
});

describe("updating an object", () => {
  // Everything passlet can put on an object, so a later write that leaves it
  // out shows whether the field is cleared or left stale.
  function rich(create: ParsedContent): ParsedContent {
    return parseContent({
      ...create,
      barcode: { format: "QR", value: "R-1", altText: "Show at the door" },
      validFrom: "2026-01-01T00:00:00Z",
      expiresAt: "2027-01-01T00:00:00Z",
      group: "household",
      google: {
        smartTapRedemptionValue: "tap-1",
        rotatingBarcode: {
          valuePattern: "https://example.com/{totp_value_hex}",
          totpDetails: { parameters: [{ key: "k", valueLength: 8 }] },
          renderEncoding: "UTF_8",
        },
        messages: [{ header: "Hi", body: "Welcome" }],
        links: [{ uri: "https://example.com/me" }],
        images: [{ url: "https://example.com/me.png" }],
        valueAdded: [{ header: "Perks", uri: "https://example.com/perks" }],
      },
    });
  }

  // Every other value nulled and every optional part dropped or trimmed.
  function sparse(pass: ParsedTemplate, create: ParsedContent): ParsedContent {
    return parseContent({
      serialNumber: create.serialNumber,
      barcode: { format: "QR", value: "R-2" },
      validFrom: "2026-02-01T00:00:00Z",
      google: {
        rotatingBarcode: {
          valuePattern: "https://example.com/{totp_value_hex}",
          totpDetails: { parameters: [{ key: "k", valueLength: 8 }] },
        },
      },
      values: Object.fromEntries(
        pass.fields.map((field, index) => {
          const drop = index % 2 === 0 && field.key !== "passengerName";
          const fallback = create.values?.[field.key] ?? field.value ?? "kept";
          return [field.key, drop ? null : fallback];
        })
      ),
    });
  }

  function empty(pass: ParsedTemplate, create: ParsedContent): ParsedContent {
    return {
      serialNumber: create.serialNumber,
      values: Object.fromEntries(
        pass.fields.map((field) => [
          field.key,
          field.key === "passengerName" ? "Jane Doe" : null,
        ])
      ),
    };
  }

  describe.each(Object.keys(FIXTURES) as FixtureName[])("%s", (name) => {
    const { pass, create } = FIXTURES[name];
    const serialized = JSON.stringify(build(pass, rich(create)));
    const stored = JSON.parse(serialized) as Record<string, unknown>;

    it.each([
      { label: "a sparser", next: sparse(pass, create) },
      { label: "an empty", next: empty(pass, create) },
    ])("leaves exactly $label content after a patch", ({ next }) => {
      const body = build(pass, next);
      expect(applyGooglePatch(stored, patchBody(body))).toEqual(body);
    });
  });

  it("clears loyalty points and text modules whose values became null", () => {
    const { pass, create } = FIXTURES.loyalty;
    const patch = patchBody(
      build(pass, {
        ...create,
        values: { points: null, tier: null, terms: null },
      })
    );
    expect(patch).toMatchObject({
      loyaltyPoints: null,
      textModulesData: null,
    });
    expect(patch).not.toHaveProperty("state");
  });

  it("clears a flight's seat number while keeping Google-owned boarding fields", () => {
    const { pass, create } = FIXTURES.boardingPass;
    const patch = patchBody(
      build(pass, { ...create, values: { ...create.values, seat: null } })
    );
    expect(patch).toMatchObject({
      boardingAndSeatingInfo: { seatNumber: null },
    });
    const stored = {
      boardingAndSeatingInfo: {
        seatNumber: "14A",
        boardingGroup: "B",
        sequenceNumber: "7",
      },
    };
    const updated = applyGooglePatch(stored, patch);
    expect(updated).toMatchObject({
      boardingAndSeatingInfo: {
        seatNumber: undefined,
        boardingGroup: "B",
        sequenceNumber: "7",
      },
    });
    expect(JSON.stringify(updated)).not.toContain("seatNumber");
  });

  it("clears only passlet's transit ticket leg fields, keeping platform and carriage", () => {
    const { pass } = FIXTURES.transit;
    if (pass.type !== "boardingPass") {
      throw new Error("transit fixture must be a boarding pass");
    }
    const clearedPass: ParsedTemplate = {
      ...pass,
      origin: undefined,
      destination: undefined,
      departure: undefined,
      arrival: undefined,
    };
    const patch = patchBody(build(clearedPass, FIXTURES.transit.create));
    expect(patch).toMatchObject({
      ticketLeg: {
        originName: null,
        destinationName: null,
        departureDateTime: null,
        arrivalDateTime: null,
      },
    });
    const updated = applyGooglePatch(
      {
        ticketLeg: {
          platform: "4",
          carriage: "2",
          originName: en("PAD"),
          departureDateTime: "2026-07-15T08:00:00+01:00",
        },
      },
      patch
    );
    expect(updated).toMatchObject({
      ticketLeg: { platform: "4", carriage: "2" },
    });
  });

  it("states every event seat slot so an empty seat clears only those slots", () => {
    const { pass, create } = FIXTURES.eventTicket;
    const emptySeats = Object.fromEntries(
      ["seat", "row", "section", "gate"].map((key) => [key, null])
    );
    const patch = patchBody(build(pass, { ...create, values: emptySeats }));
    expect(patch).toMatchObject({
      seatInfo: { seat: null, row: null, section: null, gate: null },
    });
  });
});
