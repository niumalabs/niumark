import { defineConfig } from "@playwright/test"
import { fileURLToPath } from "node:url"

process.env.NIUMARK_TEST_BIN ??= fileURLToPath(
  new URL("../target/release/niumark", import.meta.url),
)
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  use: { colorScheme: "light", launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
})
