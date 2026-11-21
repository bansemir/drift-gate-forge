// CommonJS form on purpose: package.json has no "type" field (Forge bundler requirement),
// and an ESM-syntax config here makes Vite warn about its native config loader.
module.exports = {
  test: {
    include: ["test/**/*.test.ts"],
  },
};
