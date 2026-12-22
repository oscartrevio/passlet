import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
	APPLE_PASS_CONTENT_TYPE,
	APPLE_PASSES_CONTENT_TYPE,
	field,
	googleSaveUrl,
	type LoadedPass,
	type PassContent,
	type PassTemplate,
	Wallet,
	WalletError,
} from "passlet";
import { createMemoryRegistrations } from "passlet/testing";

// Use the Node adapter; Apple pass signing requires node:crypto.
const icon = readFileSync(new URL("../assets/icon.png", import.meta.url));

// Demo store only — replace with your database in production.
const passes = new Map<string, { points: string; updatedAt: Date }>();
// Demo registrations only — replace with a database-backed PassRegistrations in production.
const registrations = createMemoryRegistrations();

function buildContent(serialNumber: string, points: string): PassContent {
	return {
		serialNumber,
		values: { points },
		barcode: { format: "QR", value: serialNumber, altText: serialNumber },
	};
}

const wallet: Wallet = new Wallet({
	// Omit either provider entirely to ship single-platform.
	apple: {
		passTypeIdentifier: requireEnv("APPLE_PASS_TYPE_IDENTIFIER"),
		teamId: requireEnv("APPLE_TEAM_ID"),
		signerCert: requireEnv("APPLE_SIGNER_CERT"),
		signerKey: requireEnv("APPLE_SIGNER_KEY"),
		wwdr: requireEnv("APPLE_WWDR"),
		...(process.env.APPLE_WEB_SERVICE_URL &&
		process.env.APPLE_WEB_SERVICE_SECRET
			? {
					webService: {
						url: process.env.APPLE_WEB_SERVICE_URL,
						secret: process.env.APPLE_WEB_SERVICE_SECRET,
						registrations,
						onError: (err, req) => console.error(req.url, err),
					},
				}
			: {}),
	},
	google: {
		issuerId: requireEnv("GOOGLE_ISSUER_ID"),
		clientEmail: requireEnv("GOOGLE_CLIENT_EMAIL"),
		privateKey: requireEnv("GOOGLE_PRIVATE_KEY"),
		origins: ["http://localhost:3000"],
	},
	load(serialNumber): LoadedPass | null {
		const row = passes.get(serialNumber);
		if (!row) {
			return null;
		}
		return {
			template: rewardsCard,
			content: buildContent(serialNumber, row.points),
			updatedAt: row.updatedAt,
		};
	},
});

// A reusable template, validated eagerly (throws PASS_CONFIG_INVALID at boot).
const rewardsCard: PassTemplate = wallet.loyalty({
	id: "rewards-card",
	name: "Acme Rewards",
	color: "#1c1917",
	fields: [
		// changeMessage enables Apple lock-screen alerts when points change.
		field.primary("points", "Points", {
			changeMessage: "You now have %@ points!",
		}),
		field.secondary("tier", "Tier", "Gold"),
		field.back("terms", "Terms", "Points expire after 12 months."),
	],
	apple: { icon, foregroundColor: "#fafaf9", labelColor: "#a8a29e" },
	// Google takes hosted URLs only, and requires a logo.
	google: { logo: requireEnv("GOOGLE_LOGO_URL"), issuerName: "Acme Inc." },
});

const app = new Hono();

app.get("/passes/:serial/apple", async (c) => {
	const serial = c.req.param("serial");

	const points = passes.get(serial)?.points ?? "1250";
	passes.set(serial, { points, updatedAt: new Date() });

	const { apple } = await rewardsCard.create(buildContent(serial, points));

	if (!apple) {
		return c.text("Apple Wallet is not configured", 501);
	}

	return new Response(apple, {
		headers: {
			// iOS Safari only triggers the "Add Pass" sheet for this exact type.
			"Content-Type": APPLE_PASS_CONTENT_TYPE,
			"Content-Disposition": `attachment; filename="${sanitize(serial)}.pkpass"`,
			"Content-Length": String(apple.byteLength),
			"Cache-Control": "no-store, private",
		},
	});
});

app.get("/passes/:serial/google", async (c) => {
	const serial = c.req.param("serial");

	const points = passes.get(serial)?.points ?? "1250";
	passes.set(serial, { points, updatedAt: new Date() });

	const { google } = await rewardsCard.create(buildContent(serial, points));

	if (!google) {
		return c.text("Google Wallet is not configured", 501);
	}

	// Save links are recipient-specific; keep the redirect uncached.
	return new Response(null, {
		status: 302,
		headers: {
			Location: googleSaveUrl(google),
			"Cache-Control": "no-store, private",
		},
	});
});

// Bundle several passes into one .pkpasses download.
app.get("/bundles/apple", async (c) => {
	const { apple } = await wallet.createBundle([
		{
			template: rewardsCard,
			content: { ...buildContent("family-1", "1250"), group: "family-pack" },
		},
		{
			template: rewardsCard,
			content: { ...buildContent("family-2", "900"), group: "family-pack" },
		},
	]);
	if (!apple) {
		return c.text("Apple Wallet is not configured", 501);
	}
	return new Response(apple, {
		headers: {
			"Content-Type": APPLE_PASSES_CONTENT_TYPE,
			"Content-Disposition": 'attachment; filename="family-pack.pkpasses"',
			"Content-Length": String(apple.byteLength),
			"Cache-Control": "no-store, private",
		},
	});
});

// Update an issued pass and notify both Apple (APNs) and Google holders.
app.post("/passes/:serial/update", async (c) => {
	const serial = c.req.param("serial");
	const points = c.req.query("points") ?? "2000";
	passes.set(serial, { points, updatedAt: new Date() });
	const result = await wallet.update(serial, { notify: true });
	return c.json(result);
});

// Mount Apple's pass web service so devices can register and pull updates.
app.all("/api/wallet/*", (c) => wallet.handler(c.req.raw));

app.onError((error, c) => {
	if (error instanceof WalletError) {
		console.error(error.code, error.message);
		return new Response(`Pass generation failed: ${error.code}`, {
			status: error.status || 500,
		});
	}
	console.error(error);
	return c.text("Internal Server Error", 500);
});

serve({ fetch: app.fetch, port: 3000 }, (info) => {
	console.log(`Listening on http://localhost:${info.port}`);
	console.log("  /passes/user-123/apple");
	console.log("  /passes/user-123/google");
});

function requireEnv(name: string): string {
	const value = process.env[name];
	if (!value) {
		throw new Error(`Missing environment variable: ${name}`);
	}
	return value;
}

/** Keep the Content-Disposition filename well-formed for any serial number. */
function sanitize(value: string): string {
	return value.replace(/[^\w.-]/g, "_");
}
