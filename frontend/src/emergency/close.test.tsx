import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Screen } from "./screens";
import type { View } from "./api";

const base = { emergency: "em-7", patient: "cmdr", patient_name: "Crew cmdr", disclaimer: "", t: 1 };
const report = (role: "R1" | "R2"): View => ({ ...base, screen: "report", role, can_back: true, report: null });

function show(view: View, crew = "eng") {
  const posts: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    posts.push(`${url} ${init?.body ?? ""}`);
    return new Response("{}");
  }));
  render(<Screen crew={crew} view={view} offline={false} error={null} act={async (fn) => void (await fn())} />);
  return posts;
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
afterEach(() => vi.unstubAllGlobals());

describe("closing an emergency", () => {
  it("asks Rescuer 1 for a reason and a confirmation before anything is sent", async () => {
    const posts = show(report("R1"));
    await click("Close emergency");
    expect(screen.getByRole("button", { name: "Yes, close" })).toBeDisabled();
    await click("Handed over");
    expect(posts).toEqual([]);
    await click("Yes, close");
    expect(posts).toEqual(['/api/close {"crew":"eng","emergency":"em-7","reason":"handed_over"}']);
  });

  it("can be backed out of", async () => {
    const posts = show(report("R1"));
    await click("Close emergency");
    await click("Keep open");
    expect(screen.getByRole("button", { name: "Close emergency" })).toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it("makes Rescuer 2 confirm that Rescuer 1 cannot", async () => {
    show(report("R2"));
    await click("Close emergency");
    expect(screen.getByText("Only close this if Rescuer 1 cannot do it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rescuer 1 cannot: close" })).toBeInTheDocument();
  });

  it("lets the patient cancel as a false alarm while waiting", async () => {
    const posts = show({ ...base, screen: "patient_alarm", rescuers: [] }, "cmdr");
    await click("Cancel emergency");
    await click("Yes, cancel");
    expect(posts).toEqual(['/api/close {"crew":"cmdr","emergency":"em-7","reason":"false_alarm"}']);
  });

  it.each<View>([
    { ...base, screen: "patient_waiting", rescuers: ["eng"] },
    { ...base, screen: "alarm", ring: true },
    { ...base, screen: "join_r2", ring: false, rescuer1: "eng" },
  ])("offers no close on $screen", (view) => {
    show(view);
    expect(screen.queryByRole("button", { name: /(Close|Cancel) emergency/ })).toBeNull();
  });

  it("shows a ground reply that arrives after the close on the home screen", () => {
    show({ screen: "idle", t: 9, ground_reply: { emergency: "em-7", patient_name: "Crew cmdr", text: "Late advice.", t: 8 } });
    expect(screen.getByTestId("ground-reply")).toHaveTextContent("Late advice.");
  });
});
