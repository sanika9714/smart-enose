"""Admin commands.

python -m app.cli create-admin --email you@example.com --name "Your Name"
python -m app.cli seed-demo        # demo device + 48 h of simulated readings
"""

from __future__ import annotations

import argparse
import getpass
import sys
from datetime import timedelta

import numpy as np
from sqlalchemy import func, select

from app.core.security import hash_password, new_device_key
from app.db import SessionLocal, utcnow
from app.ml.predictor import get_predictor
from app.models import Device, Reading, User
from app.services.alerts import raise_alerts
from app.services.inference import circuit_for, raw_from, score_reading


def create_admin(email: str, name: str, password: str | None) -> None:
    password = password or getpass.getpass("Password (min 8 characters): ")
    if len(password) < 8:
        sys.exit("Password must be at least 8 characters.")
    with SessionLocal() as db:
        user = db.scalar(select(User).where(func.lower(User.email) == email.lower()))
        if user:
            user.role, user.is_active = "admin", True
            user.password_hash = hash_password(password)
            print(f"Updated {email}: admin, password reset.")
        else:
            db.add(
                User(
                    email=email.lower(),
                    name=name,
                    role="admin",
                    password_hash=hash_password(password),
                )
            )
            print(f"Created admin {email}.")
        db.commit()


def seed_demo(hours: int, every_min: int) -> None:
    """A demo device whose oranges age from fresh to spoiled over ``hours``."""
    from training.simulate import simulate_session

    rng = np.random.default_rng(7)
    with SessionLocal() as db:
        key, prefix, digest = new_device_key()
        device = Device(
            name="Demo chamber",
            location="Lab bench (simulated)",
            fruit="Orange",
            api_key_prefix=prefix,
            api_key_hash=digest,
            firmware_version="sim",
        )
        db.add(device)
        db.flush()

        # Pick a simulated room-temperature orange session and replay it over `hours`.
        session = simulate_session(rng, 0)
        while session[0]["fruit"] != "Orange" or not 18 <= session[0]["temperature_c"] <= 32:
            session = simulate_session(rng, 0)
        span = session[-1]["hours"] or 1.0
        n = hours * 60 // every_min
        start = utcnow() - timedelta(hours=hours)
        get_predictor()  # fail early if the model is missing
        for i in range(n):
            target = span * i / max(1, n - 1)
            row = min(session, key=lambda r: abs(r["hours"] - target))
            reading = Reading(
                device_id=device.id,
                recorded_at=start + timedelta(minutes=i * every_min),
                fruit=row["fruit"],
                mq135_adc=row["mq135_adc"],
                mq4_adc=row["mq4_adc"],
                mq135_baseline_adc=row["mq135_baseline_adc"],
                mq4_baseline_adc=row["mq4_baseline_adc"],
                baseline_temperature_c=row["baseline_temperature_c"],
                baseline_humidity_pct=row["baseline_humidity_pct"],
                gas_trigger=bool(row["gas_trigger"]),
                temperature_c=row["temperature_c"],
                humidity_pct=row["humidity_pct"],
                mq135_ppm=0.0,
                mq4_ppm=0.0,
            )
            ppm = get_predictor().ppm(raw_from(reading), circuit_for(device))
            reading.mq135_ppm = round(ppm["mq135_ppm"], 2)
            reading.mq4_ppm = round(ppm["mq4_ppm"], 2)
            db.add(reading)
            db.flush()
            raise_alerts(db, device, reading, score_reading(db, device, reading))
        device.last_seen_at = reading.recorded_at
        db.commit()
    print(f"Seeded '{device.name}' with {n} readings over {hours} h.")
    print(f"Device key (for scripts/fake_device.py): {key}")


def main() -> None:
    ap = argparse.ArgumentParser(prog="python -m app.cli")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("create-admin", help="create an admin or reset one's password")
    a.add_argument("--email", required=True)
    a.add_argument("--name", default="Admin")
    a.add_argument("--password", help="omit to be prompted")
    d = sub.add_parser("seed-demo", help="add a demo device with simulated history")
    d.add_argument("--hours", type=int, default=48)
    d.add_argument("--every-min", type=int, default=10)
    args = ap.parse_args()
    if args.cmd == "create-admin":
        create_admin(args.email, args.name, args.password)
    else:
        seed_demo(args.hours, args.every_min)


if __name__ == "__main__":
    main()
