import { defineConfig } from "tsup";

const shared = { format: ["esm" as const], target: "node22", sourcemap: true };

export default defineConfig([
  { ...shared, entry: ["src/index.ts"], dts: true },
  { ...shared, entry: ["src/cli.ts"], banner: { js: "#!/usr/bin/env node" } },
]);
