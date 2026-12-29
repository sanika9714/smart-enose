import time
from collections import defaultdict, deque

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import DB, CurrentUser
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password, verify_password
from app.models import User
from app.schemas import (
    AuthConfigOut,
    LoginIn,
    PasswordChange,
    SignupIn,
    SignupOut,
    TokenOut,
    UserOut,
)

router = APIRouter(prefix="/auth", tags=["auth"])

# Simple per-IP limiter for failed logins. In-process: fine for one instance;
# use Redis or the platform's rate limiting if you run several.
MAX_FAILURES, WINDOW_S = 10, 300
_failures: dict[str, deque[float]] = defaultdict(deque)
# Sign-ups per IP per hour (stops scripted account creation).
MAX_SIGNUPS, SIGNUP_WINDOW_S = 5, 3600
_signups: dict[str, deque[float]] = defaultdict(deque)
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


def _over_limit(store: dict[str, deque[float]], ip: str, limit: int, window_s: int) -> bool:
    q = store[ip]
    while q and q[0] < time.monotonic() - window_s:
        q.popleft()
    return len(q) >= limit


def _too_many(ip: str) -> bool:
    return _over_limit(_failures, ip, MAX_FAILURES, WINDOW_S)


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
    if not user.is_approved:  # only revealed to someone who knows the password
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Your account is waiting for an admin to approve it."
        )
    return TokenOut(
        access_token=create_access_token(user.id),
        expires_in=get_settings().access_token_minutes * 60,
        user=UserOut.model_validate(user),
    )


@router.get("/config", response_model=AuthConfigOut)
def auth_config():
    """Public: whether the sign-in page should offer sign-up."""
    return AuthConfigOut(signup=get_settings().effective_signup_mode)


@router.post("/signup", response_model=SignupOut, status_code=status.HTTP_201_CREATED)
def signup(body: SignupIn, request: Request, db: DB):
    """Create a viewer account. Depending on SIGNUP_MODE it is usable at once
    (and signed in), waits for an admin's approval, or sign-up is off."""
    mode = get_settings().effective_signup_mode
    if mode == "closed":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Sign-up is turned off. Ask an admin for an account."
        )
    ip = _client_ip(request)
    if _over_limit(_signups, ip, MAX_SIGNUPS, SIGNUP_WINDOW_S):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many sign-ups from here. Try again later."
        )
    if db.scalar(select(User).where(func.lower(User.email) == body.email.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    _signups[ip].append(time.monotonic())
    user = User(
        email=body.email.lower(),
        name=body.name,
        role="viewer",
        password_hash=hash_password(body.password),
        is_approved=(mode == "open"),
    )
    db.add(user)
    db.commit()
    out = SignupOut(user=UserOut.model_validate(user), pending_approval=not user.is_approved)
    if user.is_approved:
        out.access_token = create_access_token(user.id)
        out.expires_in = get_settings().access_token_minutes * 60
    return out


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser):
    return user


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: PasswordChange, user: CurrentUser, db: DB):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    db.commit()
