"""Wire the engine from content + test doubles (Spec 1/5 stand-ins until integration)."""
from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path

from . import triage
from .clock import MissionClock
from .content import CONTENT, REPO, load_profile, load_protocol
from .flow import FlowEngine
from .store import Store, UnreadableStore

log = logging.getLogger("uvicorn.error")  # shows in the server output

DEFAULT_PROTOCOL = "stub-protocol"
DEFAULT_PROFILE = "stub-mars"
DEFAULT_RECORDS = REPO / "replay" / "stub-crew-records.json"  # the test double; the service defaults to REAL_RECORDS
REAL_RECORDS = REPO / "replay" / "crew-records.json"
DEFAULT_DB = REPO / "backend" / "emergency.sqlite"  # the service saves here; SF_DB=:memory: gives a fresh start


def load_records(path=DEFAULT_RECORDS) -> dict[str, dict]:
    from . import contracts
    data = json.loads(path.read_text(encoding="utf-8"))
    records = data["records"] if isinstance(data, dict) else data  # Spec 1 writes a bare list, the stub wraps it
    return {r["id"]: contracts.validate("crew_record", r) for r in records}


def _set_aside(db: str, err: Exception) -> str:
    """Keep an unusable state file under a new name, so nothing is lost and the service can start."""
    kept = Path(f"{db}.unreadable-{time.strftime('%Y%m%d-%H%M%S')}")
    n = 1
    while kept.exists():
        n += 1
        kept = kept.with_name(f"{kept.name}-{n}")
    Path(db).rename(kept)
    log.error("Saved emergency state could not be used (%s). Started empty; the old file is kept as %s", err, kept)
    return f"Saved emergencies could not be read after a restart. If one was open, start it again. The old file is kept as {kept.name}."


def build(protocol: str = DEFAULT_PROTOCOL, profile: str = DEFAULT_PROFILE, db: str = ":memory:",
          clock: MissionClock | None = None, records_path=DEFAULT_RECORDS, content_root=CONTENT,
          explainer="ollama", habitat_url: str | None = None, routing: bool = False,
          investigator=None, copilot: bool | None = None) -> FlowEngine:
    """copilot: Spec 3 on or off; None reads content/copilot/copilot.json (off: future scope)."""
    if copilot is None:
        copilot = bool(json.loads((content_root / "copilot" / "copilot.json").read_text(encoding="utf-8"))["enabled"])
    habitat_url = habitat_url or os.environ.get("SF_HABITAT_URL")
    if habitat_url:
        from .habitat import HabitatClock
        clock = HabitatClock(habitat_url)
    questions = json.loads((CONTENT / "flow" / "confirm-questions.json").read_text(encoding="utf-8"))
    main = load_protocol(protocol, content_root)
    protocols, routes = {main.id: main}, None
    if routing:  # intent-first: load every protocol the route table can pick that has approved content
        routes = triage.load_routes(content_root / "triage" / "routes.json")
        if not copilot:  # Spec 3 rows (the L0 airway rule) wait for the copilot
            routes = {**routes, "rows": [r for r in routes["rows"] if not r.get("copilot_only")]}
        loaded = {main.id: main} | {pid: load_protocol(pid, content_root)
                                    for pid in sorted({r["protocol"] for r in routes["rows"]} - {main.id})
                                    if (content_root / "protocols" / f"{pid}.json").exists()}
        # Spec 1: no approved steps (or a test stub) = not loadable, so the row says "not covered".
        # The main protocol obeys the same rule: an empty CPR must not be routed to.
        protocols = {pid: p for pid, p in loaded.items() if p.steps and not p.stub}
    state_error = None
    try:
        store = Store(db)
    except UnreadableStore as err:
        state_error = _set_aside(db, err)
        store = Store(db)
    eng = FlowEngine(store, clock or MissionClock(), main, load_profile(profile, content_root),
                     load_records(records_path), questions, protocols=protocols, routes=routes)
    eng.copilot_enabled = copilot
    from .explainer import Explainer, ollama_transport
    url = os.environ.get("SF_OLLAMA_URL", "http://127.0.0.1:11434")
    if explainer == "ollama":
        explainer = ollama_transport(os.environ.get("SF_OLLAMA_MODEL", "llama3.2:3b"), url)
        from copilot.investigator_eval import load_config
        cfg = load_config()
        if investigator is None and cfg["enabled"] and copilot:  # ship gate (ticket 14): off by default unless the eval passed
            from copilot.investigator import SYSTEM, TIME_BOX_S  # same local server, JSON replies, longer answers
            investigator = ollama_transport(os.environ.get("SF_INVESTIGATOR_MODEL", cfg["model"]), url,
                                            timeout=TIME_BOX_S, system=SYSTEM, num_predict=400, json_mode=True)
    eng.explainer = Explainer(eng, explainer)
    from copilot.investigator import InvestigatorRunner
    eng.investigator = InvestigatorRunner(eng, investigator)
    from copilot.hot_summary import PushedHotSummaries  # Spec 3: latest Spec 2 snapshot per crew
    eng.hot_summaries = PushedHotSummaries(habitat_configured=bool(habitat_url))
    if habitat_url:
        from .habitat import Habitat
        eng.habitat = Habitat(eng, habitat_url)
    try:
        from .ground import Ground  # ticket 12
        eng.ground = Ground(eng)
    except ImportError:
        pass
    try:
        eng.restore()
    except (KeyError, TypeError, ValueError, AttributeError) as err:
        eng.store.close()
        state_error = _set_aside(db, err)
        eng.store = Store(db)
    eng.state_error = state_error
    if state_error:
        eng.emit("saved_state_unreadable", message=state_error)
    return eng
