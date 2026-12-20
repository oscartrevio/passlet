import { DOC_GUIDES, findDocGuide, readRepoFile } from "@/lib/agent-docs";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return DOC_GUIDES.flatMap((g) => [
    { slug: `${g.slug}.md` },
    { slug: g.slug },
  ]);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const guide = findDocGuide(slug);
  if (!guide) {
    return new Response("Not found", { status: 404 });
  }
  const body = await readRepoFile(guide.file);
  return new Response(body, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
