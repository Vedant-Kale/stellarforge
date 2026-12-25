import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

export const ONE_WAY = 1710; // Mars transit profile: 28.5 min one way, team value

/** Block and record every request that leaves the machine (test j: network off). */
export async function offlineNetwork(ctx: BrowserContext) {
  const external: string[] = [];
  await ctx.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  return external;
}

/** What every emergency screen must show, and what the shipped app must never show. */
export async function labelsShown(p: Page) {
  await expect(p.getByTestId("disclaimer")).toHaveText("Decision support, not diagnosis.");
  await expect(p.getByTestId("not-reviewed")).toHaveText("Not clinically reviewed.");
  await expect(p.locator("body")).not.toContainText(/stub/i);
}

export const press = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
export const advance = (request: APIRequestContext, seconds: number, base = "") =>
  request.post(`${base}/api/sim/clock/advance`, { data: { seconds } });

/** Rescuer 1's three questions. */
export async function report(p: Page, responds: string, breathing: string, problem: string) {
  await expect(p.getByRole("heading", { name: "What is happening?" })).toBeVisible();
  await press(p, responds);
  await press(p, breathing);
  await press(p, problem);
  await press(p, "Confirm");
}
