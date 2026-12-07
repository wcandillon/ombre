import wcandillon from "eslint-config-react-native-wcandillon";

export default [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      ".source/**",
      "generated/**",
      // Written as the documentation shows it, as the playground's programs are.
      "programs/hello.tsx",
      "out/**",
      "next-env.d.ts",
      "*.config.js",
      "*.config.mjs",
      "*.config.ts",
    ],
  },
  ...wcandillon,
  {
    files: ["**/*.{js,jsx,ts,tsx}"],
    languageOptions: {
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    settings: {
      "import/resolver": {
        typescript: {
          alwaysTryTypes: true,
        },
      },
    },
    rules: {
      "import/extensions": "off",
      "import/no-default-export": "off",
      "prettier/prettier": [
        "error",
        {
          trailingComma: "all",
        },
      ],
      "prefer-destructuring": "off",
      "no-bitwise": "off",
      "no-var": "off",
      "@typescript-eslint/no-var-requires": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-empty-function": "off",
    },
  },
];
