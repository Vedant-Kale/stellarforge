import { expect, test, type Page } from "@playwright/test";
import { advance, press } from "./helpers";

// Ticket 16 / story 12. Proposed TEAM VALUES (not from a source): touch targets at least
// 64 x 64 CSS px (gloves; above WCAG 2.2's 24 px minimum and 44 px enhanced) and body text
// at least 20 px. Checked on a tablet-sized viewport.
const MIN_TARGET = 64;
const MIN_TEXT = 20;

async function checkSizes(p: Page, where: string) {
  const buttons = p.locator("button:visible");
  const n = await buttons.count();
  expect(n, `${where}: buttons`).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const box = await buttons.nth(i).boundingBox();
    const label = await buttons.nth(i).innerText();
    expect(box!.height, `${where}: "${label}" height`).toBeGreaterThanOrEqual(MIN_TARGET);
    expect(box!.width, `${where}: "${label}" width`).toBeGreaterThanOrEqual(MIN_TARGET);
  }
  const body = await p.locator("main").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(body, `${where}: text size`).toBeGreaterThanOrEqual(MIN_TEXT);
}

test.use({ viewport: { width: 1024, height: 768 } });

test.beforeEach(async ({ request }) => {
  await request.post("/api/sim/reset");
});

test("emergency screens meet the glove-size team values", async ({ browser, request }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const b = await ctx.newPage();
  await a.goto("/emergency.html?crew=A");
  await b.goto("/emergency.html?crew=B");
  await checkSizes(a, "home");
  await press(a, "Emergency");
  await expect(a.getByTestId("urgency")).toBeVisible();
  await checkSizes(a, "verdict");
  await advance(request, 15);
  await expect(b.getByText(/CREW ALARM/)).toBeVisible();
  await checkSizes(b, "alarm");
  await b.getByRole("button", { name: /Accept/ }).click();
  await expect(b.getByRole("button", { name: "No response" })).toBeVisible();
  await checkSizes(b, "observer");
  await press(b, "No response");
  await expect(b.getByRole("heading", { name: "What is happening?" })).toBeVisible();
  await checkSizes(b, "questions");
  for (const answer of ["No response", "Not breathing", "Collapse", "Confirm"]) await press(b, answer);
  await expect(b.getByText(/This access is logged/)).toBeVisible();
  await checkSizes(b, "record");
  await press(b, "Next");
  await expect(b.getByRole("heading", { name: "Likely contributors" })).toBeVisible();
  await press(b, "Next");
  await expect(b.getByTestId("step-text")).toBeVisible();
  await checkSizes(b, "step");
  await press(b, "Close emergency");
  await checkSizes(b, "close");
  await ctx.close();
});
