import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import jsPlugins, {
  jsPluginSettings,
  selectJsPlugins,
} from "ultracite/oxlint/js-plugins";
import next from "ultracite/oxlint/next";
import nextJsPlugins from "ultracite/oxlint/next/js-plugins";
import react from "ultracite/oxlint/react";
import shadcn from "ultracite/oxlint/shadcn";
import vitest from "ultracite/oxlint/vitest";

// Bun 1.5's `bun lint` reads oxlint.config.ts natively and runs ~1,048 built-in
// rules plus JS plugins (anti-slop, @interfere/landmines, @shadcn/lint,
// eslint-plugin-github, eslint-plugin-sonarjs, eslint-plugin-tsdoc, and
// oxlint-plugin-react-doctor). Strip the handful of Oxlint built-in rules
// Bun 1.5 does not implement yet so `bun lint` never exits 2 on unknown rules.
const UNSUPPORTED_PLUGINS: Record<string, true> = {
  jsdoc: true,
  vue: true,
};

const UNSUPPORTED_RULES: Record<string, true> = {
  "typescript/no-unsafe-class-instance-assignment": true,
  "vitest/padding-around-after-each-blocks": true,
  "vitest/padding-around-before-all-blocks": true,
  "vitest/padding-around-before-each-blocks": true,
  "vitest/padding-around-describe-blocks": true,
  "vitest/padding-around-expect-groups": true,
};

const isConfigObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const forBun = <T extends Record<string, unknown>>(config: T): T => {
  const copy: Record<string, unknown> = { ...config };

  if (isConfigObject(copy.rules)) {
    copy.rules = Object.fromEntries(
      Object.entries(copy.rules).filter(
        ([name]) => !name.startsWith("jsdoc/") && !UNSUPPORTED_RULES[name]
      )
    );
  }

  if (Array.isArray(copy.plugins)) {
    const plugins: unknown[] = copy.plugins;
    copy.plugins = plugins.filter(
      (plugin) => !UNSUPPORTED_PLUGINS[String(plugin)]
    );
  }

  if (Array.isArray(copy.overrides)) {
    const overrides: unknown[] = copy.overrides;
    copy.overrides = overrides.map((entry) =>
      isConfigObject(entry) ? forBun(entry) : entry
    );
  }

  if (Array.isArray(copy.extends)) {
    const extended: unknown[] = copy.extends;
    copy.extends = extended.map((entry) =>
      isConfigObject(entry) ? forBun(entry) : entry
    );
  }

  // SAFETY: `copy` preserves the input config object's keys while filtering
  // unsupported rule/plugin names for Bun 1.5 compatibility.
  return copy as T;
};

// @interfere/landmines v0.4.0 exposes all rules under one `landmines/*`
// namespace (ultracite@8.3.2's preset targeted v0.1's split namespaces).
const landminesPlugin = {
  jsPlugins: [{ name: "landmines", specifier: "@interfere/landmines" }],
  rules: {
    "landmines/no-clipboard-read-text": "error" as const,
    "landmines/no-cold-import-in-test": "error" as const,
    "landmines/no-cold-start-in-test": "error" as const,
    "landmines/no-elapsed-time-bound": "error" as const,
    "landmines/no-fixed-sleep": "error" as const,
    "landmines/no-flake-masking": "error" as const,
    "landmines/no-imported-mutation": "error" as const,
    "landmines/no-self-container-query": "error" as const,
    "landmines/no-shared-signal": "error" as const,
    "landmines/no-silent-catch": "error" as const,
    "landmines/no-stale-render-assertion": "error" as const,
    "landmines/no-styling-class-assertion": "error" as const,
    "landmines/no-unsignaled-poll": "error" as const,
    "landmines/package-exports": "error" as const,
    "landmines/strict-msw": "error" as const,
    "landmines/test-file-names": "error" as const,
  },
};

const tsdocPlugin = forBun(selectJsPlugins(["tsdoc"]));

export default {
  env: core.env,
  extends: [
    forBun(core),
    forBun(react),
    forBun(next),
    forBun(vitest),
    jsPlugins,
    tsdocPlugin,
    nextJsPlugins,
    antiSlop,
    shadcn,
    landminesPlugin,
  ],
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    "examples/**",
    "packages/passlet/test/e2e/out/**",
  ],
  jsPlugins: [
    ...(jsPlugins.jsPlugins ?? []),
    ...(tsdocPlugin.jsPlugins ?? []),
    ...(shadcn.jsPlugins ?? []),
    ...landminesPlugin.jsPlugins,
  ],
  options: {
    typeAware: true,
  },
  settings: {
    ...jsPluginSettings,
    shadcn: {
      ui: "apps/web/src/components/ui",
    },
  },
  rules: {
    // Bun 1.5 native high-signal rules
    "bun/jsx-no-forbidden-nesting": "error",
    "bun/no-array-just-to-count": "error",
    "bun/no-cast-to-brand": "error",
    "bun/no-negative-repeat-count": "error",
    "bun/no-redundant-catch-type": "error",
    "bun/no-unhandled-emitter-errors": "error",
    "bun/no-useless-spread-fallback": "error",
    "bun/prefer-timeout-signal": "error",
    "bun/react-no-latest-value-ref": "error",
    "bun/react-no-local-render-helpers": "error",
    "bun/react-no-namespace-hooks": "error",
    "bun/react-prefer-updater-function": "error",

    // Repo conventions aligned with passlet's zero-dep library style:
    // - Named function declarations are idiomatic across this codebase.
    "func-style": "off",
    "no-use-before-define": ["error", { functions: false, variables: false }],
    // - Inline comments on constant tables and schema fields are helpful.
    "no-inline-comments": "off",
    // - `for (let i = 0; ...; i++)` is clear in binary DER/ZIP parsers.
    "no-plusplus": "off",
    // - Passlet implements its own runtime validator (`src/schema/check.ts`) and
    //   JSON/DER parsers where `unknown` boundary checks and `Record<string, unknown>`
    //   are unavoidable by design; keep the high-signal anti-slop rules on!
    "anti-slop/no-runtime-typeof": "off",
    "anti-slop/no-shape-in-symbol-names": "off",
    "anti-slop/no-unsafe-dictionary-type": "off",
    "anti-slop/no-unknown-parameters": "off",
    "anti-slop/no-object-parameters": "off",
    // - Public async APIs (`create()`, `createBundle()`, `issue()`) intentionally
    //   use `async` so synchronous validation throws become rejected Promises.
    "require-await": "off",
    "typescript/promise-function-async": "off",
    "typescript/return-await": ["error", "in-try-catch"],
    // - Allow standard truthy/falsy narrowing where TypeScript already narrows safely.
    "typescript/strict-boolean-expressions": "off",
    "typescript/method-signature-style": "off",
    "typescript/consistent-return": "off",
    "typescript/no-confusing-void-expression": [
      "error",
      { ignoreArrowShorthand: true },
    ],
    // - Node built-in event/callback APIs (`node:http2`, `node:http`, `crypto.sign`)
    //   legitimately wrap callbacks with `new Promise`.
    "promise/avoid-new": "off",
    // - Formatting/naming noise rules that don't catch bugs.
    "sonarjs/shorthand-property-grouping": "off",
    "sonarjs/no-undefined-assignment": "off",
    "sonarjs/function-name": "off",
    "sonarjs/max-union-size": "off",
    "require-unicode-regexp": "off",
    "prefer-named-capture-group": "off",
    "unicorn/consistent-function-scoping": "off",
    // - `anti-slop/require-readable-spacing` does not auto-fix inside switch
    //   cases with comments; keep other anti-slop rules strict.
    "anti-slop/require-readable-spacing": "off",
  },
  overrides: [
    {
      files: ["oxlint.config.ts", "oxfmt.config.ts"],
      rules: {
        "anti-slop/no-known-value-widening": "off",
        "anti-slop/require-safety-comment-for-type-assertion": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["**/*.{js,mjs,cjs}"],
      rules: {
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
    {
      files: ["apps/web/src/components/ui/**"],
      rules: {
        "shadcn/no-arbitrary-values": "off",
        "shadcn/no-restyle": "off",
        "shadcn/require-static-classes": "off",
      },
    },
    {
      files: ["apps/web/**"],
      rules: {
        // apps/web uses custom CSS tokens/utilities (border-overlay, soft-shadow,
        // pass-letterpress, transition-[...], env(safe-area-inset-bottom)) and
        // SVG/OG image inline styles. Keep shadcn/no-restyle on!
        "shadcn/no-arbitrary-values": "off",
        "shadcn/no-unknown-classes": "off",
        "shadcn/no-raw-colors": "off",
        "shadcn/no-inline-styles": "off",
        // Intentional public playground actions (rate-limited, no auth required).
        "react-doctor/server-auth-actions": "off",
      },
    },
    {
      files: ["**/src/index.ts"],
      rules: {
        "oxc/no-barrel-file": "off",
      },
    },
    {
      files: [
        "**/*.test.ts",
        "**/*.test-d.ts",
        "packages/passlet/test/**",
        "packages/passlet/vitest.config.ts",
      ],
      plugins: ["vitest"],
      rules: {
        // Test suites intentionally exercise invalid inputs, module mocks for
        // loopback APNs/Google stubs, SHA-1 Apple manifest oracles, e2e timeouts,
        // and multi-assertion integration flows.
        "anti-slop/no-known-value-widening": "off",
        "anti-slop/no-module-mocking": "off",
        "anti-slop/require-safety-comment-for-type-assertion": "off",
        "github/filenames-match-regex": "off",
        "landmines/no-cold-start-in-test": "off",
        "landmines/no-flake-masking": "off",
        "landmines/test-file-names": "off",
        "sonarjs/hashing": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/unbound-method": "off",
        "vitest/max-expects": "off",
        "vitest/prefer-describe-function-title": "off",
        "vitest/prefer-expect-resolves": "off",
        "vitest/prefer-import-in-mock": "off",
        "vitest/prefer-strict-equal": "off",
        "vitest/prefer-to-be-falsy": "off",
        "vitest/prefer-to-be-truthy": "off",
        "vitest/prefer-to-contain": "off",
        "vitest/require-mock-type-parameters": "off",
        "vitest/require-top-level-describe": "off",
      },
    },
  ],
};
