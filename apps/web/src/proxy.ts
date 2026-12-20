import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { COOKIE_MAX_AGE_ONE_YEAR, PASSLET_ID_COOKIE } from "@/lib/cookies";

const TEXT_MARKDOWN = /\btext\/markdown\b/i;

export function proxy(request: NextRequest) {
  // Content negotiation for AI agents: `curl -H "Accept: text/markdown" /`
  // gets /llms.txt directly without a discovery roundtrip or session cookie.
  const accept = request.headers.get("accept") ?? "";
  if (request.method === "GET" && TEXT_MARKDOWN.test(accept)) {
    const url = request.nextUrl.clone();
    url.pathname = "/llms.txt";
    const response = NextResponse.rewrite(url);
    response.headers.set("Vary", "Accept");
    return response;
  }

  const response = NextResponse.next();
  response.headers.set("Vary", "Accept");
  if (!request.cookies.get(PASSLET_ID_COOKIE)) {
    const id = crypto
      .randomUUID()
      .replaceAll("-", "")
      .slice(0, 8)
      .toUpperCase();
    response.cookies.set(PASSLET_ID_COOKIE, id, {
      maxAge: COOKIE_MAX_AGE_ONE_YEAR,
      path: "/",
    });
  }
  return response;
}

// Only run on the interactive playground home page so static/agent routes
// (/llms.txt, /llms-full.txt, /skill.md, /docs/*, /mcp, /sitemap.xml) stay
// cookie-free and CDN-cacheable.
export const config = {
  matcher: ["/"],
};
