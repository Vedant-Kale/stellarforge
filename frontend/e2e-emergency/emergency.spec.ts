import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PY, SERVICE_ENV } from "../playwright.emergency.config";
import { ONE_WAY, advance, labelsShown, offlineNetwork, press, report } from "./helpers";

// The app as shipped: real protocols, profile, crew and routing.
test.beforeEach(async ({ request }) => {
  await request.post("/api/sim/reset");
});

test("golden UI run: manual press -> alarm -> rescuer -> CPR steps -> report -> delayed reply -> close (network blocked)", async ({ browser, request }) => {
  const ctx = await browser.newContext();
  const external = await offlineNetwork(ctx);
  const [a, b, c, ground] = await Promise.all([ctx.newPage(), ctx.newPage(), ctx.newPage(), ctx.newPage()]);
  await a.goto("/emergency.html?crew=A");
  await b.goto("/emergency.html?crew=B");
  await c.goto("/emergency.html?crew=C");
  await ground.goto("/emergency.html?view=console");

  // manual trigger -> verdict
  await press(a, "Emergency");
  await expect(a.getByTestId("urgency")).toHaveText("Urgency not assessed (manual start)");
  await labelsShown(a);

  // no answer in 15 s -> alarm on other tablets
  await advance(request, 15);
  await expect(b.getByText(/CREW ALARM/)).toBeVisible();
  await expect(c.getByText(/CREW ALARM/)).toBeVisible();
  await labelsShown(b);
  await expect(a.getByText("Crew alarm raised")).toBeVisible();

  // first to accept = Rescuer 1, observer question, then the questions that pick the protocol
  await b.getByRole("button", { name: /Accept/ }).click();
  await expect(b.getByText("Does the patient respond?").first()).toBeVisible();
  await press(b, "No response");
  await report(b, "No response", "Not breathing", "Collapse");
  await expect(b.getByTestId("route-banner")).toContainText("Using: CPR in microgravity");
  await expect(c.getByRole("button", { name: "Join as Rescuer 2" })).toBeVisible();

  // record (logged) -> contributors -> steps
  await expect(b.getByText(/This access is logged/)).toBeVisible();
  await labelsShown(b);
  await press(b, "Next");
  await expect(b.getByText("No history-based contributors available.")).toBeVisible();
  await press(b, "Next");
  await expect(b.getByRole("heading", { name: /^Step 1 of / })).toBeVisible();
  await expect(b.getByTestId("step-text")).toHaveCount(1);
  await expect(b.getByTestId("step-source")).toContainText(/Source: .+, section .+/);
  await labelsShown(b);
  const first = await b.getByTestId("step-text").textContent();
  await press(b, "Why this step?");
  await expect(b.getByTestId("why")).toContainText("recorded answer"); // model unreachable -> labelled recorded answer
  await expect(b.getByTestId("step-text")).toHaveText(first!);
  const total = Number((await b.getByRole("heading", { name: /^Step 1 of / }).textContent())!.split(" of ")[1]);
  for (let i = 1; i <= total; i++) {
    await expect(b.getByRole("heading", { name: `Step ${i} of ${total}`, exact: true })).toBeVisible();
    await expect(b.getByTestId("step-source")).toContainText(/section .+/);
    await press(b, "Next");
  }

  // ground report with expected reply time
  await expect(b.getByTestId("report")).toContainText("Expected reply at T+57 min");
  await labelsShown(b);

  // console: in transit, then arrives after one-way delay; reply reaches crew after another
  await expect(ground.getByText(/In transit/)).toBeVisible();
  await advance(request, ONE_WAY);
  await ground.getByLabel("Reply").fill("E2E flight surgeon reply.");
  await labelsShown(ground);
  await press(ground, "Send reply");
  await expect(ground.getByText("Reply sent.")).toBeVisible();
  await expect(b.getByTestId("ground-reply")).toHaveCount(0);
  await advance(request, ONE_WAY);
  await expect(b.getByTestId("ground-reply")).toContainText("E2E flight surgeon reply.");
  const labels = await (await request.get("/api/labels?crew=A")).json();
  expect(labels[0].text).toBe("E2E flight surgeon reply.");

  // patient sees who opened the record
  const log = await (await request.get("/api/access-log?crew=A&viewer=A")).json();
  expect(log.map((x: { actor: string }) => x.actor)).toEqual(["B"]);

  // Rescuer 1 closes: every tablet goes home, ground hears of it one delay later
  await press(b, "Close emergency");
  await press(b, "Recovered");
  await press(b, "Yes, close");
  for (const p of [a, b, c]) await expect(p.getByRole("button", { name: "Help a crewmate" })).toBeVisible();
  await expect(ground.getByText(/Emergency closed/)).toHaveCount(0);
  await advance(request, ONE_WAY);
  await expect(ground.getByText(/Emergency closed at T\+\d+ s by B: recovered\./)).toBeVisible();

  expect(external).toEqual([]);
  await ctx.close();
});

test("auto Trigger reaches the same first screen as the button, then goes straight to CPR", async ({ browser, request }) => {
  const ctx = await browser.newContext();
  const external = await offlineNetwork(ctx);
  const [a, b] = await Promise.all([ctx.newPage(), ctx.newPage()]);
  await a.goto("/emergency.html?crew=A");
  await b.goto("/emergency.html?crew=B");
  await request.post("/api/stream/alert", { data: { schema_version: "1.0.0", id: "al-e2e", kind: "emergency", crew: "A", indicator: "cardiac_rhythm",
    deviation: { sigma: 4 }, status: "red", urgency: "ACT_NOW", t: 0,
    likely_causes: [{ indicator: "heart_rate", direction: "down", note: "heart rate below your normal (suggestion, not diagnosis)" }] } });
  await request.post("/api/stream/trigger", { data: { schema_version: "1.0.0", kind: "auto", crew: "A", t: 0, reason: "arrest rhythm (simulated)" } });
  await expect(a.getByTestId("urgency")).toHaveText("ACT NOW");
  await expect(a.getByRole("button", { name: "I need help" })).toBeVisible();
  await labelsShown(a);

  await advance(request, 15);
  await b.getByRole("button", { name: /Accept/ }).click();
  await press(b, "No response");
  await expect(b.getByText(/This access is logged/)).toBeVisible(); // no questions after the arrest rule
  await expect(b.getByTestId("route-banner")).toContainText("Using: CPR in microgravity");
  expect(external).toEqual([]);
  await ctx.close();
});

test("backend down: same questions, bleeding steps, record access and protocol choice synced once when back", async ({ browser, request }) => {
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  await b.goto("/emergency.html?crew=B");
  await expect(b.getByRole("button", { name: "Emergency" })).toBeVisible();
  await b.waitForFunction(() => !!localStorage.getItem("sf-offline-bundle"));

  await ctx.route("**/api/**", (r) => r.abort()); // backend unreachable
  await expect(b.getByText(/Service unavailable/)).toBeVisible();
  await press(b, "Help a crewmate");
  await press(b, "Crew A");
  await labelsShown(b);
  await report(b, "Yes, responds", "Normal", "Severe bleeding");
  await expect(b.getByTestId("route-banner")).toContainText("Using: Severe bleeding");
  await expect(b.getByText(/logged on this tablet/)).toBeVisible();
  await labelsShown(b);
  await press(b, "Next");
  await expect(b.getByTestId("earth-label")).toBeVisible();
  await expect(b.getByTestId("step-source")).toContainText("European Resuscitation Council");
  await labelsShown(b);
  while (await b.getByTestId("step-text").count()) await press(b, "Next");
  await press(b, "End offline session");

  await ctx.unroute("**/api/**"); // backend back
  await expect.poll(async () => b.evaluate(() => JSON.parse(localStorage.getItem("sf-offline-queue") ?? "[]").length)).toBe(0);
  const log = await (await request.get("/api/access-log?crew=A&viewer=A")).json();
  expect(log).toHaveLength(1);
  expect(log[0].reason).toContain("offline");
  await expect(b.getByRole("button", { name: "Emergency" })).toBeVisible(); // syncing started no emergency
  await ctx.close();
});

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

test("the service is killed mid-step and started again: the rescuer is on the same step", async ({ browser, request }) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const db = path.join(mkdtempSync(path.join(tmpdir(), "sf-e2e-")), "emergency.sqlite");
  let service: ChildProcess;
  const start = async () => {
    service = spawn(PY, ["-m", "uvicorn", "app.main:app", "--app-dir", "../backend", "--host", "127.0.0.1", "--port", String(port)],
      { env: { ...process.env, ...SERVICE_ENV, SF_DB: db }, stdio: "ignore" });
    await expect.poll(() => request.get(`${base}/api/health`).then((r) => r.ok(), () => false), { timeout: 20_000 }).toBe(true);
  };
  const kill = () => new Promise((done) => { service.once("exit", done); service.kill("SIGKILL"); });
  await start();
  const ctx = await browser.newContext();
  try {
    const [a, b] = await Promise.all([ctx.newPage(), ctx.newPage()]);
    await a.goto(`${base}/emergency.html?crew=A`);
    await b.goto(`${base}/emergency.html?crew=B`);
    await press(a, "Emergency");
    await expect(a.getByTestId("urgency")).toBeVisible();
    await advance(request, 15, base);
    await b.getByRole("button", { name: /Accept/ }).click();
    await press(b, "Yes, responds");
    await report(b, "Yes, responds", "Normal", "Severe bleeding");
    for (let i = 0; i < 3; i++) await press(b, "Next");
    await expect(b.getByRole("heading", { name: /^Step 2 of / })).toBeVisible();
    const step = await b.getByTestId("step-text").textContent();

    await kill();
    await expect(b.getByText(/Service unavailable/)).toBeVisible();
    await start();

    await expect(b.getByText("Service restarted. Continue from this screen.")).toBeVisible();
    await expect(b.getByTestId("step-text")).toHaveText(step!);
    await expect(a.getByText("Help is here")).toBeVisible();
    await labelsShown(b);
    await press(b, "Next");
    await expect(b.getByRole("heading", { name: /^Step 3 of / })).toBeVisible();
  } finally {
    await ctx.close();
    await kill();
  }
});
