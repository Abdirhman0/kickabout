import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";
import { PROVIDER_HOST_PATTERN } from "./packages/config/provider-hosts.js";

const providerHostRule = {
  "no-restricted-syntax": [
    "error",
    {
      selector: `Literal[value=/${PROVIDER_HOST_PATTERN}/]`,
      message: "Provider hostnames may only appear in packages/providers/src/http/** (use BudgetedClient).",
    },
    {
      selector: `TemplateElement[value.raw=/${PROVIDER_HOST_PATTERN}/]`,
      message: "Provider hostnames may only appear in packages/providers/src/http/** (use BudgetedClient).",
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      ".claude/**",
      "**/node_modules/**",
      "**/dist/**",
      "**/.turbo/**",
      "apps/web/public/**",
      "apps/sim-worker/**",
      "data/**",
      "**/drizzle/**",
      "**/*.d.ts",
      "**/playwright-report/**",
      "**/test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser }, ecmaVersion: 2023, sourceType: "module" },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/no-explicit-any": "error",
      ...providerHostRule,
    },
  },
  {
    files: ["packages/providers/src/http/**", "packages/config/provider-hosts.js", "eslint.config.js"],
    rules: { "no-restricted-syntax": "off" },
  },
);
