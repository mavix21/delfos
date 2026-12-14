import { defineConfig } from "@inlang/paraglide-js";

export default defineConfig({
  outputStructure: "locale-modules",
  strategy: ["cookie", "baseLocale"],
  isServer: "import.meta.env.SSR",
  isDevelopment: "import.meta.env.DEV",
});
