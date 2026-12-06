import wcandillon from "eslint-config-react-native-wcandillon";

export default [
  {
    // The examples are programs in the language, not React components.
    ignores: ["node_modules/**", "dist/**", ".vite/**", ".retine/**", "*.config.js", "*.config.ts", "src/examples/*.tsx"],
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
    },
  },
];
