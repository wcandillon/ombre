// Releases the retine package from main: the next version comes from the
// commit messages (feat: minor, fix: patch, BREAKING CHANGE: major).
// Publishing goes through npm trusted publishing (OIDC), no token needed.
export default {
  branches: ["main"],
  plugins: [
    "@semantic-release/commit-analyzer",
    "@semantic-release/release-notes-generator",
    ["@semantic-release/npm", { pkgRoot: "packages/retine" }],
    "@semantic-release/github",
  ],
};
