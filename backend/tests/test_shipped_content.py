"""The emergency flow as shipped shows no placeholder text, and labels its demo and Earth-based content."""
import json

import pytest

from app import offline
from app.runtime import REAL_RECORDS, build
from sf_helpers import trig

EARTH = "Earth reference, no space data"


@pytest.fixture
def reng():
    return build(protocol="microgravity-cpr", profile="mars_transit", records_path=REAL_RECORDS, explainer=None, routing=True)


def walk(eng, protocol):
    """Every view of every tablet and the console, from the trigger to a delivered scripted reply."""
    seen = []
    def look():
        seen.extend(eng.view(c) for c in eng.crew)
        seen.append(eng.ground.console_view())
    def wait(seconds):
        eng.clock.advance(seconds)
        eng.tick()
    eng.trigger(trig("A", t=eng.now()))
    look()
    wait(15)
    look()
    eng.accept("B")
    look()
    eng.observer_answer("B", "yes")
    eng.submit_intake("B", {"responsive": "yes", "breathing": "normal", "main_problem": "other"})
    eng.switch_protocol("B", protocol)
    while eng.view("B")["screen"] != "report":
        look()
        eng.next("B")
    wait(eng.ground.one_way)
    eng.ground.console_reply(f"gr-{eng.active_for('A').id}", "", scripted=True)
    wait(eng.ground.one_way)
    look()
    return seen


def test_no_placeholder_text_reaches_any_screen(reng):
    assert len(reng.protocols) == 9
    for pid in sorted(reng.protocols):
        seen = walk(reng, pid)
        assert "stub" not in json.dumps(seen).replace('"stub": false', "").lower(), pid
        reng.close("B", "recovered")
    assert "stub" not in json.dumps(offline.bundle(reng)).replace('"stub": false', "").lower()


def test_demo_wording_is_labelled(reng):
    report = next(v for v in reversed(walk(reng, "fainting")) if v.get("screen") == "report")["report"]
    questions = [h for h in report["report"]["history"] if h["type"] == "likely_question"]
    assert len(questions) == 4 and {q["label"] for q in questions} == {"demo text"}
    assert report["reply_label"] == "demo text" and report["report"]["reply"].startswith("Report received.")


def test_a_typed_reply_is_not_called_demo_text(reng):
    reng.trigger(trig("A"))
    reng.answer("A", "status", "need_help")
    for text in ("Typed advice.", None):
        reng.clock.advance(reng.ground.one_way)
        reng.tick()
        if text:
            reng.ground.console_reply(None, text)
    assert reng.ground.report_view(reng.active_for("A"))["reply_label"] is None


def test_earth_based_steps_carry_the_label_the_step_card_looks_for(reng):
    steps = [s for p in reng.protocols.values() for s in p.steps]
    marked = [s for s in steps if "Earth reference" in s.guideline]
    assert marked and all(EARTH in s.guideline for s in marked)
