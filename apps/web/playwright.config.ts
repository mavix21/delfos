import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:4186";

export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL,
    viewport: { width: 1440, height: 1068 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "bun run vite preview --port 4186 --strictPort",
    url: baseURL + "/preview",
  },
});
