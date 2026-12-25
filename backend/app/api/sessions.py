"""Data collection: record labelled readings to retrain the model on real fruit."""

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser
from app.db import utcnow
from app.models import CollectionSession, Device, Reading
from app.schemas import SessionCreate, SessionOut

router = APIRouter(prefix="/sessions", tags=["data collection"])


def session_out(db, s: CollectionSession) -> SessionOut:
    count = db.scalar(select(func.count(Reading.id)).where(Reading.session_id == s.id)) or 0
    return SessionOut(
        id=s.id,
        device_id=s.device_id,
        device_name=s.device.name,
        fruit=s.fruit,
        label=s.label,
        notes=s.notes,
        started_at=s.started_at,
        ended_at=s.ended_at,
        reading_count=count,
    )


@router.get("", response_model=list[SessionOut])
def list_sessions(db: DB, _: CurrentUser, device_id: int | None = None):
    q = select(CollectionSession).order_by(CollectionSession.started_at.desc())
    if device_id is not None:
        q = q.where(CollectionSession.device_id == device_id)
    return [session_out(db, s) for s in db.scalars(q)]


@router.post("", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def start_session(body: SessionCreate, db: DB, user: CurrentUser):
    device = db.get(Device, body.device_id)
    if device is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Device not found")
    active = db.scalar(
        select(CollectionSession).where(
            CollectionSession.device_id == device.id, CollectionSession.ended_at.is_(None)
        )
    )
    if active:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{device.name} is already recording. Stop that session first.",
        )
    s = CollectionSession(**body.model_dump(), started_by_id=user.id)
    db.add(s)
    db.commit()
    return session_out(db, s)


@router.post("/{session_id}/stop", response_model=SessionOut)
def stop_session(session_id: int, db: DB, _: CurrentUser):
    s = db.get(CollectionSession, session_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    if s.ended_at is None:
        s.ended_at = utcnow()
        db.commit()
    return session_out(db, s)
