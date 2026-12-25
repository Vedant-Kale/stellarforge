"""The routing cases the offline tablet must agree with (frontend/src/emergency/triage.test.ts runs the same file)."""
import json
from pathlib import Path

import pytest

from app import triage
from app.runtime import REAL_RECORDS, build

DATA = json.loads((Path(__file__).parent / "routing_cases.json").read_text(encoding="utf-8"))
ROUTES = triage.load_routes()
ROWS = [r for r in ROUTES["rows"] if not r.get("copilot_only")]  # the copilot is off, as in the shipped app


@pytest.mark.parametrize("case", DATA["cases"], ids=lambda c: c["name"])
def test_case(case):
    facts = case.get("facts", {})
    live = {"arrest": facts.get("live_arrest", False), "cabin_alert": facts.get("live_cabin_alert", False)}
    got = triage.route({**ROUTES, "rows": ROWS}, case["intake"], live, set(case.get("available", DATA["available"])),
                       trigger_kind=facts.get("trigger_kind", "manual"))
    assert (got["protocol_id"], got["rule_id"]) == (case["protocol_id"], case["rule_id"])
    assert ("is not available yet. Contact ground." in got["reason"]) == case.get("unavailable", False)


def test_the_cases_cover_every_row_and_the_real_protocols():
    assert {r["id"] for r in ROWS} | {"no-match"} == {c["rule_id"] for c in DATA["cases"]}
    eng = build(protocol="microgravity-cpr", profile="mars_transit", records_path=REAL_RECORDS, explainer=None, routing=True)
    assert set(DATA["available"]) == set(eng.protocols)
