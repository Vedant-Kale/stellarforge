"""The daily briefing through the habitat service: one person's own, honest when nothing or something sudden happened."""
import http.client
import json
import re
import threading

import pytest

from service import HabitatService, make_server
from spec2_helpers import DAY, FakeMonotonic, build_loop, play, reading, record, replay

NORMAL = ["Within your normal: resting heart rate."]


def heart(values, crew="A"):
    return replay(crew, [reading(crew, "resting_heart_rate", v, "bpm", (i + 1) * DAY) for i, v in enumerate(values)])


STEADY = [60, 61, 59, 60, 61, 59, 60, 61, 59, 60]


def lines(svc, crew="A"):
    return svc.briefing(crew, crew)["lines"]


@pytest.fixture
def two(tmp_path):
    svc, _ = play(tmp_path, [heart(STEADY)], [record("A"), record("B")])
    yield svc
    svc.close()


def test_a_normal_week_says_so_with_its_time(two):
    assert two.briefing("A", "A") == {"t": len(STEADY) * DAY + 1, "lines": NORMAL}


def test_a_person_with_no_readings_is_not_called_normal(two):
    assert lines(two, "B") == []


def test_over_http_only_the_person_reads_it(two):
    httpd = make_server(two, port=0, tick_interval=None)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def get(path):
        conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=5)
        conn.request("GET", path)
        resp = conn.getresponse()
        body = json.loads(resp.read())
        conn.close()
        return resp.status, body
    try:
        assert get("/briefing/A?requester=A")[1]["lines"] == NORMAL
        assert get("/briefing/A?requester=B")[0] == 403
        assert get("/briefing/A")[0] == 403
        assert get("/briefing/ghost?requester=ghost")[0] == 404
    finally:
        httpd.shutdown()
        httpd.server_close()


def test_a_sudden_change_is_never_called_normal(tmp_path):
    svc, _ = play(tmp_path, [heart(STEADY + [95])])
    assert "resting heart rate outside your normal range" in lines(svc) and NORMAL[0] not in lines(svc)
    svc.close()


def test_a_drift_and_its_alerts_survive_a_restart(tmp_path):
    rp = heart(STEADY + [68] * 12)
    svc, first = play(tmp_path, [rp])
    before = lines(svc)
    assert any(re.fullmatch(r"resting heart rate \+\d+ bpm over \d+ days", line) for line in before)
    assert [m for m in first if m["type"] == "alert"]
    svc.close()
    again = HabitatService(tmp_path / "habitat.sqlite", [rp], [record("A")], monotonic=FakeMonotonic(), detection=build_loop([record("A")]))
    got = []
    again.subscribe("ground", got.append)
    again.tick()
    assert lines(again) == before
    assert got == []  # nothing from before the restart is announced a second time
    again.close()


def test_without_detection_there_is_nothing_to_say(tmp_path):
    svc = HabitatService(tmp_path / "habitat.sqlite", [], [record("A")])
    assert lines(svc) == []
    svc.close()
