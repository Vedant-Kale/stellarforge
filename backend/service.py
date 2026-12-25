"""Service: the "habitat network" (Spec 1 task 1.8).

Plays replay files on the Mission clock, accepts manual Readings, Triggers, Labels
and ground replies, pushes events to three windows (patient, rescuer, ground) and
holds all Crew records. Everything is stored in SQLite so a restart resumes.

Event messages pushed to windows: {"t": <mission seconds>, "type": <str>, "payload": <obj>}.
Replay events of type "reading" or "trigger" are checked against the Reading or
Trigger contract; their payload takes the replay file's schema_version if it has none.

Transport: Server-Sent Events over the Python standard library (no extra dependencies).
  GET  /events?window=patient|rescuer|ground   event stream
  GET  /clock                                  {"t", "speed", "label"}
  GET  /crew/<id>?requester=<id>[&emergency=1] crew record (others' only in emergency, logged)
  GET  /hot_summary/<crew>?requester=<id>[&emergency=1]  Spec 2 HotSummary (others' only in emergency, logged)
  POST /reading /trigger /label /ground_reply  JSON body
  GET  /checks/<crew>?requester=<id>           that person's own saved self-checks (nobody else's)
  POST /heart_rate {"crew": "A"}                20 s camera estimate, returned and not stored
  GET  /briefing/<crew>?requester=<id>         that person's own daily briefing
  POST /check                                  one self-check: its Readings and note, all or nothing
  POST /form /location                         Spec 2 provisional shapes (backend/crew_data.py)
  POST /clock/speed {"speed": 1|60}            POST /clock/skip
Browsers may call it only from the local app (ALLOWED_ORIGINS, or --allow-origin).

Run: python backend/service.py --db habitat.sqlite --replay replay/a.json --crew crew.json
"""
import argparse
import copy
import hashlib
import json
import logging
import queue
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "contracts"))
from mission_clock import MissionClock  # noqa: E402
from crew_data import PROVISIONAL, validate_provisional  # noqa: E402
from store import Store  # noqa: E402
from validate import validate  # noqa: E402

WINDOWS = ("patient", "rescuer", "ground")
CHECK_KINDS = ("stand-test", "post-eva", "webcam")
CAMERA_SECONDS = 20


class CameraError(Exception):
    """The camera check gave no result; the message is for the person in front of it."""


class CameraBusy(CameraError):
    pass


def _webcam(seconds):
    try:
        from backend.webcam_hr import _capture
        return _capture(seconds)
    except ImportError as exc:
        raise CameraError("the camera software (opencv-python) is not installed") from exc


MAX_NOTE_CHARS = 2000
# The local app: served by the emergency service, `npm run dev` and `vite preview`.
ALLOWED_ORIGINS = frozenset(f"http://{host}:{port}" for host in ("localhost", "127.0.0.1") for port in (8000, 5173, 4173))
EVENT_CONTRACTS = {"reading": "Reading", "trigger": "Trigger"}


class HabitatService:
    def __init__(self, db_path, replays, crew_records, monotonic=time.monotonic, detection=None, capture=_webcam):
        self._capture = capture  # seconds -> (mean skin R, G, B per frame, frames per second)
        self._camera = threading.Lock()
        self.detection = detection  # Spec 3 backend/detection.py; None runs without detection
        self._lock = threading.RLock()
        self._subscribers = {}  # token -> callback
        self._sub_changed = threading.Condition(self._lock)
        self._crew = {}
        for record in crew_records:
            validate("CrewRecord", record)
            if record["id"] in self._crew:
                raise ValueError(f"Duplicate crew record id {record['id']!r}")
            self._crew[record["id"]] = copy.deepcopy(record)

        self._queue = []
        for r_index, rp in enumerate(replays):
            validate("ReplayFile", rp)
            for e_index, event in enumerate(rp["events"]):
                payload = event["payload"]
                if event["type"] in EVENT_CONTRACTS:
                    payload = {"schema_version": rp["schema_version"], **payload}
                    validate(EVENT_CONTRACTS[event["type"]], payload)
                elif event["type"] in PROVISIONAL:  # Spec 2: form, location
                    payload = validate_provisional(event["type"], {"schema_version": rp["schema_version"], **payload})
                self._queue.append((event["t"], r_index, e_index, {"t": event["t"], "type": event["type"], "payload": payload}))
        self._queue.sort(key=lambda item: item[:3])
        fingerprint = hashlib.sha256(json.dumps(replays, sort_keys=True).encode("utf-8")).hexdigest()

        self.store = Store(db_path, check_same_thread=False)
        conn = self.store.conn
        with conn:
            conn.execute("CREATE TABLE IF NOT EXISTS service_state ("
                         "id INTEGER PRIMARY KEY CHECK (id = 1), fingerprint TEXT, delivered INTEGER, mission_t REAL, speed INTEGER)")
        row = conn.execute("SELECT fingerprint, delivered, mission_t, speed FROM service_state").fetchone()
        if row is None:
            with conn:
                conn.execute("INSERT INTO service_state VALUES (1, ?, 0, 0, 1)", (fingerprint,))
            row = (fingerprint, 0, 0.0, 1)
        if row[0] != fingerprint:
            self.store.close()
            raise ValueError("Stored state belongs to different replay files; use a new database to start fresh")
        self._delivered = row[1]
        self.clock = MissionClock(start=row[2], speed=row[3], monotonic=monotonic)
        self._relearn()

    def _relearn(self):
        """After a restart: give detection the stored history again, or it would call a person with a running drift
        normal. What it makes from it was pushed before the restart, so it is dropped here."""
        if self.detection is None:
            return
        history = [{"t": doc["t"], "type": kind, "payload": doc}
                   for kind in ("reading", *PROVISIONAL, "label") for doc in self.store.query(kind)]
        for message in sorted(history, key=lambda m: m["t"]):
            if message["type"] == "label":
                self._detected(self.detection.on_label, message["payload"])
            else:
                self._detected(self.detection.on_message, message)

    # ---- windows -------------------------------------------------------------
    def subscribe(self, window, callback):
        """Register a window callback for every pushed event. Returns an unsubscribe function."""
        if window not in WINDOWS:
            raise ValueError(f"window must be one of {WINDOWS}")
        token = object()
        with self._lock:
            self._subscribers[token] = callback
            self._sub_changed.notify_all()

        def unsubscribe():
            with self._lock:
                self._subscribers.pop(token, None)
        return unsubscribe

    def wait_for_subscribers(self, n, timeout=5):
        with self._lock:
            return self._sub_changed.wait_for(lambda: len(self._subscribers) >= n, timeout)

    def _push(self, message):
        for callback in list(self._subscribers.values()):
            try:
                callback(message)
            except Exception:  # one broken window must not stop the others
                pass

    def _push_and_detect(self, message):
        """Push an incoming event, then the Alerts, Triggers and Reading states detection makes from it."""
        pushed = message
        annotate = getattr(self.detection, "annotate", None)  # Spec 2: Trigger + HotSummary; form without its text
        if annotate is not None:
            try:
                pushed = annotate(message)
            except Exception:  # noqa: BLE001
                logging.getLogger(__name__).exception("annotate failed; pushing the message without free text")
                if message["type"] == "form":  # privacy fails closed: a form's answers never go to every window
                    pushed = {**message, "payload": {k: v for k, v in message["payload"].items() if k != "answers"}}
        self._push(pushed)  # detection below still gets the full message
        for out in self._detected(self.detection and self.detection.on_message, message):
            self._push(out)

    def _detected(self, hook, arg):
        """What a detection hook makes from arg. A detection bug must never stop the feed: log it, make nothing."""
        if hook is None:
            return []
        try:
            return list(hook(arg))
        except Exception:  # noqa: BLE001
            logging.getLogger(__name__).exception("detection failed; continuing without its output")
            return []

    # ---- state -----------------------------------------------------------------
    def _save_state(self, commit=True):
        self.store.conn.execute("UPDATE service_state SET delivered = ?, mission_t = ?, speed = ? WHERE id = 1",
                                (self._delivered, self.clock.now(), self.clock.speed))
        if commit:
            self.store.conn.commit()

    # ---- playing -----------------------------------------------------------------
    def tick(self):
        """Deliver every pending replay event whose time has come, in time order."""
        with self._lock:
            now = self.clock.now()
            start, due = self._delivered, []
            try:
                i = start
                while i < len(self._queue) and self._queue[i][0] <= now:
                    message = self._queue[i][3]
                    if message["type"] == "reading":
                        self.store.add("reading", message["payload"], commit=False)
                    elif message["type"] in PROVISIONAL:
                        self.store.add(message["type"], message["payload"], commit=False)
                    due.append(message)
                    i += 1
                self._delivered = i
                self._save_state(commit=False)
                self.store.conn.commit()  # stored readings and progress land together, once per tick
            except BaseException:
                self.store.conn.rollback()
                self._delivered = start
                raise
            for message in due:
                self._push_and_detect(message)

    def skip(self):
        with self._lock:
            target = self.clock.skip_to_next_event(item[0] for item in self._queue[self._delivered:])
            self._save_state()
            return target

    def clock_status(self):
        with self._lock:
            return {"t": self.clock.now(), "speed": self.clock.speed, "label": self.clock.label}

    def set_speed(self, speed):
        with self._lock:
            self.clock.set_speed(speed)
            self._save_state()

    # ---- manual inputs -------------------------------------------------------------
    def post_reading(self, doc):
        with self._lock:
            self.store.add("reading", doc)
            self._push_and_detect({"t": doc["t"], "type": "reading", "payload": doc})

    def post_check(self, doc):
        """Save one self-check. The service's Mission clock stamps it: the app may be showing a replay of another day.
        The app's check id makes a retry safe: the same check is stored once."""
        crew, kind, check_id = doc.get("crew"), doc.get("kind"), doc.get("id")
        readings, note = doc.get("readings"), doc.get("note")
        if crew not in self._crew:
            raise KeyError(crew)
        if kind not in CHECK_KINDS:
            raise ValueError(f"kind must be one of {CHECK_KINDS}")
        if not isinstance(check_id, str) or not check_id:
            raise ValueError("a check needs an id")
        if note is not None and (not isinstance(note, str) or len(note) > MAX_NOTE_CHARS):
            raise ValueError(f"note must be text of at most {MAX_NOTE_CHARS} characters")
        if not isinstance(readings, list) or not readings or not all(isinstance(r, dict) for r in readings):
            raise ValueError("a check needs readings")
        with self._lock:
            stored = next((c for c in self.store.query("check", crew=crew) if c["id"] == check_id), None)
            if stored:
                return stored
            t = self.clock.now()
            readings = [{**r, "t": t} for r in readings]
            for r in readings:
                validate("Reading", r)
            if any(r["crew"] != crew for r in readings):
                raise ValueError("every reading must belong to the person who did the check")
            check = {"id": check_id, "crew": crew, "kind": kind, "t": t, "readings": readings, **({"note": note} if note else {})}
            # A webcam estimate stays in the check. It is not validated, so it must neither raise an alert nor, by
            # looking normal, reset the "heart rate extreme" timer of a real emergency.
            measured = [] if kind == "webcam" else readings
            try:
                for r in measured:
                    self.store.add("reading", r, commit=False)
                self.store.add("check", check, commit=False)
                self.store.conn.commit()
            except BaseException:
                self.store.conn.rollback()
                raise
            for r in measured:  # the note stays private: only the Readings go to the windows
                self._push_and_detect({"t": t, "type": "reading", "payload": r})
            return check

    def measure_heart_rate(self, doc):
        """Estimate the heart rate with this computer's camera. Nothing is stored, and no video is kept.
        Runs outside the service lock: replays, alarms and other people's requests go on meanwhile."""
        crew = doc.get("crew")
        if crew not in self._crew:
            raise KeyError(crew)
        if not self._camera.acquire(blocking=False):
            raise CameraBusy("the camera is already measuring; wait until it finishes")
        try:
            from backend.webcam_hr import morning_check_reading
            rgb, fps = self._capture(CAMERA_SECONDS)
            return morning_check_reading(crew, self.clock.now(), rgb, fps)
        except RuntimeError as exc:  # no camera, no face
            raise CameraError(str(exc)) from exc
        except ValueError as exc:  # too few frames
            raise CameraError("your face was not seen long enough; sit still, facing the camera, and try again") from exc
        finally:
            self._camera.release()

    def checks(self, crew_id, requester):
        """A person's own saved checks, oldest first."""
        with self._lock:
            if crew_id not in self._crew:
                raise KeyError(crew_id)
            if requester != crew_id:
                raise PermissionError("Saved checks open only for the person who did them")
            return self.store.query("check", crew=crew_id)

    def briefing(self, crew_id, requester):
        """The daily briefing in words, for that person only. No lines: nothing has been compared yet."""
        with self._lock:
            if crew_id not in self._crew:
                raise KeyError(crew_id)
            if requester != crew_id:
                raise PermissionError("A briefing opens only for the person it is about")
            return {"t": self.clock.now(), "lines": self.detection.briefing(crew_id) if self.detection else []}

    def post_trigger(self, doc):
        with self._lock:
            validate("Trigger", doc)
            self._push_and_detect({"t": doc["t"], "type": "trigger", "payload": doc})

    def post_form(self, doc):
        """Spec 2: post-EVA form, meal or crew note (provisional CrewForm)."""
        self._post_provisional("form", doc)

    def post_location(self, doc):
        """Spec 2: a crew member moved to another cabin (provisional CrewLocation)."""
        self._post_provisional("location", doc)

    def _post_provisional(self, kind, doc):
        with self._lock:
            validate_provisional(kind, doc)
            self.store.add(kind, doc)
            self._push_and_detect({"t": doc["t"], "type": kind, "payload": doc})

    def hot_summary(self, crew_id, requester, emergency=False):
        """Spec 2 HotSummary with its free text: own always; another person's only in emergency mode, logged
        like a crew record (KeyError if unknown or no daily loop)."""
        with self._lock:
            if crew_id not in self._crew or not hasattr(self.detection, "hot_summary"):
                raise KeyError(crew_id)
            if requester != crew_id:
                if not emergency:
                    raise PermissionError("Another crew member's HotSummary opens only in emergency mode")
                self.store.add("access_log", {"crew": crew_id, "t": self.clock.now(), "opened_by": requester,
                                              "emergency": True, "what": "hot_summary"})
            return self.detection.hot_summary(crew_id)

    def post_label(self, doc):
        with self._lock:
            self.store.add("label", doc)
            for out in self._detected(self.detection and self.detection.on_label, doc):
                self._push(out)

    def post_ground_reply(self, report):
        """Store a ground report that carries a reply, and store the reply as a Label."""
        with self._lock:
            validate("GroundReport", report)
            if "reply" not in report or "reply_t" not in report:
                raise ValueError("A ground reply needs reply and reply_t")
            try:  # report and its Label are stored together or not at all
                self.store.add("ground_report", report, commit=False)
                self.store.add("label", {"crew": report["crew"], "t": report["reply_t"], "kind": "ground_reply",
                                         "report": report}, commit=False)
                self.store.conn.commit()
            except BaseException:
                self.store.conn.rollback()
                raise
            self._push({"t": report["reply_t"], "type": "ground_reply", "payload": report})

    # ---- crew records -------------------------------------------------------------
    def crew_ids(self):
        return list(self._crew)

    def open_crew_record(self, crew_id, requester, emergency=False):
        """Own record always; another person's only in emergency mode, and every such opening is logged."""
        with self._lock:
            record = self._crew[crew_id]
            if requester != crew_id:
                if not emergency:
                    raise PermissionError("Another crew member's record opens only in emergency mode")
                self.store.add("access_log", {"crew": crew_id, "t": self.clock.now(), "opened_by": requester, "emergency": True})
            return copy.deepcopy(record)

    def close(self):
        """Save state and close the database. Safe to call more than once."""
        with self._lock:
            if getattr(self, "_closed", False):
                return
            self._save_state()
            self.store.close()
            self._closed = True


# ---- HTTP + SSE ---------------------------------------------------------------------

class _Server(ThreadingHTTPServer):
    daemon_threads = True

    def shutdown(self):
        self.stopping.set()
        super().shutdown()


class _Handler(BaseHTTPRequestHandler):
    server_version = "StellarForgeHabitat/1"

    def log_message(self, *args):
        pass

    def _send(self, status, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else b""
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _cors(self):
        if origin := self.headers.get("Origin"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _refused(self):
        """Health data: answer programs on this computer and the local app, never another website. The Host check
        stops a website that points its own name at this computer. Returns True when the request was refused."""
        origin, host = self.headers.get("Origin"), (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host in ("localhost", "127.0.0.1", "") and (origin is None or origin in self.server.allowed_origins):
            return False
        self.close_connection = True  # the body, if any, is not read
        data = json.dumps({"error": "this origin may not use the habitat service"}).encode("utf-8")
        self.send_response(403)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        return True

    def _guarded(self, action):
        try:
            self._send(200, action())
        except PermissionError as exc:
            self._send(403, {"error": str(exc)})
        except KeyError as exc:
            self._send(404, {"error": f"not found: {exc}"})
        except CameraError as exc:
            self._send(409 if isinstance(exc, CameraBusy) else 503, {"error": str(exc)})
        except ValueError as exc:  # includes ContractError and bad JSON
            self._send(400, {"error": str(exc)})

    def do_OPTIONS(self):
        if self._refused():
            return
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self._refused():
            return
        url = urlparse(self.path)
        query = parse_qs(url.query)
        svc = self.server.service
        if url.path == "/events":
            return self._stream(query.get("window", [""])[0])
        if url.path == "/clock":
            return self._send(200, svc.clock_status())
        if url.path.startswith("/crew/"):
            crew_id = url.path[len("/crew/"):]
            requester = query.get("requester", [""])[0]
            emergency = query.get("emergency", ["0"])[0] in ("1", "true")
            return self._guarded(lambda: svc.open_crew_record(crew_id, requester, emergency))
        if url.path.startswith("/checks/"):
            requester = query.get("requester", [""])[0]
            return self._guarded(lambda: svc.checks(url.path[len("/checks/"):], requester))
        if url.path.startswith("/briefing/"):
            requester = query.get("requester", [""])[0]
            return self._guarded(lambda: svc.briefing(url.path[len("/briefing/"):], requester))
        if url.path.startswith("/hot_summary/"):
            crew_id = url.path[len("/hot_summary/"):]
            requester = query.get("requester", [""])[0]
            emergency = query.get("emergency", ["0"])[0] in ("1", "true")
            return self._guarded(lambda: svc.hot_summary(crew_id, requester, emergency))
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self._refused():
            return
        svc = self.server.service
        routes = {
            "/reading": svc.post_reading, "/check": svc.post_check, "/heart_rate": svc.measure_heart_rate, "/trigger": svc.post_trigger, "/label": svc.post_label,
            "/ground_reply": svc.post_ground_reply, "/form": svc.post_form, "/location": svc.post_location,
            "/clock/speed": lambda body: svc.set_speed(body.get("speed")),
            "/clock/skip": lambda body: {"t": svc.skip()},
        }
        path = urlparse(self.path).path
        if path not in routes:
            return self._send(404, {"error": "not found"})
        def action():
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length > 0 else b""
            body = json.loads(raw) if raw else {}
            if not isinstance(body, dict):
                raise ValueError("JSON body must be an object")
            return routes[path](body) or {"ok": True}
        self._guarded(action)

    def _stream(self, window):
        if window not in WINDOWS:
            return self._send(400, {"error": f"window must be one of {WINDOWS}"})
        inbox = queue.Queue()
        unsubscribe = self.server.service.subscribe(window, inbox.put)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self._cors()
        self.end_headers()
        try:
            while not self.server.stopping.is_set():
                try:
                    message = inbox.get(timeout=0.5)
                    self.wfile.write(f"data: {json.dumps(message)}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            unsubscribe()


def make_server(service, port=8765, tick_interval=0.1, allowed_origins=ALLOWED_ORIGINS):
    """HTTP server on 127.0.0.1 only. With tick_interval set, a background thread plays the replays."""
    httpd = _Server(("127.0.0.1", port), _Handler)
    httpd.service = service
    httpd.allowed_origins = frozenset(allowed_origins)
    httpd.stopping = threading.Event()
    if tick_interval:
        def ticker():
            while not httpd.stopping.wait(tick_interval):
                service.tick()
        threading.Thread(target=ticker, daemon=True).start()
    return httpd


def main(argv=None):
    parser = argparse.ArgumentParser(description="StellarForge habitat network service")
    parser.add_argument("--db", required=True)
    parser.add_argument("--replay", action="append", default=[], help="ReplayFile JSON (repeatable)")
    parser.add_argument("--crew", action="append", default=[], help="JSON file: one CrewRecord or a list (repeatable)")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--allow-origin", action="append", default=[],
                        help="another address the app is served from, e.g. http://localhost:3000 (repeatable)")
    args = parser.parse_args(argv)
    load = lambda p: json.loads(Path(p).read_text(encoding="utf-8"))
    crew = []
    for path in args.crew:
        doc = load(path)
        crew.extend(doc if isinstance(doc, list) else [doc])
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from backend.daily_loop import build_loop  # Spec 3 detection wrapped by the Spec 2 daily loop
    service = HabitatService(args.db, [load(p) for p in args.replay], crew, detection=build_loop(crew))
    httpd = make_server(service, port=args.port, allowed_origins=ALLOWED_ORIGINS | set(args.allow_origin))
    print(f"Habitat network on http://127.0.0.1:{httpd.server_address[1]} ({service.clock.label})")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.shutdown()
        httpd.server_close()
        service.close()


if __name__ == "__main__":
    main()
