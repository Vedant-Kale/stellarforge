# Plan coverage

The implementation plan (`IMPLEMENTATION-PLAN.md`) against what is in `main`. First checked on 2026-11-15; **re-checked on 2026-12-25** by reading the code, running every test suite and driving both services. Rows changed by the second check say so.

The plan is no longer in the working tree. It is in the git history: `git log --all --oneline -- IMPLEMENTATION-PLAN.md`, then `git show <commit>:IMPLEMENTATION-PLAN.md`.

Legend: **Done** is in the repo and tested. **Partial** exists but not as the plan describes. **Missing** is not in the repo.

## P0 (must exist for the video)

| Plan item | Status | Where / note |
|---|---|---|
| Seven frozen contracts | Done | `contracts/*.schema.json`, validated by `contracts/validate.py` |
| Replay data | Done | `replay/` (crew A to D, Pulse emergency, ISS cabin, Inspiration4 labs) |
| Mission clock (1x, 60x, skip) | Done | `backend/mission_clock.py`, `backend/app/clock.py` |
| Habitat service, SQLite, replay player | Done | `backend/service.py`, `backend/store.py` |
| Home screen: 3D body, status glow, mission bar, living heart | Done | `frontend/src/` (`body/`, `home/`) |
| Trend charts with baseline band, alert markers, scrubber | Done | `frontend/src/charts/` |
| Baseline A: Acute and Drift alerts, Anchor, CuSum | Done | `backend/baseline_a.py`, `backend/detection.py` |
| Quarantine | Done | `backend/baseline_a.py` |
| **Daily briefing text** ("resting heart rate +6 bpm over 9 days") | Done | `GET /briefing/<crew>` in the habitat service, shown on the home screen when connected (`frontend/src/home/DailyBriefing.tsx`). Tests in `backend/tests/test_briefing.py` and `frontend/src/home/live.test.tsx` |
| Auto-detect rule, manual Emergency button, same flow | Done | `backend/detection.py`, `backend/app/flow.py`, Spec 4 e2e |
| Urgency verdict, 15 s crew alarm (sound plus visual) | Done | `backend/app/flow.py`, `frontend/src/emergency/alarm.ts` |
| Rescuer takeover, access log, likely contributors | Done | `backend/app/flow.py` |
| Cited protocol, one step per screen, equipment and rescuer filters | Done | Nine approved protocols, 43 steps, in `content/protocols/` (see `docs/protocol-library.md`), picked by `content/triage/routes.json`. Offline tablets ask the same questions and offer all nine |
| "Why this step?" explainer (Ollama, cites, refuses) | Done | `backend/app/explainer.py`, `backend/app/ollama_boot.py`. Recorded answers exist only for CPR and chest pain; the other seven refuse when Ollama is off |
| Ground report with delay, ground console, reply stored as Label | Done | `backend/app/ground.py`, `frontend/src/emergency/Console.tsx`. The likely questions and the scripted reply are the author's own wording, labelled "demo text" (`content/ground/`) |
| Content linter (every step sourced, no drugs or doses) | Done | `tools/content_lint.py`, `tools/lint_content.py` |
| Measurement cards (How / Why / If abnormal, NASA HRP risk) | Done | `content/cards/` (6 cards) |
| Accuracy page inside the app | Done | Footer button "How accurate is this?" (`frontend/src/about/AccuracyPage.tsx`, data in `content/accuracy.json`, kept in step with `docs/accuracy.md` by `tools/tests/test_accuracy_json.py`) |
| Credits page inside the app | Done | Footer button "Credits" (`frontend/src/about/CreditsPage.tsx`), read directly from `content/credits.json` |
| "Decision support, not diagnosis" labels | Done | Every emergency screen, README, write-up |

## P1 (after the P0 slice)

| Plan item | Status | Where / note |
|---|---|---|
| Webcam heart rate | Done | Algorithm and accuracy test (`backend/webcam_hr.py`, mean error 4.9 bpm on UBFC-rPPG), and a check on the connected home screen (`frontend/src/forms/WebcamCheck.tsx`, `POST /heart_rate`). Tested with a fake camera in `backend/tests/test_heart_rate_check.py`; tried once with a real camera by Vedant on 2026-12-25 (it measured and saved; accuracy not compared) |
| Readiness forecast B, conformal range, SHAP "Why this forecast?" | Done | `backend/forecast_b.py`, `frontend/src/forecast/` |
| ISS cabin replay and CO2 banner | Done | Working since 2026-12-25: both mission profiles carry the sourced limit (3 mmHg, 1-hour average, NASA-STD-3001 Vol 2 [V2 6004]), and the browser test runs (`frontend/e2e/journeys.spec.ts`) |
| Stand test and post-EVA forms (Apollo reference) | Done | Saved by the habitat service when connected (`?live=1`, `POST /check`), tests in `backend/tests/test_checks.py` and `frontend/e2e/live.spec.ts`. Not connected: the form says answers are not saved |
| Profile switcher (delay, kit, Safety bounds) | **Partial** | Corrected 2026-12-25: the switcher changes the profile name and ground delay (`frontend/src/profiles.ts`). Kit is filtered only by the emergency service's own `SF_PROFILE`, and Safety bounds are the same for every profile |
| **Check-in streaks** | Done | Counted from the saved checks, never stored (`streak()` in `frontend/src/live.ts`), shown when connected. Tests in `frontend/src/home/live.test.tsx` |
| Female model | Done | `frontend/public/models/body-female*.glb` |
| **Hosted replay on GitHub Pages** | Done | https://vedant-kale.github.io/stellarforge/ (health app only), published by hand with `.github/workflows/pages.yml`. Tests in `frontend/e2e-hosted/` |

## Data sets

The generated replays are in the repo, so **running the app needs no raw data**. The raw downloads are kept out of the repo on purpose (`data/` is git-ignored; sizes and licences in `docs/datasets.md`). They are only needed to regenerate replays or to run the data-dependent tests (skipped when the data is not found).

| Data | In the repo? | Needed to run? | Needed to rebuild or test? |
|---|---|---|---|
| PMData (normal days, forecast target) | Replays only (`replay/crew-*.json`) | No | Yes, 1.4 GB from `datasets.simula.no/pmdata/` |
| Pulse emergency episode | Replay only (`replay/emergency-crew-B.json`) | No | Yes, Windows Pulse bundle (`STELLARFORGE_RUN_PULSE=1`) |
| ISS cabin and radiation (OSDR EDA, RR-1) | Replay only | No | Yes, fetch with `tools/cabin_dose_replay.py --fetch RR-1` |
| Inspiration4 blood counts (OSD-569) | Replays only (blood counts) | No | Yes, download from OSDR |
| Inspiration4 metabolic panel (OSD-575) | No (numbers cited in the glucose Safety bound) | No | No |
| Apollo AP005 return-to-gravity values | Yes, in `content/profiles/detection-cut-offs.json` (group means) | Yes | No |
| 3D body (Z-Anatomy, HRA) | Yes, `frontend/public/models/` (credits in `LICENSE.md`) | Yes | Blender export: `tools/anatomy/` |
| UBFC-rPPG (webcam accuracy) | No, results only (`docs/datasets.md`) | No | Yes (`UBFC_DIR`) |
| **CGMacros (simulated glucose stream)** | **No** | No | Not used: glucose is a manual entry card and a Safety bound only |
| Optional extras (MMASH, SleepAccel, others) | No | No | Not used |

## Submission checklist

| Item | Status |
|---|---|
| Code licence MIT, assets CC BY-SA 4.0 | Done (`LICENSE`, `frontend/public/models/LICENSE.md`) |
| SI-use log | Done (`docs/si-log.md`). The final SI-use statement for the submission form is still to be written from it. |
| Write-up | Draft done (`docs/write-up.md`) |
| Credits | Done as a document (`docs/credits.md`) |
| Backup recording | Done (`docs/media/backup-demo-2026-11-15.webm`). The recorder script was re-run on 2026-11-15 and completes all 13 scenes (`docs/backup-demo.md`); the committed video is the earlier one. |
| **Clinical review of protocol and Safety bounds** | **Not done.** `docs/medical-review.md` needs a qualified reviewer's sign-off. |
| Demo video, team contact details, final submission | Owner's task, not in the repo. The README says the project was submitted; the repo holds no proof of what was sent |
| **Deadline** | Sun 15 Nov 2026, 11:59 PM Melbourne time (**passed**) |

## Upgrades after the first plan (added 2026-12-25)

Three upgrade specs followed the original plan. They are kept outside this repo.

| Upgrade | Status | Where / note |
|---|---|---|
| Spec 1: protocol library with human approval | Mostly done | Nine protocols approved; seizure and decompression sickness have no source, so they route to "not covered" |
| Spec 2: crew data and daily prevention loop | Partial | Backend built and tested (`backend/daily_loop.py`, `bandit.py`, `joint_anomaly.py`, `features.py`). No screen, and all six plans in `content/plans/` are STUB text |
| Intent-first routing | Mostly done | Online and offline routing work. Not built: free-text intake, and a live cabin-alert signal (`cabin-alert-live` can never match) |
| Spec 3: Collapse Copilot | Future scope, off by default | Built: tickets 01 to 06, 13, 14. Not started: 07 to 12, 15, 16 |

## Known engineering gaps

- The emergency service trusts who a tablet says it is (no sign-in); see the README limits.
- Two content linters overlap (`tools/lint_content.py`, `tools/content_lint.py`).
- The emergency backend (`backend/app/`) has its own store, clock and replay code beside Spec 1's (`backend/store.py`, `mission_clock.py`).
- Fixed 2026-12-25: an emergency can be closed with a reason, and an open one survives a service restart.
- There is no CI; nothing runs the tests automatically.
- Fixed 2026-12-25: the emergency browser tests now run on the real protocols, crew and profile.
- The auto-detect Trigger reaches the emergency service through the demo driver (`tools/demo/demo_collapse.py`) or the habitat service wiring (`SF_HABITAT_URL`), not through the health app.
