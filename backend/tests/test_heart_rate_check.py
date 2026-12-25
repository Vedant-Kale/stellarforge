"""The webcam heart rate check through the habitat service, with a fake camera."""
import http.client
import json
import sys
import threading

import numpy as np
import pytest

from service import HabitatService, make_server
from spec2_helpers import FakeMonotonic, ROOT, build_loop, reading, record, replay

sys.path.insert(0, str(ROOT / "tools"))
from test_webcam_hr_spike import FPS, synthetic_clip  # noqa: E402

RECORDS = [record("A"), record("B")]


class Habitat:
    def __init__(self, path, capture, replays=()):
        self.real = FakeMonotonic()
        self.svc = HabitatService(path / "h.sqlite", list(replays), RECORDS, monotonic=self.real, detection=build_loop(RECORDS), capture=capture)
        self.httpd = make_server(self.svc, port=0, tick_interval=None)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def call(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1], timeout=10)
        conn.request(method, path, body=json.dumps(body) if body is not None else None)
        resp = conn.getresponse()
        out = resp.status, json.loads(resp.read())
        conn.close()
        return out


@pytest.fixture
def habitat(tmp_path):
    made = []

    def start(capture, **kw):
        made.append(Habitat(tmp_path, capture, **kw))
        return made[-1]
    yield start
    for h in made:
        h.httpd.shutdown()
        h.httpd.server_close()
        h.svc.close()


def raising(exc):
    def capture(seconds):
        raise exc
    return capture


def test_it_measures_20_seconds_and_stores_nothing(habitat):
    asked = []
    h = habitat(lambda s: asked.append(s) or (synthetic_clip(72.0), FPS))
    status, r = h.call("POST", "/heart_rate", {"crew": "A"})
    assert status == 200 and abs(r["value"] - 72) <= 3 and r["source"] == "camera" and 0 <= r["confidence"] <= 1
    assert asked == [20]
    assert h.svc.store.query("reading") == [] and h.svc.store.query("check") == []


@pytest.mark.parametrize("capture, says", [
    (raising(RuntimeError("no webcam found")), "no webcam found"),
    (raising(RuntimeError("no face found; face the camera in good light")), "no face found"),
    (lambda s: (np.ones((30, 3)), 30.0), "not seen long enough"),
])
def test_no_result_says_why_and_the_next_try_works(habitat, capture, says):
    h = habitat(capture)
    status, body = h.call("POST", "/heart_rate", {"crew": "A"})
    assert status == 503 and says in body["error"]
    h.svc._capture = lambda s: (synthetic_clip(72.0), FPS)
    assert h.call("POST", "/heart_rate", {"crew": "A"})[0] == 200


def test_an_unknown_person_does_not_start_the_camera(habitat):
    assert habitat(raising(AssertionError("camera started"))).call("POST", "/heart_rate", {"crew": "ghost"})[0] == 404


def test_the_service_goes_on_while_measuring_and_a_second_request_is_refused(habitat):
    started, finish = threading.Event(), threading.Event()

    def slow(seconds):
        started.set()
        assert finish.wait(10)
        return synthetic_clip(72.0), FPS
    h = habitat(slow, replays=[replay("A", [reading("A", "resting_heart_rate", 60, "bpm", 10)])])
    got, first = [], []
    h.svc.subscribe("ground", got.append)
    t = threading.Thread(target=lambda: first.append(h.call("POST", "/heart_rate", {"crew": "A"})))
    t.start()
    assert started.wait(5)
    status, body = h.call("POST", "/heart_rate", {"crew": "B"})
    assert status == 409 and "already measuring" in body["error"]
    h.real.advance(11)
    h.svc.tick()
    assert [m["type"] for m in got] == ["reading"]
    assert h.call("GET", "/clock")[0] == 200
    finish.set()
    t.join(10)
    assert first[0][0] == 200


@pytest.mark.parametrize("bpm", [35, 60, 200])
def test_a_saved_estimate_is_a_check_but_never_reaches_detection(habitat, bpm):
    h = habitat(None)
    got = []
    h.svc.subscribe("ground", got.append)
    r = {**reading("A", "heart_rate", bpm, "bpm", 0, source="camera")["payload"], "schema_version": "1.0.0", "confidence": 0.2}
    auto = h.svc.detection.detection.auto["A"]
    auto.extreme_since = 0  # an emergency is building up
    assert h.call("POST", "/check", {"id": "w", "crew": "A", "kind": "webcam", "readings": [r]})[0] == 200
    assert [c["readings"][0]["value"] for c in h.call("GET", "/checks/A?requester=A")[1]] == [bpm]
    assert got == [] and auto.extreme_since == 0 and h.svc.store.query("reading") == []


def test_a_camera_that_never_sees_a_face_turns_off(monkeypatch):
    cv2 = pytest.importorskip("cv2")
    from backend import webcam_hr

    class Dark:
        released = False

        def read(self):
            return True, np.zeros((120, 160, 3), np.uint8)

        def release(self):
            self.released = True

        def isOpened(self):
            return True

        def get(self, _):
            return 30.0
    cam = Dark()
    monkeypatch.setattr(cv2, "VideoCapture", lambda _: cam)
    with pytest.raises(RuntimeError, match="no face found"):
        webcam_hr._capture(0.2)
    assert cam.released
