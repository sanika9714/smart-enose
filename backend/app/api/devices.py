from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app.api.deps import DB, AdminUser, CurrentUser, is_online
from app.core.security import new_device_key
from app.db import utcnow
from app.models import Device
from app.schemas import DeviceCreate, DeviceOut, DeviceUpdate, DeviceWithKey, NewBatchIn
from app.services.alerts import start_batch

router = APIRouter(prefix="/devices", tags=["devices"])


def device_out(device: Device) -> DeviceOut:
    out = DeviceOut.model_validate(device)
    out.online = is_online(device.last_seen_at)
    return out


def _get(db, device_id: int) -> Device:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Device not found")
    return device


@router.get("", response_model=list[DeviceOut])
def list_devices(db: DB, _: CurrentUser):
    return [device_out(d) for d in db.scalars(select(Device).order_by(Device.name))]


@router.get("/{device_id}", response_model=DeviceOut)
def get_device(device_id: int, db: DB, _: CurrentUser):
    return device_out(_get(db, device_id))


@router.post("", response_model=DeviceWithKey, status_code=status.HTTP_201_CREATED)
def create_device(body: DeviceCreate, db: DB, _: AdminUser):
    key, prefix, digest = new_device_key()
    device = Device(**body.model_dump(), api_key_prefix=prefix, api_key_hash=digest)
    db.add(device)
    db.commit()
    return DeviceWithKey(**device_out(device).model_dump(), api_key=key)


@router.patch("/{device_id}", response_model=DeviceOut)
def update_device(device_id: int, body: DeviceUpdate, db: DB, _: AdminUser):
    device = _get(db, device_id)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(device, k, v)
    db.commit()
    return device_out(device)


@router.post("/{device_id}/rotate-key", response_model=DeviceWithKey)
def rotate_key(device_id: int, db: DB, _: AdminUser):
    """Issue a new key. The old one stops working immediately."""
    device = _get(db, device_id)
    key, device.api_key_prefix, device.api_key_hash = new_device_key()
    db.commit()
    return DeviceWithKey(**device_out(device).model_dump(), api_key=key)


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_device(device_id: int, db: DB, _: AdminUser):
    """Delete a device and all of its readings, predictions and alerts."""
    db.delete(_get(db, device_id))
    db.commit()


@router.post("/{device_id}/new-batch", response_model=DeviceOut)
def new_batch(device_id: int, body: NewBatchIn, db: DB, user: CurrentUser):
    """Mark that new fruit went into the chamber (any signed-in user).

    Verdict smoothing and the 24 h trend stop using readings of the previous batch,
    and open freshness alerts for that batch are closed so new ones can be raised.
    """
    device = _get(db, device_id)
    if body.fruit:
        device.fruit = body.fruit
    start_batch(db, device, utcnow(), by_user_id=user.id)
    db.commit()
    return device_out(device)
