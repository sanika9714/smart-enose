from typing import Literal

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select, update
from sqlalchemy.orm import selectinload

from app.api.deps import DB, CurrentUser
from app.db import utcnow
from app.models import Alert
from app.schemas import AlertOut

router = APIRouter(prefix="/alerts", tags=["alerts"])


def alert_out(a: Alert) -> AlertOut:
    return AlertOut(
        id=a.id,
        device_id=a.device_id,
        device_name=a.device.name,
        reading_id=a.reading_id,
        kind=a.kind,
        severity=a.severity,
        message=a.message,
        created_at=a.created_at,
        acknowledged_at=a.acknowledged_at,
    )


@router.get("", response_model=list[AlertOut])
def list_alerts(
    db: DB,
    _: CurrentUser,
    state: Literal["open", "acknowledged", "all"] = "open",
    device_id: int | None = None,
    limit: int = Query(100, ge=1, le=500),
):
    q = select(Alert).options(selectinload(Alert.device)).order_by(Alert.created_at.desc())
    if state == "open":
        q = q.where(Alert.acknowledged_at.is_(None))
    elif state == "acknowledged":
        q = q.where(Alert.acknowledged_at.is_not(None))
    if device_id is not None:
        q = q.where(Alert.device_id == device_id)
    return [alert_out(a) for a in db.scalars(q.limit(limit))]


@router.post("/{alert_id}/acknowledge", response_model=AlertOut)
def acknowledge(alert_id: int, db: DB, user: CurrentUser):
    alert = db.get(Alert, alert_id)
    if alert is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Alert not found")
    if alert.acknowledged_at is None:
        alert.acknowledged_at = utcnow()
        alert.acknowledged_by_id = user.id
        db.commit()
    return alert_out(alert)


@router.post("/acknowledge-all", status_code=status.HTTP_204_NO_CONTENT)
def acknowledge_all(db: DB, user: CurrentUser, device_id: int | None = None):
    q = update(Alert).where(Alert.acknowledged_at.is_(None))
    if device_id is not None:
        q = q.where(Alert.device_id == device_id)
    db.execute(q.values(acknowledged_at=utcnow(), acknowledged_by_id=user.id))
    db.commit()
