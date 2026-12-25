import type { Briefing } from "../live";
import { formatMissionTime } from "../replay/time";

/** The habitat service's briefing. It has its own time: the rest of this screen shows the replay. */
export function DailyBriefing({ briefing }: { briefing: Briefing }) {
  return (
    <section className="tasks" aria-label="Daily briefing">
      <h2>Daily briefing</h2>
      {briefing.lines.length === 0 ? (
        <p className="empty">Nothing measured yet to compare with your normal.</p>
      ) : (
        <ul className="tasks__notes">
          {briefing.lines.map((line) => (
            <li key={line}>{line[0].toUpperCase() + line.slice(1)}</li>
          ))}
        </ul>
      )}
      <p className="form-note">Compared with your own normal by the habitat service, {formatMissionTime(briefing.t)}.</p>
    </section>
  );
}
