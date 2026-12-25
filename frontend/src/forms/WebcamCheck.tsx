import { useEffect, useRef, useState } from "react";
import type { Reading } from "../contracts";
import { CAMERA_SECONDS } from "../live";
import { FormDialog } from "./FormDialog";

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Heart rate from the camera: starts only on the button, and saves only if the person chooses to. */
export function WebcamCheck({ measure, onSave, onClose }: {
  measure: () => Promise<Reading>;
  onSave: (readings: Reading[]) => void | Promise<void>;
  onClose: () => void;
}) {
  const [seconds, setSeconds] = useState<number | null>(null); // null: not measuring
  const [result, setResult] = useState<Reading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const action = useRef<HTMLButtonElement>(null);
  const measuring = seconds !== null;

  useEffect(() => {
    if (!measuring) return;
    const timer = setInterval(() => setSeconds((s) => (s === null ? s : Math.min(s + 1, CAMERA_SECONDS))), 1000);
    return () => clearInterval(timer);
  }, [measuring]);
  // The button that was pressed goes away; keep focus inside the dialog.
  useEffect(() => {
    if (!measuring && (result || error)) action.current?.focus();
  }, [measuring, result, error]);

  function start() {
    setResult(null);
    setError(null);
    setSeconds(0);
    measure().then(setResult, (e) => setError(`No result: ${reason(e)}.`)).finally(() => setSeconds(null));
  }
  function save(reading: Reading) {
    setError(null);
    setSaving(true);
    Promise.resolve(onSave([reading])).then(onClose, (e) => {
      setError(`Not saved: ${reason(e)}. Press Save to try again.`);
      setSaving(false);
    });
  }

  return (
    <FormDialog title="Measure heart rate" onClose={onClose}>
      <p>
        This uses the camera of the computer that runs the habitat service. It records for {CAMERA_SECONDS} seconds and then
        turns off, also if you close this window. No video is kept.
      </p>
      {error && <p role="alert">{error}</p>}
      {measuring ? (
        <>
          <p role="status">Measuring. Sit still and face the camera in good light.</p>
          <progress className="tasks__progress" aria-label="Measuring" value={seconds} max={CAMERA_SECONDS} />
        </>
      ) : result ? (
        <>
          <p role="status">
            <strong>{Math.round(Number(result.value))} bpm</strong>, confidence {Math.round(result.confidence * 100)} %. Estimate,
            not validated. Not saved yet.
          </p>
          <button ref={action} className="form-submit" onClick={() => save(result)} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
          <button className="form-submit" onClick={start} disabled={saving}>Measure again</button>
        </>
      ) : (
        <button ref={action} className="form-submit" onClick={start}>{error ? "Try again" : "Start camera"}</button>
      )}
    </FormDialog>
  );
}
