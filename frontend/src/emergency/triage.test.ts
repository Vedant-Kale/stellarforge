import { describe, expect, it } from "vitest";
import data from "../../../backend/tests/routing_cases.json";
import table from "../../../content/triage/routes.json";
import { routeOffline, type Routes } from "./triage";

// The service drops the copilot's rows before it sends the table; do the same here.
const rows = table.rows.filter((r) => !("copilot_only" in r));
const routes = { rows, fallback: table.fallback } as unknown as Routes;
type Case = {
  name: string; intake: Record<string, string> | null; facts?: Record<string, unknown>;
  available?: string[]; unavailable?: boolean; protocol_id: string | null; rule_id: string;
};
const cases = data.cases as unknown as Case[];

describe("the offline router agrees with the service", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const got = routeOffline(routes, c.intake, new Set(c.available ?? data.available), c.facts);
    expect([got.protocol_id, got.rule_id]).toEqual([c.protocol_id, c.rule_id]);
    expect(got.reason.includes("is not available yet. Contact ground.")).toBe(c.unavailable ?? false);
  });
});
