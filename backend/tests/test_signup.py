"""Self sign-up in its three modes."""

import pytest

from app.api import auth as auth_api
from app.core.config import get_settings

API = "/api/v1"
NEW = {"email": "New.Person@Example.com", "name": "New Person", "password": "long-enough-1"}


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    auth_api._signups.clear()
    yield


def mode(monkeypatch, value):
    monkeypatch.setattr(get_settings(), "signup_mode", value)


def test_config_reports_mode(client, monkeypatch):
    mode(monkeypatch, "approval")
    assert client.get(f"{API}/auth/config").json() == {"signup": "approval"}


def test_open_signup_signs_in_as_viewer(client, monkeypatch):
    mode(monkeypatch, "open")
    r = client.post(f"{API}/auth/signup", json=NEW | {"role": "admin"})  # role is ignored
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["pending_approval"] is False and body["access_token"]
    assert body["user"]["role"] == "viewer" and body["user"]["email"] == "new.person@example.com"
    me = client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200
    login = client.post(
        f"{API}/auth/login", json={"email": NEW["email"], "password": NEW["password"]}
    )
    assert login.status_code == 200
    # Viewers still can't manage the system.
    assert (
        client.get(
            f"{API}/users", headers={"Authorization": f"Bearer {body['access_token']}"}
        ).status_code
        == 403
    )


def test_approval_signup_waits_for_admin(client, admin, monkeypatch):
    mode(monkeypatch, "approval")
    body = client.post(f"{API}/auth/signup", json=NEW).json()
    assert body["pending_approval"] is True and body["access_token"] is None
    creds = {"email": NEW["email"], "password": NEW["password"]}
    r = client.post(f"{API}/auth/login", json=creds)
    assert r.status_code == 403 and "approve" in r.json()["detail"]

    users = client.get(f"{API}/users", headers=admin).json()
    pending = next(u for u in users if u["email"] == "new.person@example.com")
    assert pending["is_approved"] is False
    client.patch(f"{API}/users/{pending['id']}", json={"is_approved": True}, headers=admin)
    assert client.post(f"{API}/auth/login", json=creds).status_code == 200


def test_closed_signup(client, monkeypatch):
    mode(monkeypatch, "closed")
    assert client.post(f"{API}/auth/signup", json=NEW).status_code == 403


def test_signup_rejects_duplicates_and_weak_passwords(client, monkeypatch):
    mode(monkeypatch, "open")
    assert client.post(f"{API}/auth/signup", json=NEW).status_code == 201
    assert client.post(f"{API}/auth/signup", json=NEW).status_code == 409
    weak = NEW | {"email": "other@example.com", "password": "short"}
    assert client.post(f"{API}/auth/signup", json=weak).status_code == 422


def test_signup_rate_limited(client, monkeypatch):
    mode(monkeypatch, "open")
    codes = [
        client.post(f"{API}/auth/signup", json=NEW | {"email": f"u{i}@example.com"}).status_code
        for i in range(6)
    ]
    assert codes[:5] == [201] * 5 and codes[5] == 429


def test_default_mode_depends_on_environment(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "signup_mode", None)
    monkeypatch.setattr(s, "environment", "development")
    assert s.effective_signup_mode == "open"
    monkeypatch.setattr(s, "environment", "production")
    assert s.effective_signup_mode == "approval"
