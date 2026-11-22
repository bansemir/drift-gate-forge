import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // tools/differential: scratch harness scripts kept as they were used, not project sources;
    // .forge: the bundle that forge deploy --inspect leaves there
    ignores: ["node_modules", "dist", "coverage", ".superpowers", ".forge", "golden", "tools/differential"],
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx", "test/**/*.ts"],
    extends: [...tseslint.configs.recommended],
  },
);
