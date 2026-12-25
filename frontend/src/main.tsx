import { Component, StrictMode, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { CrewRecord, ReplayFile } from "./contracts";
import { App } from "./App";
import { loadMission, missionFrom, withCabin, type MissionResult } from "./replay/load";
import marsDay3 from "./fixtures/mars-day3.replay.json";
import crewRecords from "./fixtures/crew-records.json";
import cabinDay3 from "./fixtures/iss-cabin-day3.json";
import type { EmergencyRequest } from "./home/ActionButtons";
import { HostedNote } from "./home/HostedNote";
import { liveFrom } from "./live";
import "./theme.css";

/** The public copy on GitHub Pages (`npm run build:hosted`): replay files only, no services behind it. */
const HOSTED = import.meta.env.MODE === "hosted";

/** Hand over to Spec 4's emergency flow: this person's tablet, and for Emergency open the flow straight away. */
function openEmergencyFlow(crewId: string, request: EmergencyRequest) {
  const query = new URLSearchParams({ crew: crewId });
  query.set("start", request === "emergency" ? "emergency" : "help");
  window.location.assign(`/emergency.html?${query}`);
}

/** Last line of defence: say what broke instead of showing a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return <p className="load-message">Something went wrong showing this replay: {this.state.error.message}</p>;
    }
    return this.props.children;
  }
}

/**
 * The app needs no service: it renders a replay file and its Crew record. `?live=1` adds an optional
 * connection to the habitat service on this computer, which keeps the form answers.
 * By default the bundled Mars fixture; `?replay=<path>` loads another replay file served by
 * the app itself, with its Crew record from the crew-records.json beside it.
 */
interface Mission {
  replay: ReplayFile;
  crew: CrewRecord;
}
const BUNDLED: MissionResult = missionFrom(marsDay3, crewRecords, "bundled crew-records.json");
const bundledMission = BUNDLED.ok
  ? { replay: withCabin(BUNDLED.replay, cabinDay3 as ReplayFile), crew: BUNDLED.crew }
  : null;

function Root() {
  const params = new URLSearchParams(location.search);
  const url = params.get("replay");
  const cabin = params.get("cabin") ?? undefined;
  const [mission, setMission] = useState<Mission | null>(url ? null : bundledMission);
  const [error, setError] = useState<string | null>(!url && !BUNDLED.ok ? BUNDLED.error : null);

  useEffect(() => {
    if (!url) return;
    void loadMission(url, location.origin, fetch, cabin).then((result) => {
      if (result.ok) setMission({ replay: result.replay, crew: result.crew });
      else setError(result.error);
    });
  }, [url, cabin]);

  const live = useMemo(() => (mission && !HOSTED ? liveFrom(params.get("live"), mission.crew.id) : null), [mission]);

  const [asked, setAsked] = useState(false);
  const closeNote = useCallback(() => setAsked(false), []);

  if (error) return <p className="load-message">Could not load replay file: {error}</p>;
  if (!mission) return <p className="load-message">Loading replay…</p>;
  return (
    <>
      <App
        replay={mission.replay}
        crew={mission.crew}
        live={live}
        watchEmergency={!HOSTED}
        onEmergency={(request) => (HOSTED ? setAsked(true) : openEmergencyFlow(mission.crew.id, request))}
      />
      {asked && <HostedNote onClose={closeNote} />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </StrictMode>,
);
