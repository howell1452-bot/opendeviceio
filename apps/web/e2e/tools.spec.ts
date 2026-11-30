import { expect, test } from "@playwright/test";

import { DOWNLOADS, downloadHref } from "../lib/downloads";

test("tools page download buttons point at the latest release", async ({ page }) => {
  await page.goto("/tools");
  for (const item of DOWNLOADS) {
    const link = page.locator(`a.download-button[download][href="${downloadHref(item.file)}"]`);
    await expect(link).toBeVisible();
  }
  await expect(page.locator('a[download][href*="/tree/main/integrations"]')).toHaveCount(0);
  await expect(page.getByText("Unsigned build").first()).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://opendeviceio.org/tools");
});
