"""Offline queue support: age_s timestamps, idempotent client_uid, batch upload."""

from datetime import UTC, datetime, timedelta

from tests.conftest import payload

API = "/api/v1"


def _times(client, headers):
    items = client.get(f"{API}/readings", params={"limit": 500}, headers=headers).json()["items"]
    return sorted(datetime.fromisoformat(i["recorded_at"]) for i in items)


def test_age_s_backdates_reading(client, admin, device, sim_rows):
    body = payload(sim_rows["fresh"]) | {"age_s": 3600}
    assert client.post(f"{API}/ingest", json=body, headers=device["headers"]).status_code == 200
    (t,) = _times(client, admin)
    age = datetime.now(UTC) - t
    assert timedelta(minutes=59) < age < timedelta(minutes=61)


def test_repeated_client_uid_is_ignored(client, admin, device, sim_rows):
    body = payload(sim_rows["fresh"]) | {"client_uid": "boot1-1"}
    first = client.post(f"{API}/ingest", json=body, headers=device["headers"]).json()
    again = client.post(f"{API}/ingest", json=body, headers=device["headers"]).json()
    assert first["duplicate"] is False and again["duplicate"] is True
    assert again["freshness"] == first["freshness"]
    assert client.get(f"{API}/readings", headers=admin).json()["total"] == 1


def test_same_uid_on_another_device_is_separate(client, admin, device, sim_rows):
    other = client.post(f"{API}/devices", json={"name": "Chamber 2"}, headers=admin).json()
    body = payload(sim_rows["fresh"]) | {"client_uid": "boot1-1"}
    client.post(f"{API}/ingest", json=body, headers=device["headers"])
    r = client.post(f"{API}/ingest", json=body, headers={"X-Device-Key": other["api_key"]})
    assert r.json()["duplicate"] is False
    assert client.get(f"{API}/readings", headers=admin).json()["total"] == 2


def test_batch_upload_is_ordered_and_retry_safe(client, admin, device, sim_rows):
    readings = [
        payload(sim_rows["spoiled"] if i >= 3 else sim_rows["fresh"])
        | {"age_s": (6 - i) * 300, "client_uid": f"b-{i}"}
        for i in range(6)
    ]
    readings.reverse()  # arrival order must not matter
    r = client.post(f"{API}/ingest/batch", json={"readings": readings}, headers=device["headers"])
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["accepted"] == 6 and out["duplicates"] == 0
    assert out["latest"]["freshness"] == "Spoiled"  # newest reading is spoiled

    times = _times(client, admin)
    assert len(times) == 6 and times == sorted(times)
    assert timedelta(minutes=24) < times[-1] - times[0] < timedelta(minutes=26)

    retry = client.post(
        f"{API}/ingest/batch", json={"readings": readings}, headers=device["headers"]
    ).json()
    assert retry["accepted"] == 0 and retry["duplicates"] == 6
    assert client.get(f"{API}/readings", headers=admin).json()["total"] == 6

    dev = client.get(f"{API}/devices/{device['id']}", headers=admin).json()
    assert dev["online"] is True


def test_batch_limits(client, device, sim_rows):
    one = payload(sim_rows["fresh"])
    assert (
        client.post(
            f"{API}/ingest/batch", json={"readings": []}, headers=device["headers"]
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{API}/ingest/batch", json={"readings": [one] * 101}, headers=device["headers"]
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{API}/ingest/batch",
            json={"readings": [one | {"age_s": -1}]},
            headers=device["headers"],
        ).status_code
        == 422
    )


def test_queued_reading_joins_session_running_at_measurement(client, admin, device, sim_rows):
    s = client.post(
        f"{API}/sessions",
        headers=admin,
        json={"device_id": device["id"], "fruit": "Orange", "label": "Fresh"},
    ).json()
    # Measured an hour ago, before the session started: must not be labelled.
    old = payload(sim_rows["fresh"]) | {"age_s": 3600, "client_uid": "q-1"}
    new = payload(sim_rows["fresh"]) | {"client_uid": "q-2"}
    r = client.post(
        f"{API}/ingest/batch", json={"readings": [old, new]}, headers=device["headers"]
    ).json()
    assert r["latest"]["recording"] is True
    stopped = client.post(f"{API}/sessions/{s['id']}/stop", headers=admin).json()
    assert stopped["reading_count"] == 1
