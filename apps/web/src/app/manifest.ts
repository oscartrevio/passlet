import type { MetadataRoute } from "next";

import { DEFAULT_COLOR } from "@/lib/data";
import { SITE_MANIFEST } from "@/lib/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    ...SITE_MANIFEST,
    icons: [
      {
        src: `/favicon/favicon-${DEFAULT_COLOR}.svg`,
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
