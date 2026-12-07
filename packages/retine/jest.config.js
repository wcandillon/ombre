/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  globalSetup: "<rootDir>/jest.setup.mjs",
  globalTeardown: "<rootDir>/jest.teardown.mjs",
  extensionsToTreatAsEsm: [".ts", ".tsx"],
  testMatch: ["**/__tests__/**/*.test.ts"],
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "mjs", "json", "node"],
  setupFilesAfterEnv: ["./src/__tests__/setup/index.ts"],
  // A compiled program imports the language by its name.
  moduleNameMapper: {
    "^@wcandillon/retine$": "<rootDir>/src/index.ts",
    "^@wcandillon/retine/jsx-runtime$": "<rootDir>/src/jsx-runtime.ts",
  },
  transform: {
    "^.+\\.(ts|tsx)$": [
      "babel-jest",
      {
        presets: [
          ["@babel/preset-env", { targets: { node: "current" } }],
          "@babel/preset-typescript",
        ],
      },
    ],
  },
  transformIgnorePatterns: ["node_modules/(?!(webgpu)/)"],
};
