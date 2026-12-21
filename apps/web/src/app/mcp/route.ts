import { WALLET_ERROR_CODES } from "passlet";
import { inspectGoogleJwt, validateTemplateInput } from "passlet/inspect";

import { DOC_GUIDES, findDocGuide, readRepoFile } from "@/lib/agent-docs";
import { SITE_MANIFEST } from "@/lib/site";

import { version as PASSLET_VERSION } from "../../../../../packages/passlet/package.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id",
};

interface JsonRpcRequest {
  id?: string | number | null;
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWalletErrorCode(
  code: string
): code is keyof typeof WALLET_ERROR_CODES {
  return Object.hasOwn(WALLET_ERROR_CODES, code);
}

function isJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!isRecord(value)) {
    return false;
  }
  const { id, jsonrpc, method, params } = value;
  const validId =
    id === undefined ||
    id === null ||
    typeof id === "string" ||
    typeof id === "number";
  const validParams = params === undefined || isRecord(params);
  return (
    jsonrpc === "2.0" && typeof method === "string" && validId && validParams
  );
}

const PROTOCOL_VERSION = "2025-03-26";
const MAX_MCP_BODY_BYTES = 131_072;

const TOOLS = [
  {
    name: "list_docs",
    description:
      "List all Passlet documentation guides with their slugs and descriptions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "read_doc",
    description:
      "Read a Passlet documentation guide by slug (e.g. 'getting-started', 'credentials', 'pass-types', 'updating-passes', 'errors') or 'skill'.",
    inputSchema: {
      type: "object",
      properties: {
        slug: {
          type: "string",
          description: "Guide slug or 'skill'",
        },
      },
      required: ["slug"],
      additionalProperties: false,
    },
  },
  {
    name: "lookup_error",
    description:
      "Look up one or all Passlet WalletError codes with default HTTP status, message, why, and fix.",
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "Optional WalletErrorCode (e.g. 'APPLE_MISSING_ICON'). Omit to list all codes.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "validate_template",
    description:
      "Validate a Passlet TemplateConfig (and optional PassContent) against Passlet's real runtime schema without needing credentials.",
    inputSchema: {
      type: "object",
      properties: {
        template: {
          type: "object",
          description:
            "Passlet TemplateConfig object (must include `type`, `id`, `name`).",
        },
        content: {
          type: "object",
          description:
            "Optional PassContent object (must include `serialNumber`).",
        },
      },
      required: ["template"],
      additionalProperties: false,
    },
  },
  {
    name: "inspect_google_jwt",
    description:
      "Decode and validate the structure and claims of a Google Wallet save JWT or https://pay.google.com/gp/v/save/<jwt> URL.",
    inputSchema: {
      type: "object",
      properties: {
        jwt: {
          type: "string",
          description: "Google Wallet save JWT or full save URL.",
        },
      },
      required: ["jwt"],
      additionalProperties: false,
    },
  },
];

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, result },
    { headers: { "Cache-Control": "no-store", ...CORS_HEADERS } }
  );
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  status = 200
) {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status, headers: { "Cache-Control": "no-store", ...CORS_HEADERS } }
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function handleToolCall(
  name: string,
  args: Record<string, unknown>
): Promise<{ content: { text: string; type: "text" }[]; isError?: boolean }> {
  switch (name) {
    case "list_docs": {
      const list = [
        {
          slug: "skill",
          title: "Agent Skill (SKILL.md)",
          url: `${SITE_MANIFEST.url}/skill.md`,
          description: "Concise usage rules for coding agents",
        },
        ...DOC_GUIDES.map((g) => ({
          slug: g.slug,
          title: g.title,
          url: `${SITE_MANIFEST.url}/docs/${g.slug}.md`,
          description: g.description,
        })),
      ];
      return {
        content: [{ type: "text", text: JSON.stringify(list, null, 2) }],
      };
    }
    case "read_doc": {
      const slug = typeof args.slug === "string" ? args.slug : "";
      if (slug === "skill" || slug === "skill.md") {
        return {
          content: [{ type: "text", text: await readRepoFile("SKILL.md") }],
        };
      }
      const guide = findDocGuide(slug);
      if (!guide) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown guide "${slug}". Available slugs: skill, ${DOC_GUIDES.map((g) => g.slug).join(", ")}`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text", text: await readRepoFile(guide.file) }],
      };
    }
    case "lookup_error": {
      const code = typeof args.code === "string" ? args.code : undefined;
      if (!code) {
        return {
          content: [
            { type: "text", text: JSON.stringify(WALLET_ERROR_CODES, null, 2) },
          ],
        };
      }
      if (!isWalletErrorCode(code)) {
        return {
          isError: true,
          content: [
            { type: "text", text: `Unknown WalletErrorCode "${code}".` },
          ],
        };
      }
      const def = WALLET_ERROR_CODES[code];
      return {
        content: [
          { type: "text", text: JSON.stringify({ code, ...def }, null, 2) },
        ],
      };
    }
    case "validate_template": {
      const result = validateTemplateInput(args.template, args.content);
      return {
        isError: !result.ok,
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }
    case "inspect_google_jwt": {
      const jwt = typeof args.jwt === "string" ? args.jwt : "";
      const result = inspectGoogleJwt(jwt);
      return {
        isError: !result.ok,
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }
    default: {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool "${name}".` }],
      };
    }
  }
}

export function GET() {
  return Response.json(
    {
      name: "passlet-docs-mcp",
      version: PASSLET_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      transport: "streamable-http",
      endpoint: `${SITE_MANIFEST.url}/mcp`,
      tools: TOOLS.map((t) => t.name),
    },
    { headers: { "Cache-Control": "public, max-age=300", ...CORS_HEADERS } }
  );
}

export async function POST(request: Request) {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredBytes = Number(contentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_MCP_BODY_BYTES) {
      return rpcError(null, -32_000, "Request body too large", 413);
    }
  }

  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return rpcError(null, -32_700, "Parse error");
  }
  if (Buffer.byteLength(bodyText, "utf-8") > MAX_MCP_BODY_BYTES) {
    return rpcError(null, -32_000, "Request body too large", 413);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(bodyText);
  } catch {
    return rpcError(null, -32_700, "Parse error");
  }
  if (!isJsonRpcRequest(raw)) {
    const rawId =
      isRecord(raw) &&
      (typeof raw.id === "string" || typeof raw.id === "number")
        ? raw.id
        : null;
    return rpcError(rawId, -32_600, "Invalid Request");
  }

  // Per the MCP Streamable HTTP transport, JSON-RPC notifications (messages
  // without an `id`, e.g. `notifications/initialized`) get no JSON body, just
  // HTTP 202 Accepted.
  // https://modelcontextprotocol.io/specification/2025-03-26/basic/transports#sending-messages-to-the-server
  if (raw.id === undefined) {
    return new Response(null, {
      status: 202,
      headers: { "Cache-Control": "no-store", ...CORS_HEADERS },
    });
  }

  switch (raw.method) {
    case "initialize": {
      return rpcResult(raw.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "passlet", version: PASSLET_VERSION },
      });
    }
    case "notifications/initialized":
    case "ping": {
      return rpcResult(raw.id, {});
    }
    case "tools/list": {
      return rpcResult(raw.id, { tools: TOOLS });
    }
    case "tools/call": {
      const params = raw.params ?? {};
      const name = typeof params.name === "string" ? params.name : "";
      const args = isRecord(params.arguments) ? params.arguments : {};
      const result = await handleToolCall(name, args);
      return rpcResult(raw.id, result);
    }
    default: {
      return rpcError(raw.id, -32_601, `Method not found: ${raw.method}`);
    }
  }
}
