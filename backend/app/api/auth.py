import time
from collections import defaultdict, deque

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password, verify_password
from app.models import User
from app.schemas import LoginIn, PasswordChange, TokenOut, UserOut

router = APIRouter(prefix="/auth", tags=["auth"])

# Simple per-IP limiter for failed logins. In-process: fine for one instance;
# use Redis or the platform's rate limiting if you run several.
MAX_FAILURES, WINDOW_S = 10, 300
_failures: dict[str, deque[float]] = defaultdict(deque)
# Compared against when the email is unknown, so timing doesn't reveal accounts.
_DUMMY_HASH = hash_password("timing-equaliser")


def _client_ip(request: Request) -> str:
    """The caller's IP for rate limiting. Only the X-Forwarded-For entries added by
    our own proxies are trusted (counted from the right); the left part is forgeable."""
    hops = get_settings().trusted_proxy_hops
    fwd = request.headers.get("x-forwarded-for")
    if hops > 0 and fwd:
        parts = [p.strip() for p in fwd.split(",") if p.strip()]
        if parts:
            return parts[-min(hops, len(parts))]
    return request.client.host if request.client else "?"


def _too_many(ip: str) -> bool:
    q = _failures[ip]
    while q and q[0] < time.monotonic() - WINDOW_S:
        q.popleft()
    return len(q) >= MAX_FAILURES


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: DB):
    ip = _client_ip(request)
    if _too_many(ip):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many failed sign-in attempts. Try again in a few minutes.",
        )
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    ok = verify_password(body.password, user.password_hash if user else _DUMMY_HASH)
    if not (user and ok and user.is_active):
        _failures[ip].append(time.monotonic())
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    _failures.pop(ip, None)
    return TokenOut(
        access_token=create_access_token(user.id),
        expires_in=get_settings().access_token_minutes * 60,
        user=UserOut.model_validate(user),
    )


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser):
    return user


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: PasswordChange, user: CurrentUser, db: DB):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    db.commit()
