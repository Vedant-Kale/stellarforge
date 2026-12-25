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
  save(check: NewCheck): Promise<SavedCheck>;
}

const DEFAULT_PORT = 8765;
const TIMEOUT_MS = 5000;

/**
 * `?live=1` connects to the habitat service on this computer, `?live=<port>` to another port.
 * Only ever this computer: a link must not be able to send someone's answers elsewhere.
 */
export function liveFrom(param: string | null, crew: string): Live | null {
  if (!param || !/^\d{1,5}$/.test(param)) return null;
  const base = `http://127.0.0.1:${param === "1" ? DEFAULT_PORT : param}`;
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
    // keepalive: a warning sign opens the emergency page at once, and the save must outlive this one.
    save: (check) => call("/check", {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...check, crew }),
    }),
  };
}

let seq = 0;
/** Unique per opened form, so pressing Save again after a failure cannot store the check twice. */
export const newCheckId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}-${seq++}`;
