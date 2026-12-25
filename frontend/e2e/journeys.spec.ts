import { expect, test } from "@playwright/test";
import { openApp, scrubTo, statusPixels, waitForBody } from "./helpers";

test.describe("home screen in a real browser, no service", () => {
  test("loads the 3D body with no errors and no off-origin requests", async ({ page }) => {
    const problems = await openApp(page);
    await waitForBody(page);
    await expect(page.getByRole("region", { name: "Mission" })).toContainText("28.5 min");
    await expect(page.getByText("Decision support, not diagnosis.")).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("loads only the base body model at start", async ({ page }) => {
    const models: string[] = [];
    page.on("request", (r) => r.url().includes("/models/") && models.push(r.url().split("/models/")[1]));
    await openApp(page);
    await waitForBody(page);
    expect(models).toEqual(["body-male.glb"]);
  });

  test("the body actually glows amber and green at the end of day 3", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    const px = await statusPixels(page);
    expect(px.amber).toBeGreaterThan(500); // brain, spine, hip
    expect(px.green).toBeGreaterThan(500); // lungs, heart
    expect(px.red).toBeLessThan(50);
  });

  test("scrubbing to the 14:00 acute event turns the heart red on screen", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    await scrubTo(page, 14);
    const px = await statusPixels(page);
    expect(px.red).toBeGreaterThan(300);
    await expect(
      page.getByRole("region", { name: "Physical health" }).getByRole("group", { name: "Heart rate", exact: true }),
    ).toContainText("Alert");
  });

  test("hiding a layer changes what is drawn", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    const before = await page.locator(".body-host canvas").screenshot();
    await page.locator("summary", { hasText: "Layers" }).click(); // the Layers dropdown starts closed
    await page.getByRole("checkbox", { name: "Show muscles" }).uncheck();
    await page.waitForTimeout(300);
    const after = await page.locator(".body-host canvas").screenshot();
    expect(after.equals(before)).toBe(false);
  });

  test("zooming into the chest fetches its detail once and the heart fills more of the view", async ({ page }) => {
    const models: string[] = [];
    page.on("request", (r) => r.url().includes("/models/") && models.push(r.url().split("/models/")[1]));
    await openApp(page);
    await waitForBody(page);
    const wholeBody = await statusPixels(page);
    await page.getByRole("button", { name: "Chest" }).click();
    await page.waitForTimeout(1200);
    const chest = await statusPixels(page);
    expect(chest.green).toBeGreaterThan(wholeBody.green * 3);
    await page.getByRole("button", { name: "Back to whole body" }).click();
    await page.getByRole("button", { name: "Chest" }).click();
    await page.waitForTimeout(500);
    expect(models.filter((m) => m === "body-male.chest.glb")).toHaveLength(1);
  });

  test("every region zoom frames something that glows", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    for (const region of ["Head", "Chest", "Abdomen", "Pelvis and legs"]) {
      await page.getByRole("button", { name: region }).click();
      await page.waitForTimeout(1200);
      const px = await statusPixels(page);
      expect(px.green + px.amber + px.red, `${region} shows glowing structures`).toBeGreaterThan(1000);
      await page.getByRole("button", { name: "Back to whole body" }).click();
      await page.waitForTimeout(800);
    }
  });

  test("insight on stress: amber brain fills the view; exit restores the controls", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    await page.getByRole("button", { name: "Show stress on body" }).click();
    await page.waitForTimeout(1200);
    await expect(page.getByRole("heading", { name: "Insight: Stress" })).toBeVisible();
    const px = await statusPixels(page);
    expect(px.amber).toBeGreaterThan(20_000);
    expect(px.green).toBeLessThan(500); // the lungs' glow is off in insight
    await page.getByRole("button", { name: "Exit insight" }).click();
    await expect(page.locator("summary", { hasText: "Layers" })).toBeVisible(); // the controls are back
  });

  test("the heart visibly beats when zoomed in", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    await page.getByRole("button", { name: "Chest" }).click();
    await page.getByRole("button", { name: "Heart", exact: true }).click();
    await page.waitForTimeout(1500);
    const frames = new Set<string>();
    for (let i = 0; i < 10; i++) {
      frames.add((await page.locator(".body-host canvas").screenshot()).toString("base64"));
      await page.waitForTimeout(60);
    }
    expect(frames.size).toBeGreaterThan(3);
  });

  test("trend chart hover shows time, value and Status", async ({ page }) => {
    await openApp(page);
    const svg = page.getByRole("region", { name: "Trends" }).locator("svg");
    await svg.scrollIntoViewIfNeeded();
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width * 0.62, box.y + box.height / 2, { steps: 4 });
    await expect(page.locator(".trend__tooltip")).toContainText("Day 3 · 15:00");
    await expect(page.locator(".trend__tooltip")).toContainText("96 bpm");
    await expect(page.locator(".trend__tooltip")).toContainText("Watch");
  });

  test("Emergency and Help open the emergency flow on this person's tablet", async ({ page }) => {
    await openApp(page);
    const requested: string[] = [];
    // Stand-in for the emergency page: this suite runs with no service.
    await page.route("**/emergency.html*", (route) => {
      requested.push(new URL(route.request().url()).search);
      return route.fulfill({ contentType: "text/html", body: "<title>emergency</title>" });
    });
    await page.getByRole("button", { name: "Emergency" }).click();
    await page.waitForURL("**/emergency.html?crew=*&start=emergency");
    await page.goBack();
    await page.getByRole("button", { name: "Help a crewmate" }).click();
    await page.waitForURL(/emergency\.html\?crew=[A-Z]&start=help$/);
    expect(requested).toHaveLength(2);
  });

  test("a measurement card opens, traps focus and closes with Escape", async ({ page }) => {
    await openApp(page);
    const details = page.getByRole("button", { name: "Heart rate details", exact: true });
    await details.click();
    const card = page.getByRole("dialog", { name: "Heart rate" });
    await expect(card).toContainText("70 bpm");
    // Spec 5's structured card, bundled from content/cards/heart_rate.json.
    await expect(card.getByRole("region", { name: "Why it matters" })).toContainText("Risk of Cardiovascular Adaptations");
    await card.locator("summary", { hasText: "If abnormal" }).click(); // closed while the reading is Normal
    await expect(card.getByRole("region", { name: "If abnormal" }).getByRole("term")).toHaveCount(4);
    await card.screenshot({ path: "test-results/card-heart-rate.png" });
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      expect(await card.evaluate((c) => c.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(details).toBeFocused();
  });

  test("a malformed replay file shows a message, not a blank page", async ({ page }) => {
    await page.route((url) => url.pathname === "/bad.json", (r) => r.fulfill({ json: { readings: [] } }));
    await page.goto("/?replay=/bad.json");
    await expect(page.getByText("Could not load replay file: missing crew, profile, events")).toBeVisible();
  });

  test("a replay address that returns a web page gets a plain explanation", async ({ page }) => {
    await page.goto("/?replay=/does-not-exist.json"); // the static server answers with index.html
    await expect(page.getByText(/returned a web page, not a replay file/)).toBeVisible();
  });

  test("a replay from another address is refused without being fetched", async ({ page }) => {
    const offOrigin: string[] = [];
    page.on("request", (r) => !r.url().startsWith("http://localhost") && offOrigin.push(r.url()));
    await page.goto("/?replay=https://example.com/fake.json");
    await expect(page.getByText("replay files must come from this app's own address")).toBeVisible();
    expect(offOrigin).toEqual([]);
  });

  test("a missing replay file shows a message", async ({ page }) => {
    await page.goto("/?replay=/nope.json");
    await expect(page.getByText(/Could not load replay file/)).toBeVisible();
  });
});

test.describe("female crew member", () => {
  test("loads the female body, which glows and zooms like the male one", async ({ page }) => {
    const models: string[] = [];
    page.on("request", (r) => r.url().includes("/models/") && models.push(r.url().split("/models/")[1]));
    // The shipped sample used by `npm run dev:female`.
    const problems = await openApp(page, "/?replay=/replay/mars-day3-female.json");
    await expect(page.locator('.body-host[data-model="female"][data-loaded="true"]')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(700);
    await expect(page.getByText(/Female organs\. Muscles, skeleton and vessels are approximate/)).toBeVisible();
    const px = await statusPixels(page);
    expect(px.green).toBeGreaterThan(500); // female lungs and heart
    expect(px.amber).toBeGreaterThan(500);
    await page.getByRole("button", { name: "Chest" }).click();
    await page.waitForTimeout(1200);
    expect(models).toEqual(["body-female.glb", "body-female.chest.glb"]);
    expect(problems).toEqual([]);
  });
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Emergency stays on screen while scrolling", async ({ page }) => {
    await openApp(page);
    await waitForBody(page);
    for (const y of [0, 1200, 3000]) {
      await page.evaluate((y) => scrollTo(0, y), y);
      await expect(page.getByRole("button", { name: "Emergency" })).toBeInViewport();
    }
  });
});

test.describe("cabin CO₂ banner", () => {
  test("shows while the cabin's 1-hour CO₂ average is over the limit (10:00-12:00) and clears after", async ({ page }) => {
    const problems = await openApp(page, "/?replay=/replay/mars-day3-female.json&cabin=/replay/iss-cabin-day3.json");
    const banner = page.getByRole("status", { name: "Cabin CO₂" });
    await expect(page.getByRole("region", { name: "Mission" })).toContainText("41.9 mGy");
    await expect(banner).toHaveCount(0);
    await scrubTo(page, 10);
    await expect(banner).toContainText("Cabin CO₂ high: 3.4 mmHg (1-hour average)");
    await expect(banner).toContainText("Limit 3 mmHg, 1-hour average");
    await banner.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/co2-banner.png" });
    await scrubTo(page, 12);
    await expect(banner).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});

test.describe('"Why this forecast?"', () => {
  test("draws what drove the model on the body with no Status colours", async ({ page }) => {
    const problems = await openApp(page);
    await waitForBody(page);
    await expect(page.getByRole("region", { name: "Readiness forecast" })).toContainText("6.4 of 10");
    await page.getByRole("button", { name: "Why this forecast?" }).click();
    await expect(page.getByRole("heading", { name: "What drove the model" })).toBeVisible();
    await page.waitForTimeout(1200); // camera settles on the whole body
    await page.locator(".body-host").screenshot({ path: "test-results/why-forecast.png" });
    const px = await statusPixels(page);
    console.log(`status pixels in the why view: ${JSON.stringify(px)}`);
    expect(px.green + px.amber + px.red).toBeLessThan(150);
    expect(px.explain).toBeGreaterThan(100); // the brain heat-map at whole-body zoom
    await page.getByRole("button", { name: "Back to body" }).click();
    await expect(page.getByRole("heading", { name: "What drove the model" })).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});

test.describe("Mission profile switcher", () => {
  for (const width of [1440, 390]) {
    test(`stays at the top, is a large target and switches the delay (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page);
      const bar = page.getByRole("region", { name: "Mission" });
      const barBox = (await bar.boundingBox())!;
      const mainBox = (await page.getByRole("main").boundingBox())!;
      expect(barBox.y).toBeLessThan(mainBox.y);
      const select = bar.getByRole("combobox", { name: "Mission profile" });
      expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await select.selectOption({ label: "Space station (ISS)" });
      await expect(bar).toContainText("0 min");
      // Emergency is still first in the tab order from a fresh page.
      await page.reload();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Emergency" })).toBeFocused();
    });
  }
});
