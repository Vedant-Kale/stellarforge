import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { liveFrom, streak, type Live, type NewCheck, type SavedCheck } from "../live";
import { fakeBodyScene } from "../test/fakeBodyScene";
import { marsMission } from "../test/replay";

const saved: SavedCheck = {
  id: "old", kind: "post-eva", t: 90_000, note: "Left glove tight.",
  readings: [
    { crew: "A", indicator: "post_eva_heart_rate", value: 88, unit: "bpm", t: 90_000, source: "manual", confidence: 1, state: "released" },
    { crew: "A", indicator: "joint_pain", value: 1, unit: "yes/no", t: 90_000, source: "manual", confidence: 1, state: "released" },
    { crew: "A", indicator: "tingling", value: 0, unit: "yes/no", t: 90_000, source: "manual", confidence: 1, state: "released" },
  ] as SavedCheck["readings"],
};
const keeps = () => vi.fn(async (c: NewCheck): Promise<SavedCheck> => ({ ...c, t: 95_000 }));
const service = (over: Partial<Live> = {}): Live => ({
  checks: async () => [saved], briefing: async () => ({ t: 90_000, lines: ["Within your normal: resting heart rate."] }),
  measureHeartRate: async () => { throw new Error("no webcam found"); }, save: keeps(), ...over,
});
function show(live: Live | null, onEmergency = vi.fn()) {
  render(<App {...marsMission()} bodyScene={fakeBodyScene().factory} live={live} onEmergency={onEmergency} />);
  return onEmergency;
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const list = () => screen.getByRole("region", { name: "Saved checks" });

async function standTest() {
  await click("Log stand test");
  for (const [label, value] of [["Lying heart rate (bpm)", "60"], ["Standing heart rate (bpm)", "80"], ["Standing systolic blood pressure (mmHg)", "120"]]) {
    await userEvent.type(screen.getByLabelText(label), value);
  }
  await click("Save");
}
async function postEva(warning: "Yes" | "No") {
  await click("Log post-EVA check");
  const dialog = screen.getByRole("dialog");
  await userEvent.type(within(dialog).getByLabelText("Heart rate (bpm)"), "90");
  await userEvent.click(within(dialog).getByRole("radio", { name: "2" }));
  for (const group of within(dialog).getAllByRole("radiogroup").slice(1)) {
    const answer = group.getAttribute("aria-labelledby")!.endsWith("numbness") ? warning : "No";
    await userEvent.click(within(group).getByRole("radio", { name: answer }));
  }
  await click("Save");
}

describe("saved checks", () => {
  it("lists what the service kept, with its note and only the symptoms that were there", async () => {
    show(service());
    expect(await within(list()).findByText(/post eva heart rate 88 bpm, joint pain/)).toHaveTextContent("Note: Left glove tight.");
    expect(list()).not.toHaveTextContent("tingling");
  });

  it("saves a stand test and shows it once", async () => {
    const save = keeps();
    show(service({ save }));
    await standTest();
    expect(await screen.findByText("Saved. How today compares")).toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toMatchObject({ kind: "stand-test" });
    expect(within(list()).getAllByText(/Stand test/)).toHaveLength(1);
  });

  it("keeps the answers when a save fails, and a retry reuses the same check id", async () => {
    const save = keeps().mockRejectedValueOnce(new Error("the habitat service does not answer"));
    show(service({ save }));
    await standTest();
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: the habitat service does not answer.");
    expect(screen.getByLabelText("Standing heart rate (bpm)")).toHaveValue("80");
    await click("Save");
    expect(await screen.findByText("Saved. How today compares")).toBeInTheDocument();
    expect(save.mock.calls[0][0].id).toBe(save.mock.calls[1][0].id);
  });

  it("keeps the post-EVA form open when its save fails", async () => {
    show(service({ save: vi.fn(async () => { throw new Error("no answer"); }) }));
    await postEva("No");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: no answer.");
    expect(screen.getByLabelText("Heart rate (bpm)")).toHaveValue("90");
  });

  it("shows a saved post-EVA note once", async () => {
    show(service({ checks: async () => [], save: async (c) => ({ ...c, t: 95_000, note: "Sore wrist." }) }));
    await postEva("No");
    expect(await screen.findAllByText(/Sore wrist\./)).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "Notes" })).toBeNull();
  });

  it("opens the emergency flow for a warning sign without waiting for the save", async () => {
    const onEmergency = show(service({ save: vi.fn(() => new Promise<SavedCheck>(() => {})) }));
    await postEva("Yes");
    expect(onEmergency).toHaveBeenCalledWith("emergency");
  });

  it("says when the service does not answer", async () => {
    show(service({ checks: vi.fn(async () => { throw new Error("the habitat service does not answer"); }) }));
    expect(await within(list()).findByRole("alert")).toHaveTextContent("Not available: the habitat service does not answer.");
  });

  it("without a connection, shows no list and says the answers are not saved", async () => {
    show(null);
    expect(screen.queryByRole("region", { name: "Saved checks" })).toBeNull();
    await click("Log stand test");
    expect(screen.getByText(/Not connected: these answers are not saved/)).toBeInTheDocument();
  });
});

describe("daily briefing", () => {
  const panel = () => screen.findByRole("region", { name: "Daily briefing" });

  it("shows the service's words and the time they are from", async () => {
    show(service({ briefing: async () => ({ t: 90_000, lines: ["resting heart rate +6 bpm over 9 days"] }) }));
    expect(await panel()).toHaveTextContent("Resting heart rate +6 bpm over 9 days");
    expect(await panel()).toHaveTextContent("Compared with your own normal by the habitat service");
  });

  it("says when everything is normal", async () => {
    show(service());
    expect(await panel()).toHaveTextContent("Within your normal: resting heart rate.");
  });

  it("does not call an unmeasured person normal", async () => {
    show(service({ briefing: async () => ({ t: 0, lines: [] }) }));
    expect(await panel()).toHaveTextContent("Nothing measured yet");
  });

  it("shows nothing without a connection, and no alarm when the service is down", async () => {
    show(service({ briefing: async () => { throw new Error("down"); } }));
    await within(list()).findByText(/post eva heart rate/);
    expect(screen.queryByRole("region", { name: "Daily briefing" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("check-in streak", () => {
  const at = (...days: number[]) => days.map((d, i) => ({ ...saved, id: String(i), t: d * 86_400 + 3600 + i }));
  const now = 10 * 86_400 + 7200;

  it.each([
    ["no checks", [], 0],
    ["one day", [10], 1],
    ["consecutive days", [7, 8, 9, 10], 4],
    ["today still open", [8, 9], 2],
    ["a missed day", [6, 7, 9, 10], 2],
    ["nothing since the day before yesterday", [7, 8], 0],
    ["several checks in one day", [9, 10, 10, 10], 2],
  ])("%s", (_, days, expected) => expect(streak(at(...days), now)).toBe(expected));

  it("does not depend on the health values", () => {
    const bad = at(9, 10).map((c) => ({ ...c, readings: c.readings.map((r) => ({ ...r, value: 999 })) }));
    expect(streak(bad, now)).toBe(2);
  });

  it("shows on the connected home screen and grows when a check is saved", async () => {
    show(service({ checks: async () => at(9), briefing: async () => ({ t: now, lines: [] }), save: async (c) => ({ ...c, t: now + 60 }) }));
    expect(await within(list()).findByText("Checked in 1 day.")).toBeInTheDocument();
    await standTest();
    expect(await within(list()).findByText("Checked in 2 days in a row.")).toBeInTheDocument();
  });

  it("says nothing about a missed day", async () => {
    show(service({ checks: async () => at(5), briefing: async () => ({ t: now, lines: [] }) }));
    await within(list()).findByText(/post eva heart rate/);
    expect(list()).not.toHaveTextContent(/checked in|missed|streak/i);
  });
});

describe("webcam heart rate", () => {
  const estimate = { ...saved.readings[0], indicator: "heart_rate", value: 71.6, source: "camera", confidence: 0.62 } as SavedCheck["readings"][number];

  it("starts the camera only on the button, and saves only when asked", async () => {
    const save = keeps();
    let finish!: (r: typeof estimate) => void;
    const measure = vi.fn(() => new Promise<typeof estimate>((resolve) => { finish = resolve; }));
    show(service({ checks: async () => [], measureHeartRate: measure, save }));
    await click("Measure heart rate");
    expect(screen.getByRole("dialog")).toHaveTextContent("camera of the computer that runs the habitat service");
    expect(measure).not.toHaveBeenCalled();
    await click("Start camera");
    expect(screen.getByRole("progressbar", { name: "Measuring" })).toBeInTheDocument();
    finish(estimate);
    expect(await screen.findByText(/72 bpm/)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("confidence 62 %. Estimate, not validated. Not saved yet.");
    expect(save).not.toHaveBeenCalled();
    await click("Save");
    expect(await within(list()).findByText(/heart rate 71.6 bpm \(estimate, not validated\)/)).toBeInTheDocument();
    expect(save.mock.calls[0][0]).toMatchObject({ kind: "webcam" });
    expect(within(list()).getByText("Checked in 1 day.")).toBeInTheDocument();
  });

  it("closing without saving keeps nothing", async () => {
    const save = keeps();
    show(service({ measureHeartRate: async () => estimate, save }));
    await click("Measure heart rate");
    await click("Start camera");
    await screen.findByText(/72 bpm/);
    await click("Close");
    expect(save).not.toHaveBeenCalled();
  });

  it("gives the reason when there is no result, and can try again", async () => {
    show(service());
    await click("Measure heart rate");
    await click("Start camera");
    expect(await screen.findByRole("alert")).toHaveTextContent("No result: no webcam found.");
    expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
  });

  it("is not offered without a connection", () => {
    show(null);
    expect(screen.queryByRole("button", { name: "Measure heart rate" })).toBeNull();
  });
});

describe("the connection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([null, "", "0x1", "https://evil.example", "8765@evil.example", "evil"])("is off for ?live=%s", (param) => {
    expect(liveFrom(param, "A")).toBeNull();
  });

  it("only ever talks to this computer", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(url); return new Response("[]"); }));
    await liveFrom("1", "A")!.checks();
    await liveFrom("9000", "A")!.checks();
    expect(urls).toEqual(["http://127.0.0.1:8765/checks/A?requester=A", "http://127.0.0.1:9000/checks/A?requester=A"]);
  });
});
