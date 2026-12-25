import { FormDialog } from "../forms/FormDialog";

/** Shown on the public copy instead of the emergency flow, which needs the emergency service. */
export function HostedNote({ onClose }: { onClose: () => void }) {
  return (
    <FormDialog title="The emergency flow is not on this website" onClose={onClose}>
      <p>
        This is a demo of the health app with recorded and simulated data. The emergency flow (crew alarm, approved steps and
        ground report) needs the StellarForge service running on your own computer.
      </p>
      <p>To run it, follow the README of the StellarForge project on GitHub.</p>
      <p>
        <strong>In a real emergency, call your local emergency number.</strong>
      </p>
    </FormDialog>
  );
}
