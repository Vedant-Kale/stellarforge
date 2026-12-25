import { useState } from "react";
import type { CloseReason } from "./api";

const REASONS: [CloseReason, string][] = [
  ["recovered", "Recovered"],
  ["handed_over", "Handed over"],
  ["false_alarm", "False alarm"],
];

/** Ends the emergency in two deliberate steps. The service decides who may; this only asks clearly. */
export function CloseControl({ by, onClose }: { by: "R1" | "R2" | "patient"; onClose: (reason: CloseReason) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CloseReason | null>(by === "patient" ? "false_alarm" : null);
  const label = by === "patient" ? "Cancel emergency" : "Close emergency";
  if (!open) {
    return <button className="big secondary close-emergency" onClick={() => setOpen(true)}>{label}</button>;
  }
  return (
    <fieldset className="question close-emergency">
      <legend>{by === "patient" ? "Cancel as a false alarm?" : "Close this emergency for everyone?"}</legend>
      {by === "R2" && <p className="warning">Only close this if Rescuer 1 cannot do it.</p>}
      {by !== "patient" && (
        <div className="choices">
          {REASONS.map(([id, text]) => (
            <button key={id} className={reason === id ? "big selected" : "big"} aria-pressed={reason === id} onClick={() => setReason(id)}>
              {text}
            </button>
          ))}
        </div>
      )}
      <div className="nav">
        <button className="big" onClick={() => setOpen(false)}>Keep open</button>
        <button className="big primary" disabled={!reason} onClick={() => reason && onClose(reason)}>
          {by === "patient" ? "Yes, cancel" : by === "R2" ? "Rescuer 1 cannot: close" : "Yes, close"}
        </button>
      </div>
    </fieldset>
  );
}
