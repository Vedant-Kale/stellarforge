import type { MissionTime, Reading } from "./contracts";
import type { CrewForm } from "./home/TaskList";

/** One saved self-check, as the habitat service stores it. */
export interface SavedCheck {
  id: string;
  kind: CrewForm;
  t: MissionTime;
  readings: Reading[];
  note?: string;
}
export type NewCheck = Omit<SavedCheck, "t">;

/** The service's comparison of this person with their own normal, in words. No lines: nothing compared yet. */
export interface Briefing {
  t: MissionTime;
  lines: string[];
}

/** The optional live connection for one person. Without it the app runs from replay files alone. */
export interface Live {
  checks(): Promise<SavedCheck[]>;
  briefing(): Promise<Briefing>;
  /** Turns on the camera of the service's computer for CAMERA_SECONDS. Saves nothing. */
  measureHeartRate(): Promise<Reading>;
  save(check: NewCheck): Promise<SavedCheck>;
}

const DEFAULT_PORT = 8765;
const TIMEOUT_MS = 5000;
export const CAMERA_SECONDS = 20;

/**
 * `?live=1` connects to the habitat service on this computer, `?live=<port>` to another port.
 * Only ever this computer: a link must not be able to send someone's answers elsewhere.
 */
export function liveFrom(param: string | null, crew: string): Live | null {
  if (!param || !/^\d{1,5}$/.test(param)) return null;
  const base = `http://127.0.0.1:${param === "1" ? DEFAULT_PORT : param}`;
  async function call<T>(path: string, init?: RequestInit, timeout = TIMEOUT_MS): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(timeout) });
    } catch {
      throw new Error("the habitat service does not answer");
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error ?? `the habitat service answered ${res.status}`);
    return body as T;
  }
  const own = (what: string) => `/${what}/${encodeURIComponent(crew)}?requester=${encodeURIComponent(crew)}`;
  return {
    checks: () => call(own("checks")),
    briefing: () => call(own("briefing")),
    measureHeartRate: () => call("/heart_rate", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ crew }),
    }, (CAMERA_SECONDS + 15) * 1000), // the camera also needs time to start
    // keepalive: a warning sign opens the emergency page at once, and the save must outlive this one.
    save: (check) => call("/check", {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...check, crew }),
    }),
  };
}

const DAY_S = 86_400;
/**
 * Mission days in a row with at least one saved check, ending today, or yesterday while today is still open.
 * Computed from the saved checks each time, never stored; the answers themselves play no part.
 */
export function streak(checks: SavedCheck[], now: MissionTime): number {
  const days = new Set(checks.map((c) => Math.floor(c.t / DAY_S)));
  const today = Math.floor(now / DAY_S);
  const last = days.has(today) ? today : today - 1;
  let n = 0;
  while (days.has(last - n)) n++;
  return n;
}

let seq = 0;
/** Unique per opened form, so pressing Save again after a failure cannot store the check twice. */
export const newCheckId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}-${seq++}`;
