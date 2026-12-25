"""Closing an emergency: who may, what the tablets show, and what ground learns. Through the HTTP interface."""
import pytest

from sf_helpers import trig

ONE_WAY = 1710.0


def post(client, path, code=200, **body):
    r = client.post(path, json=body)
    assert r.status_code == code, r.text
    return r.json()


def screen(client, crew):
    return client.get("/api/view", params={"crew": crew}).json()["screen"]


def advance(eng, seconds):
    eng.clock.advance(seconds)
    eng.tick()


def alarm(client, eng, *rescuers):
    post(client, "/api/trigger", 201, **trig(t=eng.now()))
    advance(eng, 15)
    for i, crew in enumerate(rescuers):
        post(client, "/api/join-r2" if i else "/api/accept", crew=crew)
    return client.get("/api/view", params={"crew": "cmdr"}).json()["emergency"]


@pytest.mark.parametrize("reason", ["recovered", "handed_over", "false_alarm"])
def test_rescuer_1_closes_and_every_tablet_goes_home(client, eng, reason):
    em = alarm(client, eng, "eng", "sci")
    post(client, "/api/close", crew="eng", emergency=em, reason=reason)
    assert {screen(client, c) for c in ("cmdr", "eng", "sci", "cmo")} == {"idle"}
    ev = next(e for e in eng.store.events() if e["type"] == "emergency_closed")
    assert (ev["crew"], ev["role"], ev["reason"], ev["t"]) == ("eng", "R1", reason, 15)
    assert any(x["event"] == "emergency closed" and x["by"] == "eng" for x in eng.emergencies[em].timeline)


def test_rescuer_1_can_close_from_every_screen(client, eng):
    seen = []
    for steps in range(6):
        em = alarm(client, eng, "eng")
        if steps:
            post(client, "/api/observer", crew="eng", choice="no")
        for _ in range(steps - 1):
            post(client, "/api/next", crew="eng")
        seen.append(screen(client, "eng"))
        post(client, "/api/close", crew="eng", emergency=em, reason="recovered")
        assert screen(client, "eng") == "idle"
    assert {"observer", "record", "contributors", "step", "report"} == set(seen)


def test_rescuer_2_can_close(client, eng):
    em = alarm(client, eng, "eng", "sci")
    post(client, "/api/close", crew="sci", emergency=em, reason="handed_over")
    assert eng.emergencies[em].closed["role"] == "R2" and screen(client, "eng") == "idle"


def test_patient_cancels_only_while_nobody_has_accepted(client, eng):
    em = alarm(client, eng)
    post(client, "/api/close", 409, crew="cmdr", emergency=em, reason="recovered")
    post(client, "/api/close", crew="cmdr", emergency=em, reason="false_alarm")
    assert screen(client, "eng") == screen(client, "cmdr") == "idle"
    em = alarm(client, eng, "eng")
    post(client, "/api/close", 403, crew="cmdr", emergency=em, reason="false_alarm")
    assert screen(client, "cmdr") == "patient_waiting"


def test_patient_who_asked_for_help_can_cancel(client, eng):
    post(client, "/api/trigger", 201, **trig())
    post(client, "/api/answer", crew="cmdr", question="status", choice="need_help")
    post(client, "/api/close", crew="cmdr", reason="false_alarm")
    assert screen(client, "eng") == "idle"


def test_others_unknown_reasons_and_a_second_close_are_refused(client, eng):
    em = alarm(client, eng, "eng")
    post(client, "/api/close", 403, crew="sci", emergency=em, reason="recovered")
    post(client, "/api/close", 422, crew="ghost", emergency=em, reason="recovered")
    post(client, "/api/close", 409, crew="eng", emergency=em, reason="bored")
    assert screen(client, "eng") == "observer"
    post(client, "/api/close", crew="eng", emergency=em, reason="recovered")
    post(client, "/api/close", 409, crew="eng", emergency=em, reason="recovered")


def test_a_new_trigger_after_a_close_starts_a_new_emergency(client, eng):
    first = alarm(client, eng, "eng")
    post(client, "/api/close", crew="eng", emergency=first, reason="recovered")
    second = alarm(client, eng)
    assert second != first and screen(client, "eng") == "alarm"


def test_record_access_ends_with_the_emergency(client, eng):
    em = alarm(client, eng, "eng")
    post(client, "/api/close", crew="eng", emergency=em, reason="recovered")
    assert client.get("/api/record", params={"actor": "eng", "subject": "cmdr"}).status_code == 403


def test_closure_in_transit_is_part_of_the_report(client, eng):
    em = alarm(client, eng, "eng")
    advance(eng, 100)
    post(client, "/api/close", crew="eng", emergency=em, reason="recovered")
    advance(eng, ONE_WAY)
    r = client.get("/api/console").json()["reports"][0]
    assert "Closed at T+115 s by eng (R1): recovered." in r["report"]["summary"] and r["closure"] is None


def test_closure_after_arrival_is_a_separate_delayed_notice(client, eng):
    em = alarm(client, eng, "eng")
    advance(eng, ONE_WAY)
    before = client.get("/api/console").json()["reports"][0]["report"]
    post(client, "/api/close", crew="eng", emergency=em, reason="handed_over")
    advance(eng, ONE_WAY - 1)
    assert client.get("/api/console").json()["reports"][0]["closure"] is None
    advance(eng, 1)
    r = client.get("/api/console").json()["reports"][0]
    assert r["closure"]["reason"] == "handed over" and r["closure"]["by"] == "eng"
    assert r["report"] == before


def test_ground_reply_to_a_closed_emergency_arrives_and_is_stored(client, eng):
    em = alarm(client, eng, "eng")
    post(client, "/api/close", crew="eng", emergency=em, reason="recovered")
    advance(eng, ONE_WAY)
    post(client, "/api/console/reply", report=f"gr-{em}", text="Late advice.")
    advance(eng, ONE_WAY)
    assert [x["text"] for x in client.get("/api/labels", params={"crew": "cmdr"}).json()] == ["Late advice."]
    for crew in ("cmdr", "eng"):
        assert client.get("/api/view", params={"crew": crew}).json()["ground_reply"]["text"] == "Late advice."
    assert "ground_reply" not in client.get("/api/view", params={"crew": "sci"}).json()  # not involved
