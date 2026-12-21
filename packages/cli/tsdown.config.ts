import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["./src/index.ts"],
  format: ["esm"],
  clean: true,
  outDir: "./dist",
  banner: {
    js: "#!/usr/bin/env bun",
  },
  deps: {
    alwaysBundle: [/@route-kit\/.*/u],
  },
});
