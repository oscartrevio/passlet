import ultracite from "ultracite/oxfmt";

export default {
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "examples/**",
    "packages/passlet/test/e2e/out/**",
  ],
  sortTailwindcss: {
    ...ultracite.sortTailwindcss,
    stylesheet: "./packages/ui/src/styles/globals.css",
  },
};
