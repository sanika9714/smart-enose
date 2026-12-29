"""Pretend to be an E-Nose: post simulated readings to the API.

Lets you demo the dashboard without the ESP32. Readings come from the same
physics simulator the model is trained on (training/simulate.py), replayed in
fast-forward so you can watch fruit go from Fresh to Spoiled in minutes.

    cd backend
    python -m scripts.fake_device --key enk_... [--url http://localhost:8000]
        [--interval 5] [--speedup 3600] [--fruit Orange] [--count 0] [--seed N]
        [--offline-burst N]

Like the firmware, every reading carries a ``client_uid`` ("<boot id>-<sequence>")
so a retried upload is never stored twice. ``--offline-burst N`` first behaves as
if the Wi-Fi had been down for N readings: it queues them, then uploads the queue
through ``/ingest/batch`` (up to 100 per request) with each reading's ``age_s``, and
then carries on live.

Get a device key from the Devices page ("Add device"), or from the output of
``python -m app.cli seed-demo``. Only the standard library is used for HTTP.
"""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import time
import urllib.error
import urllib.request

import numpy as np

from app.ml.features import FRUITS
from training.simulate import simulate_session

PAYLOAD_KEYS = (
    "mq135_adc",
    "mq4_adc",
    "mq135_baseline_adc",
    "mq4_baseline_adc",
    "baseline_temperature_c",
    "baseline_humidity_pct",
    "temperature_c",
    "humidity_pct",
)
BATCH_MAX = 100  # the API accepts 1-100 readings per batch
MAX_AGE_S = 7 * 24 * 3600  # the API rejects readings older than this


def pick_session(rng: np.random.Generator, fruit: str) -> list[dict]:
    """A simulated room-temperature session of the requested fruit, starting Fresh."""
    for sid in range(10_000):
        rows = simulate_session(rng, sid)
        first = rows[0]
        if (
            first["fruit"] == fruit
            and 18 <= first["temperature_c"] <= 32
            and first["freshness"] == "Fresh"
        ):
            return rows
    raise SystemExit(f"Could not simulate a session for {fruit!r}")


class Simulation:
    """One fake device: a batch of fruit ageing in fast-forward, plus its counters."""

    def __init__(self, rng: np.random.Generator, fruit: str, step_h: float):
        self.rng, self.fruit, self.step_h = rng, fruit, step_h
        self.boot_id = secrets.token_hex(4)
        self.seq = 0
        self.started = time.monotonic()
        self.new_batch()

    def new_batch(self) -> None:
        self.rows = pick_session(self.rng, self.fruit)
        self.span_h = self.rows[-1]["hours"]
        self.sim_h = 0.0
        self.batch_pending = True  # the next reading tells the API new fruit went in

    def advance(self) -> None:
        self.sim_h += self.step_h
        if self.sim_h > self.span_h:
            print("Fruit has fully spoiled; starting a new batch.", flush=True)
            self.new_batch()

    def reading(self, age_s: int = 0) -> tuple[dict, dict]:
        """(request body, simulator row) for the current simulated moment."""
        row = min(self.rows, key=lambda r: abs(r["hours"] - self.sim_h))
        self.seq += 1
        body = {k: row[k] for k in PAYLOAD_KEYS}
        body.update(
            gas_trigger=bool(row["gas_trigger"]),
            fruit=row["fruit"],
            uptime_s=int(time.monotonic() - self.started),
            firmware_version="fake-device",
            age_s=age_s,
            client_uid=f"{self.boot_id}-{self.seq}",
            new_batch=self.batch_pending,
        )
        self.batch_pending = False
        return body, row


def post(url: str, key: str, body: dict, timeout: float = 30.0) -> tuple[int, dict | str]:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "X-Device-Key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw


def describe_422(detail) -> str:
    if isinstance(detail, dict) and isinstance(detail.get("detail"), list):
        return "; ".join(
            f"{'.'.join(str(p) for p in err.get('loc', [])[1:])}: {err.get('msg')}"
            for err in detail["detail"]
        )
    return str(detail)


def send(url: str, key: str, body: dict, interval: float) -> dict | None:
    """POST with retries on network errors. Exits on 401/403/422; None on other errors.

    Retrying is safe: the body carries client_uid(s), so the API drops repeats."""
    for attempt in range(1, 11):
        try:
            status, data = post(url, key, body)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            print(f"Cannot reach {url}: {getattr(e, 'reason', e)} (retrying)", file=sys.stderr)
            if attempt == 10:
                sys.exit("Giving up after 10 failed attempts.")
            time.sleep(max(interval, 1.0))
            continue
        if status == 401:
            sys.exit("401: the device key was rejected. Copy it again from the Devices page.")
        if status == 403:
            sys.exit("403: this device is disabled. Re-enable it on the Devices page.")
        if status == 422:
            sys.exit(f"422: the API rejected the reading: {describe_422(data)}")
        if status != 200 or not isinstance(data, dict):
            print(f"HTTP {status}: {data}", file=sys.stderr)
            return None
        return data
    return None


def show(n: int, sim_h: float, truth: str, verdict: dict, note: str = "") -> None:
    flags = " ALERT" if verdict.get("alert") else ""
    flags += " [recording]" if verdict.get("recording") else ""
    flags += " [duplicate]" if verdict.get("duplicate") else ""
    print(
        f"{n:>4}  {sim_h / 24:>7.1f} d  {truth:<8} {verdict['freshness']:<8} "
        f"{verdict['confidence']:>5.0%}  {verdict['shelf_life_days']:.1f} d{flags}{note}",
        flush=True,
    )


def upload_offline_queue(sim: Simulation, base: str, key: str, burst: int, interval: float):
    """Queue `burst` readings as if offline, then drain them through /ingest/batch."""
    if burst * interval > MAX_AGE_S:
        burst = int(MAX_AGE_S // interval)
        print(f"Capping the burst at {burst} readings (the API keeps at most 7 days of queue).")
    queue: list[tuple[dict, dict, float]] = []
    for i in range(burst):
        age_s = int(round((burst - 1 - i) * interval))  # oldest first, newest has age 0
        body, row = sim.reading(age_s)
        queue.append((body, row, sim.sim_h))
        sim.advance()
    print(f"Offline: queued {len(queue)} readings. Back online, uploading to {base}/ingest/batch")
    accepted = duplicates = 0
    for start in range(0, len(queue), BATCH_MAX):
        chunk = queue[start : start + BATCH_MAX]
        data = send(f"{base}/ingest/batch", key, {"readings": [b for b, _, _ in chunk]}, interval)
        if data is None:
            sys.exit("Batch upload failed.")
        accepted += data["accepted"]
        duplicates += data["duplicates"]
        _, row, sim_h = chunk[-1]
        show(start + len(chunk), sim_h, row["freshness"], data["latest"], " (newest in batch)")
    print(f"Batch upload done: {accepted} accepted, {duplicates} duplicates.", flush=True)
    return len(queue)


def main() -> None:
    ap = argparse.ArgumentParser(description="Post simulated E-Nose readings to the API.")
    ap.add_argument("--url", default="http://localhost:8000", help="API base URL")
    ap.add_argument("--key", required=True, help="device key (enk_...)")
    ap.add_argument("--interval", type=float, default=5.0, help="seconds between readings")
    ap.add_argument(
        "--speedup",
        type=float,
        default=3600.0,
        help="simulated seconds per real second (3600: one hour of ageing per second)",
    )
    ap.add_argument("--fruit", choices=FRUITS, default="Orange")
    ap.add_argument("--count", type=int, default=0, help="stop after N live readings (0 = run on)")
    ap.add_argument("--seed", type=int, default=None, help="random seed for the simulation")
    ap.add_argument(
        "--offline-burst",
        type=int,
        default=0,
        metavar="N",
        help="first queue N readings as if offline, then upload them via /ingest/batch",
    )
    a = ap.parse_args()
    if a.interval <= 0 or a.speedup <= 0 or a.offline_burst < 0:
        ap.error("--interval and --speedup must be positive; --offline-burst must be >= 0")

    base = a.url.rstrip("/")
    if not base.endswith("/api/v1"):
        base += "/api/v1"

    sim = Simulation(np.random.default_rng(a.seed), a.fruit, a.interval * a.speedup / 3600)
    print(
        f"Simulating {a.fruit} at ~{sim.rows[0]['temperature_c']:.0f} °C: "
        f"{sim.span_h / 24:.1f} days of ageing, {a.speedup:g}x speed, "
        f"a reading every {a.interval:g} s -> {base} (boot id {sim.boot_id})",
        flush=True,
    )
    print(
        f"{'#':>4}  {'sim time':>9}  {'truth':<8} {'verdict':<8} {'conf':>5}  shelf life",
        flush=True,
    )

    n = 0
    if a.offline_burst:
        n = upload_offline_queue(sim, base, a.key, a.offline_burst, a.interval)
    live = 0
    while True:
        body, row = sim.reading()
        data = send(f"{base}/ingest", a.key, body, a.interval)
        if data is not None:
            n += 1
            live += 1
            show(n, sim.sim_h, row["freshness"], data)
            if a.count and live >= a.count:
                break
        time.sleep(a.interval)
        sim.advance()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print()
