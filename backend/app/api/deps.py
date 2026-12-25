from datetime import datetime, timedelta
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import decode_access_token, device_key_matches
from app.db import get_db, utcnow
from app.models import Device, User

DB = Annotated[Session, Depends(get_db)]
_bearer = HTTPBearer(auto_error=False)


def current_user(
    db: DB, creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]
) -> User:
    user_id = decode_access_token(creds.credentials) if creds else None
    user = db.get(User, user_id) if user_id else None
    if user is None or not user.is_active or not user.is_approved:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "Not signed in", headers={"WWW-Authenticate": "Bearer"}
        )
    return user


def admin_user(user: Annotated[User, Depends(current_user)]) -> User:
    if user.role != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Admins only")
    return user


def current_device(db: DB, x_device_key: Annotated[str | None, Header()] = None) -> Device:
    device = None
    if x_device_key:
        device = db.scalar(select(Device).where(Device.api_key_prefix == x_device_key[:12]))
    if device is None or not device_key_matches(x_device_key, device.api_key_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid device key")
    if not device.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Device is disabled")
    return device


def is_online(last_seen: datetime | None) -> bool:
    if last_seen is None:
        return False
    return utcnow() - last_seen < timedelta(seconds=get_settings().device_offline_after_s)


CurrentUser = Annotated[User, Depends(current_user)]
AdminUser = Annotated[User, Depends(admin_user)]
CurrentDevice = Annotated[Device, Depends(current_device)]
