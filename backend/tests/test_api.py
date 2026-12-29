import csv
import io
from pathlib import Path

from tests.conftest import PASSWORD, payload

API = "/api/v1"


# ---------- auth & users ----------


def test_health(client):
    body = client.get(f"{API}/health").json()
    assert body["database"] is True and body["model_version"]


def test_login_and_me(client, admin):
    me = client.get(f"{API}/auth/me", headers=admin).json()
    assert me["email"] == "admin@example.com" and me["role"] == "admin"


def test_wrong_password_and_rate_limit(client):
    bad = {"email": "admin@example.com", "password": "nope"}
    for _ in range(10):
        assert client.post(f"{API}/auth/login", json=bad).status_code == 401
    assert client.post(f"{API}/auth/login", json=bad).status_code == 429


def test_endpoints_need_login(client):
    for path in ("/auth/me", "/devices", "/readings", "/alerts", "/overview", "/model"):
        assert client.get(API + path).status_code == 401, path


def test_viewer_cannot_manage(client, viewer):
    assert client.get(f"{API}/users", headers=viewer).status_code == 403
    assert client.post(f"{API}/devices", json={"name": "x"}, headers=viewer).status_code == 403


def test_admin_creates_user_and_rejects_duplicates(client, admin):
    new = {"email": "New@Example.com", "name": "New", "password": "longenough1"}
    r = client.post(f"{API}/users", json=new, headers=admin)
    assert r.status_code == 201 and r.json()["email"] == "new@example.com"
    assert client.post(f"{API}/users", json=new, headers=admin).status_code == 409
    login = client.post(
        f"{API}/auth/login", json={"email": "new@example.com", "password": "longenough1"}
    )
    assert login.status_code == 200


def test_admin_cannot_demote_self(client, admin):
    me = client.get(f"{API}/auth/me", headers=admin).json()
    r = client.patch(f"{API}/users/{me['id']}", json={"role": "viewer"}, headers=admin)
    assert r.status_code == 400


def test_deactivated_user_is_locked_out(client, admin, viewer):
    users = client.get(f"{API}/users", headers=admin).json()
    vid = next(u["id"] for u in users if u["role"] == "viewer")
    client.patch(f"{API}/users/{vid}", json={"is_active": False}, headers=admin)
    assert client.get(f"{API}/auth/me", headers=viewer).status_code == 401


def test_change_password(client, viewer):
    r = client.post(
        f"{API}/auth/change-password",
        headers=viewer,
        json={"current_password": PASSWORD, "new_password": "brand-new-pass"},
    )
    assert r.status_code == 204
    assert (
        client.post(
            f"{API}/auth/login", json={"email": "viewer@example.com", "password": "brand-new-pass"}
        ).status_code
        == 200
    )


# ---------- devices & ingest ----------


def test_ingest_requires_valid_key(client, sim_rows):
    body = payload(sim_rows["fresh"])
    assert client.post(f"{API}/ingest", json=body).status_code == 401
    r = client.post(f"{API}/ingest", json=body, headers={"X-Device-Key": "enk_wrong"})
    assert r.status_code == 401


def test_ingest_fresh_vs_spoiled(client, admin, device, sim_rows):
    r = client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
    assert r.status_code == 200, r.text
    assert r.json()["freshness"] == "Fresh" and r.json()["shelf_life_days"] > 0

    for _ in range(5):  # enough readings that smoothing settles on the new state
        r = client.post(
            f"{API}/ingest", json=payload(sim_rows["spoiled"]), headers=device["headers"]
        )
    assert r.json()["freshness"] == "Spoiled" and r.json()["shelf_life_days"] == 0

    dev = client.get(f"{API}/devices/{device['id']}", headers=admin).json()
    assert dev["online"] is True


def test_rotated_key_replaces_old(client, admin, device, sim_rows):
    r = client.post(f"{API}/devices/{device['id']}/rotate-key", headers=admin)
    new_key = r.json()["api_key"]
    body = payload(sim_rows["fresh"])
    assert client.post(f"{API}/ingest", json=body, headers=device["headers"]).status_code == 401
    assert (
        client.post(f"{API}/ingest", json=body, headers={"X-Device-Key": new_key}).status_code
        == 200
    )


def test_disabled_device_is_rejected(client, admin, device, sim_rows):
    client.patch(f"{API}/devices/{device['id']}", json={"is_active": False}, headers=admin)
    r = client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
    assert r.status_code == 403


def test_ingest_validates_ranges(client, device, sim_rows):
    body = payload(sim_rows["fresh"]) | {"mq135_adc": 5000}
    assert client.post(f"{API}/ingest", json=body, headers=device["headers"]).status_code == 422
    body = payload(sim_rows["fresh"]) | {"humidity_pct": 140}
    assert client.post(f"{API}/ingest", json=body, headers=device["headers"]).status_code == 422


def test_manual_predict_does_not_store(client, viewer, sim_rows):
    r = client.post(f"{API}/predict", json=payload(sim_rows["spoiled"]), headers=viewer)
    assert r.status_code == 200
    v = r.json()
    assert v["freshness"] == "Spoiled"
    assert abs(sum(v["probabilities"].values()) - 1) < 1e-3
    assert client.get(f"{API}/readings", headers=viewer).json()["total"] == 0


def test_delete_device_removes_its_readings(client, admin, device, sim_rows):
    client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
    assert client.delete(f"{API}/devices/{device['id']}", headers=admin).status_code == 204
    assert client.get(f"{API}/readings", headers=admin).json()["total"] == 0


# ---------- alerts ----------


def test_spoiled_alert_raised_once_then_acknowledged(client, admin, device, sim_rows):
    for _ in range(8):
        client.post(f"{API}/ingest", json=payload(sim_rows["spoiled"]), headers=device["headers"])
    alerts = client.get(f"{API}/alerts", headers=admin).json()
    spoiled = [a for a in alerts if a["kind"] == "spoiled"]
    assert len(spoiled) == 1 and spoiled[0]["severity"] == "critical"

    r = client.post(f"{API}/alerts/{spoiled[0]['id']}/acknowledge", headers=admin)
    assert r.json()["acknowledged_at"] is not None
    assert all(a["kind"] != "spoiled" for a in client.get(f"{API}/alerts", headers=admin).json())


def test_rail_alerts_need_consecutive_readings(client, admin, device, sim_rows):
    def kinds():
        return [a["kind"] for a in client.get(f"{API}/alerts", headers=admin).json()]

    maxed = payload(sim_rows["fresh"]) | {"mq4_adc": 4095}
    for _ in range(2):  # a brief spike at the rail is not a fault
        client.post(f"{API}/ingest", json=maxed, headers=device["headers"])
    assert "sensor_saturated" not in kinds()
    client.post(f"{API}/ingest", json=maxed, headers=device["headers"])
    assert kinds().count("sensor_saturated") == 1

    dead = payload(sim_rows["fresh"]) | {"mq135_adc": 0}
    for _ in range(3):
        client.post(f"{API}/ingest", json=dead, headers=device["headers"])
    assert kinds().count("sensor_fault") == 1


def test_ppm_estimate_capped_at_datasheet_range(client, admin, device, sim_rows):
    body = payload(sim_rows["fresh"]) | {"mq135_adc": 4095, "mq4_adc": 4095}
    client.post(f"{API}/ingest", json=body, headers=device["headers"])
    r = client.get(f"{API}/readings", headers=admin).json()["items"][0]
    assert r["mq135_ppm"] <= 1000 and r["mq4_ppm"] <= 10000


def test_forged_forwarded_for_does_not_bypass_rate_limit(client):
    bad = {"email": "admin@example.com", "password": "nope"}
    codes = [
        client.post(
            f"{API}/auth/login", json=bad, headers={"X-Forwarded-For": f"10.0.0.{i}"}
        ).status_code
        for i in range(12)
    ]
    assert codes[-1] == 429


# ---------- data collection & export ----------


def test_session_labels_readings_and_export_feeds_training(
    client, admin, device, sim_rows, tmp_path: Path
):
    from training.train import load_real

    s = client.post(
        f"{API}/sessions",
        headers=admin,
        json={"device_id": device["id"], "fruit": "Orange", "label": "Fresh"},
    ).json()
    assert (
        client.post(
            f"{API}/sessions",
            headers=admin,
            json={"device_id": device["id"], "fruit": "Orange", "label": "Fresh"},
        ).status_code
        == 409
    )

    for _ in range(3):
        r = client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
        assert r.json()["recording"] is True
    stopped = client.post(f"{API}/sessions/{s['id']}/stop", headers=admin).json()
    assert stopped["reading_count"] == 3 and stopped["ended_at"]

    r = client.post(f"{API}/ingest", json=payload(sim_rows["fresh"]), headers=device["headers"])
    assert r.json()["recording"] is False

    csv_text = client.get(
        f"{API}/readings/export.csv", params={"session_id": s["id"]}, headers=admin
    ).text
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    assert len(rows) == 3 and all(r["freshness"] == "Fresh" for r in rows)

    path = tmp_path / "export.csv"
    path.write_text(csv_text)
    real = load_real([path])
    assert real is not None and len(real["freshness"]) == 3


# ---------- reading queries & analytics ----------


def test_readings_overview_and_analytics(client, viewer, device, sim_rows):
    for key in ("fresh", "fresh", "spoiled"):
        client.post(f"{API}/ingest", json=payload(sim_rows[key]), headers=device["headers"])

    page = client.get(f"{API}/readings", params={"limit": 2}, headers=viewer).json()
    assert page["total"] == 3 and len(page["items"]) == 2
    assert page["items"][0]["prediction"]["model_version"]

    ov = client.get(f"{API}/overview", headers=viewer).json()
    assert ov["devices_total"] == 1 and ov["devices_online"] == 1 and ov["readings_today"] == 3
    assert ov["latest"][0]["reading"] is not None and ov["latest"][0]["advice"]

    summary = client.get(f"{API}/analytics/summary", headers=viewer).json()
    assert summary["total"] == 3
    assert sum(c["count"] for c in summary["by_class"].values()) == 3

    series = client.get(f"{API}/analytics/timeseries", headers=viewer).json()
    assert sum(b["fresh"] + b["medium"] + b["spoiled"] for b in series) == 3


def test_model_card(client, viewer):
    card = client.get(f"{API}/model", headers=viewer).json()
    assert card["labels"] == ["Fresh", "Medium", "Spoiled"]
    assert "macro_f1" in card["test_metrics"]
