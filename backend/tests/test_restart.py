"""The service stops mid-emergency and a second one starts on the same database file. Through the HTTP interface."""
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import clock as clock_mod
from app.main import create_app
from app.runtime import REAL_RECORDS, build
from app.store import StoreError
from sf_helpers import trig

ONE_WAY = 1710.0


class Service:
    """A running service on a file, whose wall clock the test controls."""

    def __init__(self, db, monkeypatch, **kw):
        self.db, self.mp, self.kw, self.wall = str(db), monkeypatch, kw, 1000.0
        monkeypatch.setattr(clock_mod.time, "time", lambda: self.wall)
        monkeypatch.setattr(clock_mod.time, "monotonic", lambda: self.wall)
        self.start()

    def start(self):
        self.eng = build(db=self.db, clock=clock_mod.MissionClock(speed=1.0), explainer=None, **self.kw)
        self.client = TestClient(create_app(self.eng, ticker=False))
        self.eng.tick()

    def restart(self, down=0.0):
        self.eng.store.close()  # nothing is saved on the way out, as in a crash
        self.wall += down
        self.start()

    def wait(self, seconds):
        self.wall += seconds
        self.eng.tick()

    def post(self, path, code=200, **body):
        r = self.client.post(path, json=body)
        assert r.status_code == code, r.text
        return r.json()

    def view(self, crew):
        v = self.client.get("/api/view", params={"crew": crew}).json()
        v.pop("restarted", None)
        return v

    def console(self):
        return self.client.get("/api/console").json()["reports"][0]


@pytest.fixture
def svc(tmp_path, monkeypatch):
    s = Service(tmp_path / "e.sqlite", monkeypatch)
    yield s
    s.eng.store.close()


def rescue(svc, *rescuers):
    svc.post("/api/trigger", 201, **trig())
    svc.wait(15)
    for i, crew in enumerate(rescuers):
        svc.post("/api/join-r2" if i else "/api/accept", crew=crew)


def test_restart_during_the_wait_keeps_the_countdown(svc):
    svc.post("/api/trigger", 201, **trig())
    svc.wait(5)
    svc.restart(down=4)
    assert svc.view("cmdr")["seconds_left"] == 6 and svc.view("eng")["screen"] == "idle"
    svc.wait(6)
    assert svc.view("eng")["screen"] == "alarm"


def test_wait_that_ran_out_while_down_rings_at_once(svc):
    svc.post("/api/trigger", 201, **trig())
    svc.restart(down=60)
    assert svc.view("eng")["screen"] == svc.view("sci")["screen"] == "alarm"
    assert svc.view("eng")["t"] == 60  # mission time ran on


def test_two_rescuers_return_to_the_same_steps_with_a_notice(svc):
    rescue(svc, "eng", "sci")
    svc.post("/api/observer", crew="eng", choice="no")
    for crew in ("eng", "eng", "sci", "sci"):
        svc.post("/api/next", crew=crew)
    before = {c: svc.view(c) for c in ("cmdr", "eng", "sci", "cmo")}
    assert before["eng"]["screen"] == before["sci"]["screen"] == "step"
    svc.restart()
    assert {c: svc.view(c) for c in before} == before
    raw = svc.client.get("/api/view", params={"crew": "eng"}).json()
    assert raw["restarted"] is True and raw["disclaimer"]
    svc.post("/api/next", crew="eng")
    svc.wait(61)
    assert "restarted" not in svc.client.get("/api/view", params={"crew": "eng"}).json()


def test_report_in_transit_still_arrives_on_time(svc):
    rescue(svc, "eng")
    svc.restart(down=ONE_WAY - 1)
    assert svc.console()["arrived"] is False
    svc.wait(1)
    assert svc.console()["arrived"] is True


def test_reply_in_transit_still_arrives_once(svc):
    rescue(svc, "eng")
    svc.wait(ONE_WAY)
    svc.post("/api/console/reply", report="gr-em-1", text="Advice.")
    svc.restart(down=ONE_WAY)
    svc.restart()
    assert [x["text"] for x in svc.client.get("/api/labels").json()] == ["Advice."]


def test_closure_notice_and_closed_state_survive(svc):
    rescue(svc, "eng")
    svc.wait(ONE_WAY)
    svc.post("/api/close", crew="eng", emergency="em-1", reason="recovered")
    svc.restart()
    assert svc.view("eng")["screen"] == "idle" and svc.console()["closure"] is None
    svc.wait(ONE_WAY)
    assert svc.console()["closure"]["reason"] == "recovered"


def test_emergency_numbers_are_not_reused(svc):
    rescue(svc, "eng")
    svc.post("/api/close", crew="eng", emergency="em-1", reason="recovered")
    svc.restart()
    assert svc.post("/api/trigger", 201, **trig())["emergency"] == "em-2"


def test_routed_real_protocol_survives(tmp_path, monkeypatch):
    s = Service(tmp_path / "e.sqlite", monkeypatch, protocol="microgravity-cpr", profile="mars_transit",
                records_path=REAL_RECORDS, routing=True)
    s.post("/api/trigger", 201, **trig("A"))
    s.wait(15)
    s.post("/api/accept", crew="B")
    s.post("/api/observer", crew="B", choice="yes")
    s.post("/api/intake", crew="B", intake=dict(responsive="yes", breathing="normal", main_problem="bleeding"))
    for _ in range(3):
        s.post("/api/next", crew="B")
    before = s.view("B")
    assert before["screen"] == "step" and before["route"]["protocol_id"] == "severe-bleeding"
    s.restart()
    assert s.view("B") == before
    s.eng.store.close()


def test_a_protocol_that_lost_its_approval_is_not_shown_after_a_restart(svc):
    rescue(svc, "eng")
    data = svc.eng.store.state().replace('"protocol_id": "stub-protocol"', '"protocol_id": "withdrawn"')
    svc.eng.store.put_state(data)
    svc.restart()
    e = svc.eng.emergencies["em-1"]
    assert e.protocol_id is None and svc.eng.steps_for(e, "eng") == []


@pytest.mark.parametrize("damage", ["garbage file", "garbage state", "other profile"])
def test_unreadable_state_starts_empty_keeps_the_file_and_says_so(svc, tmp_path, damage, caplog):
    rescue(svc, "eng")
    if damage == "garbage state":
        svc.eng.store.put_state('{"version": 1}')
    if damage == "other profile":
        svc.kw = {"profile": "stub-rover"}
    svc.eng.store.close()
    if damage == "garbage file":
        (tmp_path / "e.sqlite").write_bytes(b"not a database" * 100)
    svc.start()
    v = svc.view("eng")
    assert v["screen"] == "idle" and "could not be read" in v["state_error"]
    kept = list(tmp_path.glob("e.sqlite.unreadable-*"))
    assert len(kept) == 1 and kept[0].name in v["state_error"] and "could not be used" in caplog.text
    if damage != "garbage file":
        with sqlite3.connect(kept[0]) as db:
            assert db.execute("SELECT count(*) FROM events").fetchone()[0] > 0
    svc.post("/api/trigger", 201, **trig())
    assert "state_error" not in svc.view("eng")


def test_two_services_cannot_share_one_file(svc, monkeypatch):
    import app.store as store_mod
    real = store_mod.sqlite3.connect
    monkeypatch.setattr(store_mod.sqlite3, "connect", lambda p, **kw: real(p, timeout=0.05, **kw))
    with pytest.raises(StoreError, match="another emergency service"):
        build(db=svc.db, explainer=None)
    svc.post("/api/trigger", 201, **trig())  # the first one is unharmed


def test_demo_reset_clears_the_saved_state(tmp_path, monkeypatch):
    monkeypatch.setenv("SF_SIM", "1")
    s = Service(tmp_path / "e.sqlite", monkeypatch)
    rescue(s, "eng")
    s.post("/api/sim/reset")
    s.restart()
    assert s.view("eng")["screen"] == "idle" and s.eng.emergencies == {} and s.client.get("/api/labels").json() == []
    s.eng.store.close()


def test_memory_mode_saves_nothing(client, eng):
    client.post("/api/trigger", json=trig())
    assert eng.store.state() is None
