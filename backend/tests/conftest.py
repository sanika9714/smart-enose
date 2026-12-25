import os
import tempfile

# Point the app at a throwaway database before anything imports it.
# Set TEST_DATABASE_URL (e.g. postgresql://user@localhost/enose_test) to run the
# suite against Postgres; every test drops and recreates all tables in it.
if os.environ.get("TEST_DATABASE_URL"):
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
else:
    _tmp = tempfile.mkdtemp(prefix="enose-test-")
    os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough-123456"
os.environ.pop("FIRST_ADMIN_EMAIL", None)

import numpy as np  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import auth as auth_api  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from training.simulate import simulate_session  # noqa: E402

PASSWORD = "correct-horse-1"


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    auth_api._failures.clear()
    with SessionLocal() as db:
        db.add_all(
            [
                User(
                    email="admin@example.com",
                    name="Admin",
                    role="admin",
                    password_hash=hash_password(PASSWORD),
                ),
                User(
                    email="viewer@example.com",
                    name="Viewer",
                    role="viewer",
                    password_hash=hash_password(PASSWORD),
                ),
            ]
        )
        db.commit()
    yield


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def login(client, email):
    r = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def admin(client):
    return login(client, "admin@example.com")


@pytest.fixture
def viewer(client):
    return login(client, "viewer@example.com")


@pytest.fixture
def device(client, admin):
    r = client.post("/api/v1/devices", json={"name": "Chamber 1", "fruit": "Orange"}, headers=admin)
    assert r.status_code == 201, r.text
    body = r.json()
    return {"id": body["id"], "headers": {"X-Device-Key": body["api_key"]}}


PAYLOAD_KEYS = [
    "mq135_adc",
    "mq4_adc",
    "mq135_baseline_adc",
    "mq4_baseline_adc",
    "baseline_temperature_c",
    "baseline_humidity_pct",
    "gas_trigger",
    "temperature_c",
    "humidity_pct",
]


def payload(row: dict) -> dict:
    p = {k: row[k] for k in PAYLOAD_KEYS}
    p["gas_trigger"] = bool(p["gas_trigger"])
    return p


@pytest.fixture(scope="session")
def sim_rows():
    """Simulated room-temperature orange readings: freshest and most spoiled."""
    rng = np.random.default_rng(3)
    while True:
        rows = simulate_session(rng, 0)
        if (
            rows[0]["fruit"] == "Orange"
            and 18 <= rows[0]["temperature_c"] <= 30
            and rows[0]["freshness"] == "Fresh"
        ):
            return {"fresh": rows[0], "spoiled": rows[-1]}
