import type { SavedCheck } from "../live";
import { formatMissionTime } from "../replay/time";

const TITLE: Record<SavedCheck["kind"], string> = { "stand-test": "Stand test", "post-eva": "Post-EVA check" };

function shown(check: SavedCheck): string {
  const answers = check.readings.map((r) => {
    const name = r.indicator.replaceAll("_", " ");
    return r.unit === "yes/no" ? (r.value ? name : null) : `${name} ${r.value} ${r.unit}`;
  });
  return answers.filter(Boolean).join(", ");
}

/** The person's own checks kept by the habitat service, newest first. `null` while loading. */
export function SavedChecks({ checks, error }: { checks: SavedCheck[] | null; error: string | null }) {
  return (
    <section className="tasks" aria-label="Saved checks">
      <h2>Saved checks</h2>
      {error ? (
        <p className="empty" role="alert">Not available: {error}.</p>
      ) : !checks ? (
        <p className="empty">Loading…</p>
      ) : checks.length === 0 ? (
        <p className="empty">None yet.</p>
      ) : (
        <ul className="tasks__notes">
          {[...checks].reverse().map((c) => (
            <li key={c.id}>
              <strong>{TITLE[c.kind]}, {formatMissionTime(c.t)}:</strong> {shown(c)}
              {c.note && <> Note: {c.note}</>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
