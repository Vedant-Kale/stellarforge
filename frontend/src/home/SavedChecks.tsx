import { streak, type SavedCheck } from "../live";
import { formatMissionTime } from "../replay/time";

const TITLE: Record<SavedCheck["kind"], string> = { "stand-test": "Stand test", "post-eva": "Post-EVA check", webcam: "Webcam check" };

function shown(check: SavedCheck): string {
  const answers = check.readings.map((r) => {
    const name = r.indicator.replaceAll("_", " ");
    return r.unit === "yes/no" ? (r.value ? name : null) : `${name} ${r.value} ${r.unit}${r.source === "camera" ? " (estimate, not validated)" : ""}`;
  });
  return answers.filter(Boolean).join(", ");
}

/** The person's own checks kept by the habitat service, newest first. `null` while loading. `now` is the service's Mission time. */
export function SavedChecks({ checks, error, now }: { checks: SavedCheck[] | null; error: string | null; now?: number }) {
  // A check saved since `now` was read is later than it.
  const days = checks && now !== undefined ? streak(checks, Math.max(now, ...checks.map((c) => c.t))) : 0;
  return (
    <section className="tasks" aria-label="Saved checks">
      <h2>Saved checks</h2>
      {days > 0 && <p className="form-note">Checked in {days === 1 ? "1 day" : `${days} days in a row`}.</p>}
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
