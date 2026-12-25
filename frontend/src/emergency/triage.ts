import type { Route } from "./api";

/** The rule table the service sends (content/triage/routes.json). */
export type Routes = {
  rows: { id: string; when: Record<string, unknown>; protocol: string; reason: string }[];
  fallback: { id: string; reason: string };
};

/** What a tablet knows without the service: the Trigger was manual and there are no live signals. */
const OFFLINE_FACTS = { trigger_kind: "manual", live_arrest: false, live_cabin_alert: false };

/**
 * The same router as backend/app/triage.py: first matching row wins, and a row whose protocol is not
 * available means "not covered". backend/tests/routing_cases.json keeps the two in step.
 */
export function routeOffline(
  routes: Routes, intake: Record<string, string> | null, available: ReadonlySet<string>, facts: Record<string, unknown> = {},
): Route {
  const known: Record<string, unknown> = {
    ...intake, ...OFFLINE_FACTS, airway_threat: intake?.breathing === "none", ...facts,
  };
  for (const row of routes.rows) {
    const hit = Object.entries(row.when).every(([k, want]) =>
      Array.isArray(want) ? want.includes(known[k]) : known[k] === want);
    if (!hit) continue;
    return available.has(row.protocol)
      ? { protocol_id: row.protocol, rule_id: row.id, reason: row.reason }
      : { protocol_id: null, rule_id: row.id, reason: `${row.reason} Protocol '${row.protocol}' is not available yet. Contact ground.` };
  }
  return { protocol_id: null, rule_id: routes.fallback.id, reason: routes.fallback.reason };
}
