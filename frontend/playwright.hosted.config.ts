import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The public copy, served under the same path as on GitHub Pages.
export default defineConfig({
  ...base,
  testDir: "./e2e-hosted",
  use: { ...base.use, baseURL: "http://localhost:4174/stellarforge/" },
  webServer: {
    command: "npm run build:hosted && npx vite preview --base /stellarforge/ --outDir dist-hosted --port 4174 --strictPort",
    url: "http://localhost:4174/stellarforge/",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
