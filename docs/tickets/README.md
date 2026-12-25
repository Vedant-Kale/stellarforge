# Spec 5 tickets: Integration and submission

One file per ticket, numbered in dependency order. Each lists the tickets that block it and its acceptance criteria.

> **Checked 2026-12-25.** The event is over. The README says the project was submitted, but nobody ticked the remaining boxes in tickets 01, 13 and 14, and the repo cannot show whether they were done. Ticket 12 (hosted replay) was done after the event for the health app only. The code licence and the public repo asked for in ticket 14 are in place; the clinical sign-off and the written SI-use statement are not in the repo.

| Ticket | Blocked by | Status (criteria ticked) |
|---|---|---|
| [01: SI-use log and organiser requests](01-si-log-and-organiser-requests.md) | None (can start immediately) | In progress (2/5) |
| [02: Content linter and first cited CPR step](02-content-linter-and-first-cpr-step.md) | None (can start immediately). Needs the `Protocol` contract from Spec 1, frozen at H2. | Done (5/5) |
| [03: Full CPR protocol and non-drug chest-pain phase](03-full-cpr-protocol-and-chest-pain-phase.md) | 02 | Done (8/8) |
| [04: Mars transit mission profile](04-mars-transit-mission-profile.md) | 02 | In progress (5/6) |
| [05: Safety bounds](05-safety-bounds.md) | 02 | Done (6/6) |
| [06: Measurement cards](06-measurement-cards.md) | 02. Card layout agreed with Spec 2. | Done (6/6) |
| [07: HRP risk map](07-hrp-risk-map.md) | 06 | Done (4/4) |
| [08: Integration #1](08-integration-1.md) | 03. Also needs Spec 1 (contracts, replays) and Spec 4 (working emergency flow). | Done (6/6) |
| [09: Backup screen recording](09-backup-screen-recording.md) | 08 | In progress (2/3) |
| [10: Credits page content](10-credits-page-content.md) | 02. Also needs Spec 1's data manifest. | Done (4/4) |
| [11: Write-up draft with limitations](11-write-up-draft.md) | 07, 10. Also needs Spec 3's accuracy numbers. | Done (5/5) |
| [12: (P1) Hosted replay on GitHub Pages](12-hosted-replay-github-pages.md) | 08. Done with the data lead. | Health app done 2026-12-25, after the event; no emergency flow there |
| [13: Feature freeze, rehearse and record the video](13-freeze-rehearse-record-video.md) | 09, 11 | In progress (1/4) |
| [14: SI statement, contact info and submit](14-si-statement-and-submit.md) | 01, 13 | Not started (0/7) |
