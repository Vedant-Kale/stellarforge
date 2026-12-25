import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// The one health-app suite that starts the habitat service (backend/service.py), on a free port and a new database.
const PY = process.env.PYTHON ?? path.resolve(process.cwd(), "../backend/.venv/bin/python");
let service: ChildProcess;
let port: number;

test.beforeAll(async () => {
  const db = path.join(mkdtempSync(path.join(tmpdir(), "sf-live-")), "habitat.sqlite");
  service = spawn(PY, ["-u", "../backend/service.py", "--db", db, "--crew", "../replay/crew-records.json", "--port", "0"]);
  port = await new Promise<number>((resolve, reject) => {
    let out = "";
    const read = (d: Buffer) => {
      out += d;
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) resolve(Number(m[1]));
    };
    service.stdout!.on("data", read);
    service.stderr!.on("data", (d) => (out += d));
    service.once("exit", (code) => reject(new Error(`service.py exited with ${code}: ${out}`)));
  });
});
test.afterAll(() => {
  service?.kill();
});

test("a stand test is still there after a reload, once", async ({ page }) => {
  await page.goto(`/?live=${port}`);
  const list = page.getByRole("region", { name: "Saved checks" });
  await expect(list).toContainText("None yet.");
  await expect(page.getByRole("region", { name: "Daily briefing" })).toContainText("Nothing measured yet");
  await page.getByRole("button", { name: "Log stand test" }).click();
  await page.getByLabel("Lying heart rate (bpm)").fill("60");
  await page.getByLabel("Standing heart rate (bpm)").fill("82");
  await page.getByLabel("Standing systolic blood pressure (mmHg)").fill("118");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved. How today compares")).toBeVisible();
  await page.reload();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("standing heart rate 82 bpm");
});
