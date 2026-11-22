import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // tools/differential: scratch harness scripts kept as they were used, not project sources
    ignores: ["node_modules", "dist", "coverage", ".superpowers", "golden", "tools/differential"],
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx", "test/**/*.ts"],
    extends: [...tseslint.configs.recommended],
  },
);
