"""Saved self-checks (stand test, post-EVA) and who may talk to the habitat service. Through its HTTP interface."""
import http.client
import json
import threading

import pytest

from service import HabitatService, make_server
from test_service import FakeMonotonic, crew_records, example, reading, replay

APP = "http://localhost:8000"


class Habitat:
    def __init__(self, path):
        self.path, self.clock = path, FakeMonotonic()
        self.start()

    def start(self):
        self.svc = HabitatService(self.path, [replay("A", [{"t": 0, "type": "reading", "payload": reading("A", 0)}])],
                                  crew_records(), monotonic=self.clock)
        self.httpd = make_server(self.svc, port=0, tick_interval=None)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.svc.tick()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.svc.close()

    def call(self, method, path, body=None, origin=APP, host=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        headers = {"Content-Type": "application/json"} | ({"Origin": origin} if origin else {}) | ({"Host": host} if host else {})
        conn.request(method, path, body=json.dumps(body) if body is not None else None, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        conn.close()
        self.headers = dict(resp.getheaders())
        return resp.status, (json.loads(data) if data else None)


@pytest.fixture
def habitat(tmp_path):
    h = Habitat(tmp_path / "habitat.sqlite")
    yield h
    h.stop()


def check(crew="A", check_id="c-1", kind="stand-test", **kw):
    readings = [example("Reading", crew=crew, indicator=i, value=v, t=259200, source="manual")
                for i, v in (("resting_heart_rate", 60), ("standing_heart_rate", 80))]
    return {"id": check_id, "crew": crew, "kind": kind, "readings": readings} | kw


def test_a_check_survives_a_restart_stamped_by_the_mission_clock(habitat):
    habitat.clock.advance(100)
    status, saved = habitat.call("POST", "/check", check(kind="post-eva", note="Left glove tight."))
    assert status == 200 and saved["t"] == 100 and {r["t"] for r in saved["readings"]} == {100}
    habitat.stop()
    habitat.start()
    assert habitat.call("GET", "/checks/A?requester=A") == (200, [saved])
    assert len(habitat.svc.store.query("reading", crew="A", indicator="standing_heart_rate")) == 1


def test_saving_again_after_a_lost_answer_stores_it_once(habitat):
    first = habitat.call("POST", "/check", check())
    habitat.clock.advance(5)
    assert habitat.call("POST", "/check", check()) == first
    assert len(habitat.svc.store.query("check")) == 1


def test_only_the_person_reads_their_own_checks(habitat):
    habitat.call("POST", "/check", check())
    assert habitat.call("GET", "/checks/A?requester=B")[0] == 403
    assert habitat.call("GET", "/checks/A")[0] == 403
    assert habitat.call("GET", "/checks/B?requester=B") == (200, [])
    assert habitat.call("GET", "/checks/ghost?requester=ghost")[0] == 404


def test_replayed_sensor_data_is_not_a_check(habitat):
    assert habitat.svc.store.query("reading", crew="A") and habitat.call("GET", "/checks/A?requester=A") == (200, [])


def test_windows_get_the_readings_but_never_the_note(habitat):
    got = []
    habitat.svc.subscribe("ground", got.append)
    habitat.call("POST", "/check", check(kind="post-eva", note="Private words."))
    assert [m["type"] for m in got].count("reading") == 2 and "Private words." not in json.dumps(got)


@pytest.mark.parametrize("bad, status", [
    ({"crew": "ghost"}, 404), ({"kind": "horoscope"}, 400), ({"id": ""}, 400), ({"readings": []}, 400), ({"readings": ["x"]}, 400),
    ({"readings": [{"crew": "A"}]}, 400), ({"readings": check("B")["readings"]}, 400), ({"note": "x" * 2001}, 400),
])
def test_a_bad_check_is_refused_and_nothing_is_stored(habitat, bad, status):
    before = len(habitat.svc.store.query("reading"))
    assert habitat.call("POST", "/check", check() | bad)[0] == status
    assert habitat.svc.store.query("check") == [] and len(habitat.svc.store.query("reading")) == before


def test_a_failed_write_stores_nothing(habitat, monkeypatch):
    before = len(habitat.svc.store.query("reading"))
    real = habitat.svc.store.add
    monkeypatch.setattr(habitat.svc.store, "add", lambda kind, doc, commit=True: (_ for _ in ()).throw(ValueError("disk full"))
                        if kind == "check" else real(kind, doc, commit=commit))
    assert habitat.call("POST", "/check", check())[0] == 400
    assert len(habitat.svc.store.query("reading")) == before


@pytest.mark.parametrize("origin", ["http://localhost:8000", "http://127.0.0.1:5173", "http://localhost:4173"])
def test_the_local_app_may_call(habitat, origin):
    assert habitat.call("GET", "/clock", origin=origin)[0] == 200
    assert habitat.headers["Access-Control-Allow-Origin"] == origin
    assert habitat.call("OPTIONS", "/check", origin=origin)[0] == 204


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost.evil.example:8000", "http://localhost:9999"])
def test_other_websites_may_not(habitat, origin):
    for method, path, body in (("GET", "/checks/A?requester=A", None), ("GET", "/events?window=ground", None),
                               ("OPTIONS", "/check", None), ("POST", "/check", check())):
        assert habitat.call(method, path, body, origin=origin)[0] == 403
        assert "Access-Control-Allow-Origin" not in habitat.headers
    assert habitat.svc.store.query("check") == []


def test_a_website_pointing_its_name_at_this_computer_may_not(habitat):
    assert habitat.call("GET", "/checks/A?requester=A", origin=None, host=f"evil.example:{habitat.port}")[0] == 403


def test_programs_on_this_computer_still_can(habitat):
    assert habitat.call("GET", "/clock", origin=None)[0] == 200
