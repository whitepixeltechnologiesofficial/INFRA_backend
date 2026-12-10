// S4-B7 — Web lint rules on top of the repo root .eslintrc.cjs.
//
// The crypto boundary: only app/lib/message-crypto.ts may import the crypto
// package. Every screen and every other lib file goes through that one file,
// so switching from the stub to the real Signal engine (after the security
// review) changes nothing in the web app. CI runs this lint on every PR.
module.exports = {
  overrides: [
    {
      files: ["app/**/*.ts", "app/**/*.tsx"],
      excludedFiles: ["app/lib/message-crypto.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["@wpt/crypto", "@wpt/crypto/*", "**/packages/crypto/**"],
                message:
                  "Use app/lib/message-crypto.ts. Only that file may import @wpt/crypto (S4-B7).",
              },
              {
                group: ["**/x3dh*", "**/double-ratchet*", "**/sender-key*", "**/primitives*", "@noble/*"],
                message: "No crypto code in the web app. Use app/lib/message-crypto.ts (S4-B7).",
              },
            ],
          },
        ],
      },
    },
  ],
};
