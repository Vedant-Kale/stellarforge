import { existsSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { waitForBody } from "../e2e/helpers";

/** Everything must load from under the site's own path: no failed file, no error, no service call. */
async function open(page: Page, query = "") {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith("http") && !(url.host === "localhost:4174" && url.pathname.startsWith("/stellarforge/"))) problems.push(`outside the site: ${r.url()}`);
  });
  await page.goto(query);
  await waitForBody(page);
  return problems;
}

test("the health app and its 3D body work under the site's path", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Chest", exact: true }).click(); // loads the detailed chest model
  await page.waitForTimeout(2500); // longer than one crewmate-help poll
  expect(problems).toEqual([]);
});

test("another replay file loads", async ({ page }) => {
  const problems = await open(page, "?replay=/stellarforge/replay/shared/crew-A.json&cabin=/stellarforge/replay/shared/iss-cabin-dose-RR-1.json");
  expect(problems).toEqual([]);
});

test("live features stay hidden, even when asked for", async ({ page }) => {
  const problems = await open(page, "?live=1");
  await expect(page.getByRole("region", { name: "Today's tasks" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Saved checks" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Measure heart rate" })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("Emergency explains that the flow needs the local service", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /emergency/i }).first().click();
  const note = page.getByRole("dialog", { name: "The emergency flow is not on this website" });
  await expect(note).toContainText("needs the StellarForge service running on your own computer");
  await expect(note).toContainText("call your local emergency number");
  await expect(page).toHaveURL(/\/stellarforge\/$/);
  expect(existsSync("dist-hosted/emergency.html")).toBe(false);
});
