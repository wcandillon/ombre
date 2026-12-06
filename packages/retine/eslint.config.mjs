import wcandillon from "eslint-config-react-native-wcandillon";

export default [
  {
    ignores: ["node_modules/**", "dist/**", ".retine/**", "*.config.js", "*.config.ts", "**/__tests__/**"],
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
