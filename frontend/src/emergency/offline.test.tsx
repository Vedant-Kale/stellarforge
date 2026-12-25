import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Tablet from "./Tablet";
import { flush, queue, saveBundle, type Bundle } from "./offline";

const bundle: Bundle = {
  protocol: {
    id: "stub-protocol", title: "STUB", stub: true,
    steps: [
      { id: "stub-1", text: "STUB step 1.", source: { guideline: "STUB-G", section: "S1" }, equipment: [], rescuers: 1 },
      { id: "stub-2", text: "STUB step 2.", source: { guideline: "STUB-G", section: "S2" }, equipment: [], rescuers: 1 },
    ],
  },
  profile: { id: "stub-mars", crew: ["cmdr", "eng"], delay_label: null },
  records: { cmdr: { id: "cmdr", sex: "unspecified", missionProfile: "stub-mars", anchor: { STUB_indicator: { mean: 0, sd: 1 } } } },
  names: { cmdr: "STUB Commander", eng: "STUB Engineer" },
  questions: [],
  disclaimer: "Decision support, not diagnosis.",
};

beforeEach(() => {
  localStorage.clear();
  saveBundle(bundle);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("backend down"); }));
});
afterEach(() => vi.unstubAllGlobals());

describe("ticket 14: backend down", () => {
  it("Help a crewmate offline: record logged locally, cited steps one per screen, disclaimer", async () => {
    render(<Tablet crew="eng" />);
    expect(await screen.findByText(/Service unavailable/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Help a crewmate" }));
    await userEvent.click(screen.getByRole("button", { name: "STUB Commander" }));
    expect(screen.getByText(/logged on this tablet/)).toBeInTheDocument();
    expect(screen.getByText("STUB_indicator: 0 ± 1")).toBeInTheDocument();
    expect(screen.getByTestId("disclaimer")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByTestId("step-text")).toHaveLength(1);
    expect(screen.getByTestId("step-source")).toHaveTextContent("STUB-G, section S1");
    await userEvent.click(screen.getByRole("button", { name: "Why this step?" }));
    expect(screen.getByTestId("why")).toHaveTextContent("Not covered, ask ground.");
    const types = queue().map((q) => q.type);
    expect(types).toEqual(["trigger", "record_access", "step_shown"]);
    expect(queue()[1].data).toEqual({ actor: "eng", subject: "cmdr" });
  });

  it("own Emergency offline goes straight to steps without opening any record", async () => {
    render(<Tablet crew="cmdr" />);
    await userEvent.click(await screen.findByRole("button", { name: "Emergency" }));
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB step 1.");
    expect(queue().some((q) => q.type === "record_access")).toBe(false);
  });

  it("flush sends the queue once and clears it only after success", async () => {
    render(<Tablet crew="cmdr" />);
    await userEvent.click(await screen.findByRole("button", { name: "Emergency" }));
    const n = queue().length;
    await expect(flush("cmdr")).rejects.toThrow();
    expect(queue()).toHaveLength(n);
    const sync = vi.fn(async () => new Response(JSON.stringify({ accepted: n, duplicates: 0 })));
    vi.stubGlobal("fetch", sync);
    expect(await flush("cmdr")).toBe(n);
    expect(queue()).toHaveLength(0);
    expect(await flush("cmdr")).toBe(0);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("no cached protocol shows a clear message", async () => {
    localStorage.clear();
    render(<Tablet crew="cmdr" />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("No cached protocol"));
  });
});

describe("offline routing: the same questions and table as online", () => {
  const step = (id: string) => ({ id, text: `STUB ${id}.`, source: { guideline: "STUB-G", section: "S" }, equipment: [], rescuers: 1 });
  const protocol = (id: string) => ({ id, title: `STUB ${id}`, stub: true, steps: [step(`${id}-1`), step(`${id}-2`)] });
  const routed: Bundle = {
    ...bundle, protocol: protocol("cpr"), protocols: { cpr: protocol("cpr"), bleeding: protocol("bleeding") },
    intake_fields: { responsive: ["yes", "no"], breathing: ["normal", "abnormal", "none"], main_problem: ["bleeding", "seizure", "other"] },
    routes: {
      rows: [
        { id: "arrest", when: { responsive: "no", breathing: ["none", "abnormal"] }, protocol: "cpr", reason: "Not breathing." },
        { id: "bleeding", when: { main_problem: "bleeding" }, protocol: "bleeding", reason: "Bleeding." },
        { id: "seizure", when: { main_problem: "seizure" }, protocol: "seizure", reason: "Seizure." },
      ],
      fallback: { id: "no-match", reason: "Nothing matches. Ground should advise." },
    },
  };
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  const report = async (...answers: string[]) => {
    saveBundle(routed);
    render(<Tablet crew="eng" />);
    await userEvent.click(await screen.findByRole("button", { name: "Help a crewmate" }));
    await click("STUB Commander");
    for (const a of answers) await click(a);
    await click("Confirm");
  };
  const chosen = () => queue().filter((q) => q.type === "protocol_chosen").map((q) => [q.data.protocol, q.data.rule]);

  it("routes to a protocol other than CPR and logs the choice before the steps", async () => {
    await report("Yes, responds", "Normal", "Severe bleeding");
    expect(screen.getByTestId("route-banner")).toHaveTextContent("Using: STUB bleeding");
    await click("Next");
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB bleeding-1.");
    expect(chosen()).toEqual([["bleeding", "bleeding"]]);
    expect(queue().map((q) => q.type)).toEqual(["trigger", "record_access", "protocol_chosen", "step_shown"]);
  });

  it("sends an unresponsive person who is not breathing to CPR whatever else is reported", async () => {
    await report("No response", "Not breathing", "Severe bleeding");
    await click("Next");
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB cpr-1.");
  });

  it.each([["Seizure", "seizure"], ["Something else", "no-match"]])("%s is not covered: contact ground, no steps", async (problem, rule) => {
    await report("Yes, responds", "Normal", problem);
    await click("Next");
    expect(screen.getByRole("heading", { name: "Not covered: contact ground" })).toBeInTheDocument();
    expect(screen.queryByTestId("step-text")).toBeNull();
    expect(screen.getByTestId("disclaimer")).toBeInTheDocument();
    expect(chosen()).toEqual([[null, rule]]);
  });

  it("lets the rescuer pick another protocol by hand, from its first step", async () => {
    await report("Yes, responds", "Normal", "Severe bleeding");
    await click("Next");
    await click("Next");
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB bleeding-2.");
    await userEvent.selectOptions(screen.getByLabelText("Switch protocol"), "cpr");
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB cpr-1.");
    expect(chosen()).toEqual([["bleeding", "bleeding"], ["cpr", "override"]]);
  });

  it("keeps the protocol the service had picked when it goes away mid-rescue", async () => {
    const view = { screen: "patient_alarm", emergency: "em-1", patient: "cmdr", patient_name: "STUB Commander", disclaimer: "", t: 5, rescuers: [] };
    const rescuer = { ...view, screen: "contributors", role: "R1", can_back: true, causes: [], message: null,
      route: { protocol_id: "bleeding", rule_id: "bleeding", reason: "Bleeding." }, protocols: [] };
    saveBundle(routed);
    let up = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!up) throw new TypeError("backend down");
      return new Response(JSON.stringify(url.startsWith("/api/view") ? rescuer : routed));
    }));
    render(<Tablet crew="eng" />);
    await screen.findByRole("heading", { name: "Likely contributors" });
    up = false;
    await userEvent.click(await screen.findByRole("button", { name: "Continue with offline steps" }));
    await click("Next");
    expect(screen.getByTestId("step-text")).toHaveTextContent("STUB bleeding-1.");
  });
});
