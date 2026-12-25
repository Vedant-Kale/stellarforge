# StellarForge: catch-up report

Audited on 2026-12-25 at commit `7ffdf82` (branch `chore/cleanup`). No code was changed. Everything was run on a scratch copy, on macOS with Python 3.14 and Node 24.

How to read the statuses:

| Status | Meaning |
|---|---|
| **Done** | Works, and it was checked in this audit |
| **Built, not verified** | Code exists, but the audit could not confirm it works |
| **Partial** | Some of it exists; the missing part is named |
| **Not started** | Planned, no code |
| **Broken** | Fails, or cannot work as shipped |

---

> **Snapshot from 2026-12-25, before the work that followed it.** For what was built since, see "Continued after the hackathon" in [README.md](README.md).

## 1. Quick catch-up

**What it is.** StellarForge is an offline health tool for astronauts who are not doctors. It learns each person's own normal, warns when they drift from it, and guides a crewmate through an emergency one cited step at a time. It also sends a report to Earth and accounts for the Mars message delay.

**Who it is for.** A small crew far from Earth, and the flight surgeon on the ground. In practice, so far: the judges of the NASA Space Apps Challenge 2026.

**The one rule behind the design.** Published guidelines and fixed rules decide. Models detect and forecast. The language model only explains. It is decision support, not diagnosis.

**Where it stopped.** The team built it on 14 and 15 November 2026, and the README says it was submitted. On the last day the team merged three upgrades: a larger protocol library, a daily prevention loop, and an AI "Collapse Copilot". The Copilot was then switched off and moved to future scope. Two small documentation commits followed in Vedant's personal copy. All 18 pull requests are merged, and no open branch on GitHub holds unmerged work.

**State now.**

- **The emergency flow works from start to finish.** It was run live, with both the button and automatic detection of a collapse.
- **All tests that ran pass:** 975 in Python, 276 in the frontend, 49 in the browser. The build works.
- **The health app and the detection service are not connected.** The app shows recorded replay files. Much of the newest backend work (daily briefing, prevention plans, combined-pattern alerts) therefore has no screen.
- **Passing tests hide a few real gaps.** The cabin CO₂ warning can never appear. An emergency can never be closed. Restarting the service in the middle of an emergency loses it.
- **No clinician has reviewed the medical content.**

**Which folder to use.** Work in `stellarforge-vedant/`. The folders `stellarforge/`, `stellarforge-final/` and `Raj/stellarforge/` beside it are older copies of the team repo.

---

## 2. How it works and how to run it

### Main parts

| Part | Where | Job |
|---|---|---|
| Health app | `frontend/src/` | 3D body, trends, forecast, forms, measurement cards. Reads replay files |
| Emergency app | `frontend/src/emergency/` | Crew tablets and the ground console |
| Emergency service | `backend/app/` | Runs the emergency: alarm, roles, questions, steps, report |
| Habitat service | `backend/service.py` | Plays a replay on the mission clock, runs detection, stores readings |
| Detection and learning | `backend/*.py` | Personal baselines, alerts, forecast, daily loop, webcam heart rate |
| Collapse Copilot | `backend/copilot/` | Future scope, switched off |
| Medical content | `content/` | Protocols, routing table, cards, cut-offs, mission profiles |
| Contracts | `contracts/` | The agreed data shapes between parts |
| Replays | `replay/` | Recorded or simulated data that stands in for sensors |

### Tech stack

- **Frontend:** React 19, TypeScript, Vite and Three.js.
- **Backend:** Python, with FastAPI for the emergency service and the standard library for the habitat service. Storage is SQLite.
- **Models:** scikit-learn, MAPIE (gives the forecast a range) and SHAP (explains the forecast). Ollama runs the small local language model.
- Everything is free and runs offline.

### How data flows

```
 replay files ──► HEALTH APP (screens only)
      │                │  Emergency button
      ▼                ▼
 HABITAT SERVICE ──► EMERGENCY SERVICE ──► crew tablets
 (detection)  alerts,     │
              triggers    └──► ground console, after the 28.5 min delay
```

1. **A normal day.** A person's first 14 days set their fixed "Anchor". A 28-day window follows them as they change. Detection compares each new reading with both.
2. **A collapse.** Detection sees a dangerous heart rhythm, or someone presses the button. If the patient does not answer in 15 seconds, every other tablet rings.
3. **The rescue.** The first person to accept becomes the rescuer. Opening the patient's record is logged. After an automatic trigger the app goes straight to CPR. After a button press, the rescuer answers short questions and a fixed table picks the protocol.
4. **The report.** It goes to the ground console after 28.5 minutes of mission time. The reply takes the same time to come back.

### How to run it

One-time setup, then the emergency service:

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt -r contracts/requirements.txt
cd frontend && npm ci && npm run build && cd ..
backend/.venv/bin/python -m uvicorn app.main:app --app-dir backend --port 8000
```

Open `http://localhost:8000/` for the health app and `http://localhost:8000/emergency.html` for the tablets. The [README](README.md) covers the habitat service, demo mode and tests. No secrets or API keys are needed. A pattern search of the tracked files and history found none.

---

## 3. Done

### Original scope

| Feature | Evidence |
|---|---|
| Seven data contracts with a validator | `contracts/`; contract tests pass |
| Replay data: four crew, one collapse, ISS cabin, Inspiration4 blood tests | `replay/`; validated by tests |
| Mission clock: 1x, 60x, skip | Used live on both services |
| Habitat service, storage and replay player | `backend/service.py`; ran live |
| Home screen: 3D body with status colours, mission bar | `frontend/src/body/`, `home/`; viewed in a browser |
| Trend charts and time scrubber | `frontend/src/charts/`; browser tests |
| Personal baselines, drift and sudden-change alerts, quarantine, safety limits | `backend/baseline_a.py`, `detection.py`; tests |
| Automatic collapse detection | Ran live: the rhythm change led to the crew alarm, then CPR. Also `tools/tests/test_integration_1.py` |
| Emergency button, 15-second alarm, takeover, access log | `backend/app/flow.py`; ran live |
| Second rescuer with their own steps | `content/protocols/*.roles.json`; tests |
| Cited CPR and chest-pain steps, one per screen | Ran live |
| "Why this step?" with recorded answers, for CPR and chest pain | Ran live without the language model |
| Ground report, delay, console and stored reply | `backend/app/ground.py`; ran live. Some text is placeholder (section 4) |
| Content checks: every step cited, no drug names or doses | Both linters run clean |
| Six measurement cards | `content/cards/`; bundled by `frontend/src/content.ts` |
| Accuracy and Credits pages | `frontend/src/about/`; Accuracy page viewed live, Credits covered by tests |
| Tomorrow's readiness forecast with range and reasons | `backend/forecast_b.py`; accuracy re-measured |
| Female body model | `frontend/public/models/`; browser tests |
| Write-up, video script, backup video | `docs/` |

### Added later, also done

| Feature | Evidence |
|---|---|
| Seven more protocols: fainting, low blood sugar, cabin air, bleeding, sepsis, overheating, head injury | Each ran live. All 43 steps across nine protocols are approved |
| "AI drafts, humans approve" safeguard | An edited step loses its approval; the linter (`tools/content_lint.py`) and the engine (`backend/app/content.py`) both enforce it |
| Questions that pick the protocol, with a logged manual override | `content/triage/routes.json`; ran live, override covered by tests |

---

## 4. Left in the original scope

| Feature | Status | What exists | What is missing |
|---|---|---|---|
| Cabin CO₂ warning | **Broken** | The banner code and cabin data | The limit (`co2_limit`) is in neither file in `content/profiles/`. Scrubbing through a day that reaches 3.4 mmHg never showed the banner. No error appears. A test comment says the limit was in commit `740e851`, which neither local clone checked contains |
| Daily briefing sentence | **Partial** | `briefing()` in `backend/baseline_a.py` writes it, with tests | No endpoint, no screen |
| Stand test and post-EVA forms | **Partial** | Both forms work on screen (`frontend/src/forms/`) | Answers are not sent anywhere and vanish on reload, because `frontend/src/main.tsx` passes no `onReadings`. The habitat service can already receive them |
| Webcam heart rate | **Partial** | The method and its accuracy test, 4.9 bpm error (`backend/webcam_hr.py`) | No morning-check screen |
| Mission profile switcher | **Partial** | Changes the profile name and delay | Medical kit and safety limits do not change. Moon base, Mars base and rover profiles do not exist |
| Offline tablets | **Partial** | CPR steps continue when the service is down | The other eight protocols are not offered, although the service already sends them (`frontend/src/emergency/OfflineFlow.tsx`) |
| Ground report text | **Partial** | The report works | "Likely questions" and the scripted reply are visible placeholder text marked STUB (`content/ground/`) |
| Emergency browser tests | **Partial** | 4 pass | They use a fake protocol and crew, not the real content |
| Check-in streaks | **Not started** | – | All of it |
| Hosted demo on GitHub Pages | **Not started** | The app builds to static files | Hosting, and an emergency flow that works without the service (ticket 12) |
| Clinical review | **Not started** | A sheet is ready: [docs/medical-review.md](docs/medical-review.md) | A qualified reviewer |
| Written AI-use statement | **Not started** in the repo | The AI-use log | The statement. The repo cannot show what was submitted (tickets 01, 13, 14) |

### Built, not verified

| Feature | Why it could not be confirmed |
|---|---|
| Live answers from the language model | The two models it uses (`llama3.2:3b`, `qwen2.5:3b`) are not installed on this machine, and the audit did not download them |
| Re-recording the demo video | The recorder was not run. `docs/plan-coverage.md` says it worked on 15 November |
| Rebuilding the replays from raw data | The generators were not run; the committed replays pass their checks |

---

## 5. Future scope

### Documented: upgrades that are partly built

These come from the three upgrade specs in the workspace folder `../specs/`.

| Item | Label | Status | What exists | What is missing |
|---|---|---|---|---|
| Protocol library (Spec 1) | documented | **Partial** | Nine approved protocols | Seizure and decompression sickness have no source. Seven protocols lack recorded "why" answers and rescuer roles |
| Question-based routing ([spec](docs/spec-intent-routing.md)) | documented | **Partial** | Works online | Offline routing, optional free-text entry, and a live cabin-alert signal (the code always reports none) |
| Daily prevention loop (Spec 2) | documented | **Partial** | Backend: plans, follow-up, learning per person, escalation to ground | No screen. All six action plans say "STUB step 1". Three new alert fields await team agreement |
| Combined small-change alert (Spec 2) | documented | **Partial** | Backend, with measured results | No screen |
| Collapse Copilot (Spec 3) | documented | **Partial**, switched off | Session, briefing template, rescuer choice, tamper-evident record, ground section, history investigator, link to Spec 2 data (tickets 01–06, 13, 14) | Simulated training cases and model training (07–09), live ranking, evaluation and briefing rewrite (10–12), failure modes and speed limits (15), demo story (16). Its likelihood figures are fake placeholders |

### Ideas with no code

| Item | Label | Where, or why |
|---|---|---|
| Camera breathing rate and drowsiness, microphone features, voice journal, smart sensing, what-if mode, crew goals, tablet-to-tablet sync, trained ECG classifier, body-clock coach | documented | Implementation plan, section 2 (tier P2). [docs/plan-coverage.md](docs/plan-coverage.md) says how to open it |
| CPR in partial gravity (Moon, Mars) | documented | Same. Blocked: no published guidance |
| Request real astronaut data from NASA (LSDA) | documented | Same, sections 4.4 and 15 |
| Simulated continuous glucose data (CGMacros) | documented | Same, section 4.1. Listed in the credits but not used |
| Skin layer on the 3D body | documented | `../stellarforge/.scratch/Vedant/design.md` |
| Use in remote clinics on Earth | documented | [docs/video-script.md](docs/video-script.md), closing scene |
| A crew overview with a person picker | your suggestion (from this audit) | The health app shows one person per web address, with no way to switch on screen |
| Automatic checks on every push (free GitHub Actions) | your suggestion (from this audit) | Nothing runs the tests today |
| A drill mode for practising emergencies | your suggestion (from this audit) | The demo clock and reset already exist |

---

## 6. Problems

### Bugs and safety gaps, most serious first

None of these prints an error; they fail silently.

1. **An open emergency is lost when the service restarts.** The audit restarted it mid-rescue with a database file set, and both tablets went back to the home screen (`{"screen":"idle"}`). Emergencies live only in memory in `backend/app/flow.py`; the database keeps just the events.
2. **An emergency can never be closed.** No button or endpoint does it. A second emergency for the same person returns the old one. Only the demo reset clears it.
3. **Serious situations are "not covered".** These include unconscious but breathing normally, choking or breathing trouble while awake, seizure, and illness after a spacewalk. The app says to contact ground, which is honest, but on a Mars trip the reply takes 57 minutes.
4. **The CO₂ warning never appears** (section 4). The parked browser test pointed to this, but the other tests supply their own limit and pass.
5. **Offline tablets offer only CPR,** whatever the problem is.
6. **Form answers are lost** on reload, without a warning.

### Test results

| Check | Result |
|---|---|
| Python tests | 975 passed, 4 skipped (raw data not in the expected place, or a slow simulator run) |
| Frontend unit tests | 276 passed |
| Browser tests, health app | 45 passed, 1 parked (the CO₂ banner, `frontend/e2e/journeys.spec.ts`) |
| Browser tests, emergency | 4 passed, on fake content |
| Content linters, type check, build | All pass. The build warns that the main file is 771 kB, above the 500 kB guide |
| Accuracy re-runs | Four of five match the docs. Prevention-plan learning gave 62.4 %, not 64 %; cause unknown |

No test failed.

### Security

- **No sign-in.** The emergency service believes whatever crew name a tablet sends. This is documented and acceptable only on a trusted network.
- **The habitat service accepts requests from any website** (`Access-Control-Allow-Origin: *` in `backend/service.py`). It listens only on this computer by default, but a page open in a browser there could reach it while it runs.
- **Two known vulnerabilities, both in development tools:** `pytest` 8.4.2 (PYSEC-2026-1845, fixed in 9.0.3) and `ajv` (moderate, GHSA-2g4f-4pwh-qvx6).

### Outdated dependencies

- Python packages are mostly unpinned, with no lock file, so a new install can change results.
- Updates are available for Vite, Vitest, TypeScript, Three.js and Playwright.
- `opencv-python` is held below version 5 on purpose: version 5 removed the face detector.

### Technical debt

- Two content linters overlap, and the two services each have their own storage, clock and replay code.
- There are no automatic checks and no code-style linter.
- `frontend/src/App.tsx` still has a leftover "emergency not wired" fallback.

### Medical and licence limits

- No clinician has reviewed anything. One team member, Kaustubh, approved all 43 steps and is the only name on the approvers list.
- All nine protocol evidence files say the source licence has not been checked.
- The forecast is no better than guessing "tomorrow equals today". The docs say so openly.
- False-alert numbers are optimistic, because the limits were tuned on the same four crews.

---

## 7. Plan for the rest

Sizes: S is small, M is medium, L is large. They compare the phases with each other; they are not time estimates.

| Phase | Goal | Size | Origin |
|---|---|---|---|
| 0 | Safe base to build on | S | Audit proposal |
| 1 | Emergency flow you can trust | M | Mostly audit proposal |
| 2 | Finish the original scope | M | Existing plan |
| 3 | Make the daily loop visible | L | Existing plan (Spec 2) |
| 4 | Fill the medical gaps | M, waits on people | Existing plan (Spec 1) |
| 5 | Collapse Copilot | L | Existing plan (Spec 3) |
| 6 | Extras and release | M | Mixed |

**Phase 0: safe base.**
- **Approach:** choose the home repo, pin package versions, run all checks on every push, and update the two vulnerable tools.
- **Depends on:** question 2.
- **Risk:** low. Updating `pytest` may need small test changes.

**Phase 1: emergency flow you can trust.**
- **Approach:** save and restore open emergencies, add a way to close one, offer all protocols offline, replace the placeholder ground text, and run the browser tests on real content.
- **From existing plans:** offline routing and the ground text. The rest is an audit proposal.
- **Depends on:** phase 0, and questions 4 and 5.
- **Risk:** high-care area. Each change needs its own safety tests, and medical wording needs human approval.

**Phase 2: finish the original scope.**
- **Approach:** add the sourced CO₂ limit and un-park its test. Then connect the health app to the habitat service as an optional extra, so forms are saved and the daily briefing appears. Replay files stay the default. Finally decide on the webcam screen, streaks and extra profiles.
- **Depends on:** questions 3, 13 and 14.
- **Risk:** the live connection could break the "works from files alone" promise. Keep tests for both modes.

**Phase 3: daily loop.**
- **Approach:** write two or three real action plans, get them approved, then build one screen for today's plan, its follow-up and any escalation.
- **Depends on:** the live connection from phase 2, plan approval, and questions 12 and 17.
- **Risk:** the learning part is shown only on made-up responses. Label it that way.

**Phase 4: medical gaps.**
- **Approach:** find sources for the uncovered situations, draft, and get approval. Add recorded answers and rescuer roles for the seven newer protocols. Check source licences. Seek a clinician.
- **Depends on:** people, not code. Start it early, beside phases 1 to 3.
- **Risk:** some sources may not exist. "Not covered" must then stay.

**Phase 5: Collapse Copilot.**
- **Approach:** follow tickets 07 to 12, 15 and 16. Put a stop-or-go check after the first trained model: if it cannot beat simple rules on unseen simulated cases, stop there. The check is an audit proposal.
- **Depends on:** phases 1, 3 and 4, and real likelihood figures.
- **Risk:** the highest in the project. It would learn from a simulator, not from people. The simulator batch run is proven on macOS only ([docs/spike-pulse-batch.md](docs/spike-pulse-batch.md)).

**Phase 6: extras and release.**
- **Approach:** hosted demo (existing plan), crew picker and drill mode (audit suggestions), then a fresh video and write-up.
- **Depends on:** phase 2.
- **Risk:** low. GitHub Pages cannot run the Python service, so a hosted emergency flow needs a replay-only version.

---

## 8. Docs changed

Nothing is committed. In this repo, `git diff` shows every edit to an existing file.

| File | Change and reason |
|---|---|
| `PROJECT_REPORT.md` | New: this report |
| `README.md` | Corrected test counts, protocols, setup link and known gaps; added how to reach the collapse quickly |
| `docs/plan-coverage.md` | Corrected four features: the briefing was wrongly "Missing"; the CO₂ banner, forms and profile switcher were wrongly "Done". Added upgrade status |
| `docs/protocol-library.md` | CPR and chest pain are approved, not "awaiting approval" |
| `docs/spec-intent-routing.md` | Status updated; the first design is marked as outdated where the code moved on |
| `docs/accuracy.md` | Added the re-run results; marked the "investigator is on" line as outdated |
| `docs/write-up.md` | Names the newer protocols; no longer says the app shows the whole crew at once |
| `docs/video-script.md`, `docs/notes-from-integration.md`, `docs/cut-offs-needed.md` | Marked old to-do lists as outdated; text kept |
| `docs/medical-review.md`, `docs/explainer.md`, `docs/rehearsal.md` | Added current limits; fixed a Windows-only command |
| `docs/README.md` | Removed a dead link; added missing pages |
| `docs/tickets/` (15 files) | Replaced "ready-for-agent" with the real status; tick boxes untouched |
| `docs/si-log.md` | Logged this AI use, as the team rules require |
| `CLAUDE.md`, `frontend/README.md` | Marked missing paths and updated what is wired |

**Outside this repo**, in the workspace folder above it, five planning files got a dated status note under the title: `2026-11-15-stellarforge-upgrade-proposal.md`, `2026-11-15-collapse-copilot-design.md`, `considerations.md`, `specs/spec-1-protocol-library.md` and `specs/spec-2-crew-data-and-daily-loop.md`. That folder is not under git, so there is no diff to review.

**Left alone:** `docs/credits.md` and `docs/hrp-risk-map.md` are generated. The safety skill in `.claude/skills/` still points to files that no longer exist; it holds safety rules, so it needs Vedant's go-ahead first.

---

## 9. Questions for grilling

Most important first. The answers are recommendations only; the decisions are Vedant's.

**Direction**

1. **What does "finished" mean, and for whom?** Recommended: an honest, polished, offline demo for a portfolio. Not a product for real medical use.
2. **Is this now a personal project or still the team's?** Vedant has a personal copy, but the rules say the team agrees on contracts and approvals. Recommended: work in the personal copy, tell the team, and offer changes back.
3. **Should the health app connect to the live service?** The code says the app never talks to it, yet saved forms, the live briefing and the daily loop need it. Recommended: yes, as an optional extra, with replay files as the default.

**Safety**

4. **Who can close an emergency, and what happens next?** Recommended: the lead rescuer, with a confirmation and a reason, logged and added to the ground report.
5. **What should happen after a restart mid-emergency?** Recommended: return each tablet to the same step automatically, with a short notice.
6. **What should the app show for someone unconscious but breathing?** Recommended: first check whether the resuscitation guidelines already cited cover it, then draft steps for human approval.
7. **Who approves medical content from now on?** Only Kaustubh can today. Recommended: confirm they are still willing, add a second approver, and look for a clinician. If none is found, keep the "not clinically reviewed" label.
8. **Is an Earth guideline good enough for use in weightlessness?** The seven newer protocols and most of chest pain assume it. Recommended: yes for a demo, with the label visible on every step.

**Scope**

9. **Is the Collapse Copilot part of "finished"?** Recommended: yes, but last, with the stop-or-go check.
10. **What likelihood figures may the Copilot use?** All are placeholders, and the public sources may not give numbers. Recommended: use only published figures. If too few exist, ship the Copilot without ranking.
11. **What is the Copilot's demo story?** The proposal's story ends in decompression sickness, which has no protocol because no source was found. Recommended: use a covered condition, such as fainting or low blood sugar.
12. **Which action plans come first, and who writes them?** All six are placeholders. Recommended: sleep timing, CO₂ check and call ground.
13. **Is 3 mmHg over one hour the right CO₂ limit for both profiles?** The frontend README cites NASA-STD-3001 [V2 6004]. Recommended: yes, after someone re-reads the source.
14. **What happens to webcam heart rate, streaks and the extra profiles?** Recommended: build the webcam screen, skip streaks, and skip Moon and Mars base while no partial-gravity CPR guidance exists.
15. **Keep a forecast that is no better than a simple guess?** Recommended: keep it for its range and explanation, labelled as now, and spend no more time on it.
16. **How much of the demo should be hosted online?** Recommended: the health app only at first.

**Engineering and loose ends**

17. **Can the three proposed alert fields join the contract?** They are `pattern`, `indicators` and `escalation`. Recommended: yes, as optional fields, once the team agrees.
18. **Does it ever need sign-in?** Recommended: no for a local demo. Narrow the habitat service's open website access instead.
19. **Merge the duplicate linters, stores and clocks?** Recommended: merge the linters soon, and leave the rest until it causes a problem.
20. **Must it run on Windows?** The audit tested only macOS. Recommended: support the app on Windows if a teammate still needs it, but not simulator training.
21. **What was actually submitted?** The repo cannot show the final video, AI-use statement or organiser replies. Recommended: write down what is remembered and close tickets 01, 13 and 14.
22. **Which old folders can go?** There are three older copies and 8.4 GB of raw data. Recommended: keep the data. Before removing copies, check `../stellarforge/`: its local branch `spec-3-detection-baseline` has three commits not found in `main`. They look superseded, but were not compared line by line.

---

## 10. Handoff

### Decisions made in this chat

**By Vedant:**
- The goal is to finish the project, including its future scope.
- This audit was documentation only: no features, no code fixes.
- The next steps are Vedant's own workflow, in this order: grilling, to-spec, to-tickets, implementation. A session must not start one unasked.
- Nothing is committed until Vedant has reviewed the changes.

**By the audit, open to change:**
- `stellarforge-vedant/` is treated as the main copy, and this report lives there.
- The README setup command now clones the personal repo and names the team repo beside it.
- The three upgrade specs count as future scope, even where parts are built.

**No product decision has been made.** Every answer in section 9 is still only a recommendation.

### Standing rules for any new session

- Recommend only free tools, models and datasets. The team are students with no budget.
- Use a skill only when Vedant names it.
- Never reuse content from any `DESIGN_TREE.md`.
- AI never approves a protocol step, edits `content/approvers.json` or runs `tools/approve_steps.py`. No drug names or doses, ever.
- Log each AI use in `docs/si-log.md`. Change contracts only by team agreement, and never remove a field.

### Unfinished audit work, and what could not be checked

Nothing here blocks grilling.

- Live language-model answers and the investigator evaluation: the models are not installed.
- Windows, a real tablet, or a run with Wi-Fi physically off.
- Whether the medical steps are correct. The audit checked only that they are cited and approved.
- What was sent to NASA Space Apps.
- Why prevention-plan learning now measures slightly lower.
- The three extra local commits in `../stellarforge/` (question 22).
- `../presentation-and-video/` was only skimmed. Its `video/` folder is a separate git repo with uncommitted work. `../ai-engineering-course/` was not examined.

### Key files to open for each phase

| Phase | Open first |
|---|---|
| 0 | `backend/requirements.txt`, `contracts/requirements.txt`, `frontend/package.json`, "Tests and checks" in `README.md` |
| 1 | `.claude/skills/emergency-protocol-safety/SKILL.md`, `backend/app/flow.py`, `backend/app/store.py`, `backend/app/offline.py`, `frontend/src/emergency/OfflineFlow.tsx`, `content/ground/`, `frontend/playwright.emergency.config.ts` |
| 2 | `content/profiles/`, `frontend/src/home/Co2Banner.tsx`, `frontend/src/main.tsx`, `frontend/src/forms/`, `backend/service.py`, `backend/baseline_a.py`, `backend/webcam_hr.py` |
| 3 | `../specs/spec-2-crew-data-and-daily-loop.md`, `backend/daily_loop.py`, `backend/bandit.py`, `backend/joint_anomaly.py`, `content/plans/` |
| 4 | `docs/protocol-library.md`, `docs/medical-review.md`, `docs/review/`, `content/protocols/`, `content/triage/routes.json` |
| 5 | `../specs/spec-3-collapse-copilot.md`, `backend/copilot/`, `content/copilot/`, `content/conditions/`, `docs/spike-pulse-batch.md` |
| 6 | `docs/tickets/12-hosted-replay-github-pages.md`, `docs/video-script.md`, `docs/write-up.md`, `tools/demo/` |
