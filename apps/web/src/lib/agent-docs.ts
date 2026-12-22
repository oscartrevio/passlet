import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { SITE_MANIFEST } from "@/lib/site";

// Routes that use this module are prerendered with `force-static`, so these
// reads run once during `next build` (cwd = apps/web) and the deployed output
// never needs the repo files at runtime; `turbopackIgnore` keeps the tracer
// from bundling the whole monorepo into the server output.
const REPO_ROOT = path.resolve(process.cwd(), "../..");
const GITHUB_BLOB = `${SITE_MANIFEST.github}/blob/main/`;
const GITHUB_TREE = `${SITE_MANIFEST.github}/tree/main/`;
const GITHUB_RAW = `${SITE_MANIFEST.github.replace("https://github.com", "https://raw.githubusercontent.com")}/main/`;

const EXAMPLE_SKIP_DIRS = {
  node_modules: true,
  ".next": true,
  assets: true,
} satisfies Record<string, true>;
const EXAMPLE_SOURCE = /\.(ts|tsx)$|^\.env\.example$/;
const H1_PREFIX = /^# /;
const EXAMPLE_LANGS = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".example": "sh",
} satisfies Record<string, string>;

export interface DocGuide {
  description: string;
  file: string;
  slug: string;
  title: string;
}

/** Ordered list of in-repo guides served under `/docs/<slug>.md` and included in `llms-full.txt`. */
export const DOC_GUIDES: readonly DocGuide[] = [
  {
    slug: "getting-started",
    file: "docs/getting-started.md",
    title: "Getting Started",
    description: "Install passlet and issue your first Apple and Google pass",
  },
  {
    slug: "credentials",
    file: "docs/credentials.md",
    title: "Credentials",
    description:
      "Apple Pass Type ID certificates, WWDR, and Google service accounts",
  },
  {
    slug: "pass-types",
    file: "docs/pass-types.md",
    title: "Pass Types",
    description:
      "Loyalty, event tickets, boarding passes, coupons, gift cards, generic, and Apple Poster Generic Passes",
  },
  {
    slug: "fields-and-layout",
    file: "docs/fields-and-layout.md",
    title: "Fields and Layout",
    description:
      "Field slots, defaults, hiding values, date/number/currency formatting, change messages",
  },
  {
    slug: "images-barcodes-and-localization",
    file: "docs/images-barcodes-and-localization.md",
    title: "Images, Barcodes, Relevance, NFC, and Localization",
    description:
      "Image slots, barcode formats, locations, beacons, NFC/Smart Tap, and BCP 47 locales",
  },
  {
    slug: "serving-passes",
    file: "docs/serving-passes.md",
    title: "Serving Passes",
    description:
      "Required HTTP headers, save links, caching, and Next.js / Hono / Express checklists",
  },
  {
    slug: "multiple-passes",
    file: "docs/multiple-passes.md",
    title: "Multiple Passes & Grouping",
    description:
      "createBundle(), .pkpasses archives, multi-pass Google JWTs, and content.group",
  },
  {
    slug: "updating-passes",
    file: "docs/updating-passes.md",
    title: "Updating Passes",
    description:
      "load(), Apple web service (wallet.handler), APNs pushes, Google publish/sendMessage/expire",
  },
  {
    slug: "deploying",
    file: "docs/deploying.md",
    title: "Deploying & External Signers",
    description:
      "Production checklist, KMS/HSM external signers, CLI inspector, and passlet/testing",
  },
  {
    slug: "errors",
    file: "docs/errors.md",
    title: "Errors",
    description:
      "Auto-generated catalog of every WalletError code, HTTP status, cause, and fix",
  },
];

export const AGENT_ROUTES = [
  "/llms.txt",
  "/llms-full.txt",
  "/skill.md",
  ...DOC_GUIDES.map((g) => `/docs/${g.slug}.md`),
];

export function readRepoFile(file: string): Promise<string> {
  return readFile(
    path.join(/*turbopackIgnore: true*/ REPO_ROOT, file),
    "utf-8"
  );
}

export function findDocGuide(slug: string): DocGuide | undefined {
  const clean = slug.endsWith(".md") ? slug.slice(0, -3) : slug;
  return DOC_GUIDES.find((g) => g.slug === clean);
}

const DOC_LINK = /^(?:\.\/|\.\.\/docs\/|docs\/)([a-z0-9-]+)\.md$/;

// Links between guides are served on the site as /docs/<slug>.md; every other
// relative link points into the repo (examples, README, LICENSE, ...).
function resolveRelativeHref(href: string, base: URL): string {
  const hashIndex = href.indexOf("#");
  const target = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : href.slice(hashIndex);
  const match = DOC_LINK.exec(target);
  const slug = match?.[1];
  const guide = slug ? findDocGuide(slug) : undefined;
  if (guide) {
    return `${SITE_MANIFEST.url}/docs/${guide.slug}.md${hash}`;
  }
  return new URL(href, base).href;
}

// Inlined docs lose their position in the repo, so relative links are pinned
// to the site's docs routes or a repo URL via `base`; the README's HTML
// header image is noise for agents.
function toStandaloneMarkdown(markdown: string, base: URL): string {
  return markdown
    .replaceAll(/<picture>[\s\S]*?<\/picture>\s*/g, "")
    .replaceAll(
      /\]\((?!https?:|#|mailto:)([^)\s]+)\)/g,
      (_, href: string) => `](${resolveRelativeHref(href, base)})`
    )
    .trim();
}

async function listExampleSources(): Promise<string[]> {
  const sources: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(
      path.join(/*turbopackIgnore: true*/ REPO_ROOT, dir),
      {
        withFileTypes: true,
      }
    );
    const subdirs: string[] = [];
    for (const entry of entries) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!(entry.name in EXAMPLE_SKIP_DIRS)) {
          subdirs.push(rel);
        }
      } else if (EXAMPLE_SOURCE.test(entry.name)) {
        sources.push(rel);
      }
    }
    await Promise.all(subdirs.map((sub) => walk(sub)));
  }
  await walk("examples");
  return sources.toSorted();
}

export async function llmsTxt(): Promise<string> {
  const sources = await listExampleSources();
  const site = SITE_MANIFEST.url;
  return `# ${SITE_MANIFEST.name}

> ${SITE_MANIFEST.description}

Passlet is a zero-dependency TypeScript library (\`npm install passlet\`) for Node.js 20.19+ / 22.12+ servers. Define a pass template once with \`new Wallet()\` and \`wallet.loyalty()\` / \`eventTicket()\` / \`boardingPass()\` / \`coupon()\` / \`giftCard()\` / \`generic()\`, then call \`create()\` per recipient to get signed \`.pkpass\` bytes for Apple and a save JWT for Google.

- Run it on the server only; signing credentials must never reach the client.
- Failures throw \`WalletError\`; branch on its \`code\`, never on message text.
- Verify passes locally without a phone via \`npx passlet inspect\`, \`npx passlet doctor\`, \`passlet/inspect\`, and \`passlet/testing\`.
- Read-only MCP endpoint (docs, error catalog, live template validator): \`${site}/mcp\`.

## Docs

- [Full documentation](${site}/llms-full.txt): SKILL.md, README, every guide, auto-generated error catalog, and every example's source in one markdown file
- [Agent skill](${site}/skill.md): concise usage rules for coding agents (\`npx skills add oscartrevio/passlet\`)
${DOC_GUIDES.map((g) => `- [${g.title}](${site}/docs/${g.slug}.md): ${g.description}`).join("\n")}

## Examples

- [Examples guide](${GITHUB_RAW}examples/README.md): HTTP headers, environment variables, and common pitfalls
${sources
  // Next.js dynamic segments like `[serial]` would otherwise break the
  // markdown link syntax that llms.txt parsers rely on.
  .map(
    (file) =>
      `- [${file.slice("examples/".length).replaceAll(/[[\]]/g, "\\$&")}](${GITHUB_RAW}${file.replaceAll("[", "%5B").replaceAll("]", "%5D")})`
  )
  .join("\n")}

## Optional

- [Playground](${site}): design a pass in the browser and add it to Apple or Google Wallet
- [Source code](${SITE_MANIFEST.github}): library, playground, docs, and examples monorepo
- [npm package](https://www.npmjs.com/package/passlet)
`;
}

export async function llmsFullTxt(): Promise<string> {
  const [skill, readme, examplesGuide, guides, sources] = await Promise.all([
    readRepoFile("SKILL.md"),
    readRepoFile("README.md"),
    readRepoFile("examples/README.md"),
    Promise.all(
      DOC_GUIDES.map(async (g) => ({
        guide: g,
        body: await readRepoFile(g.file),
      }))
    ),
    listExampleSources(),
  ]);
  const guideBlocks = guides.map(({ body }) =>
    toStandaloneMarkdown(body, new URL("docs/", GITHUB_BLOB)).replace(
      H1_PREFIX,
      "## Guide: "
    )
  );
  const sourceBlocks = await Promise.all(
    sources.map(async (file) => {
      const ext = path.extname(file);
      const lang =
        ext === ".ts" || ext === ".tsx" || ext === ".example"
          ? EXAMPLE_LANGS[ext]
          : "";
      const rawCode = await readRepoFile(file);
      const code = rawCode.trimEnd();
      return `### ${file}\n\nSource: ${GITHUB_TREE}${path.posix.dirname(file)}\n\n\`\`\`${lang}\n${code}\n\`\`\``;
    })
  );
  return `# ${SITE_MANIFEST.name}

> ${SITE_MANIFEST.description}

${toStandaloneMarkdown(readme, new URL(GITHUB_BLOB))}

---

## Agent Skill (SKILL.md)

${skill.trim()}

---

${guideBlocks.join("\n\n---\n\n")}

---

${toStandaloneMarkdown(examplesGuide, new URL("examples/", GITHUB_BLOB))}

## Example sources

${sourceBlocks.join("\n\n")}
`;
}
