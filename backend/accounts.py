"""PixMixa's private database is reachable only through the authenticated API."""

import asyncio
import base64
import hashlib
import io
import json
import os
import re
import traceback
from pathlib import Path
from dotenv import load_dotenv
from contextlib import contextmanager
from datetime import date
from typing import Literal
from uuid import UUID, uuid4

import httpx
import psycopg
from fastapi import APIRouter, FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from PIL import Image, ImageOps
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).with_name(".env"), interpolate=False)

router = APIRouter(prefix="/api/account")
public = {"/", "/api/health", "/api/account/login", "/api/account/fault"}


# Guest access is limited to the original studio features. A partially
# configured installation or an Auth outage must never enable it implicitly.
GUEST_ENDPOINTS = {
    "/api/health/dependencies",
    "/api/ai/health",
    "/api/audio-preview",
    "/api/waveform",
    "/api/replace",
    "/api/sequence",
    "/api/ai/analyze",
    "/api/ai/interpret",
    "/api/assistant/plan",
    "/api/voice/transcribe",
}


def service_key():
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SECRET_KEY")
    if not key:
        raise HTTPException(503, "Privileged Supabase access is not configured.")
    return key


def guest_mode():
    setting = os.getenv("PIX_GUEST_MODE")
    if setting is not None:
        return setting == "true"
    return not any(
        os.getenv(k)
        for k in (
            "PIX_DATABASE_URL",
            "DB_SERVER",
            "DB_POOLER_HOST",
            "SUPABASE_URL",
            "SUPABASE_ANON_KEY",
            "SUPABASE_SERVICE_ROLE_KEY",
            "SUPABASE_SECRET_KEY",
            "SUPABASE_PUBLISHABLE_KEY",
        )
    )


def guest_editor(path):
    return path in GUEST_ENDPOINTS or bool(
        re.fullmatch(
            r"/api/photo/(hair|locate|select|person|foreground|sky|remove|heal|upscale)",
            path,
        )
    )


def connection_options():
    url = os.getenv("PIX_DATABASE_URL")
    if url:
        options = psycopg.conninfo.conninfo_to_dict(url)
    else:
        host = os.environ["DB_SERVER"]
        pool = os.getenv("DB_POOLER_HOST")
        user = os.environ["DB_USER"]
        if pool and "." not in user:
            project = re.fullmatch(r"db\.([a-z0-9]+)\.supabase\.co", host)
            if not project:
                raise ValueError("Expected a direct Supabase host in DB_SERVER")
            user += "." + project[1]
        options = dict(host=pool or host, port=os.getenv("DB_PORT") or "5432",
                       dbname=os.environ["DB_DATABASE"], user=user,
                       password=os.environ["DB_PASSWORD"])
    if options.get("host") in {"127.0.0.1", "localhost", "::1"} and "hostaddr" not in options:
        return options
    mode = options.setdefault("sslmode", os.getenv("DB_SSLMODE") or "require")
    if mode not in {"require", "verify-ca", "verify-full"}:
        raise ValueError("Database TLS is required")
    return options


@contextmanager
def database():
    # Use Supavisor transaction pooling in production.
    with psycopg.connect(
        **connection_options(),
        connect_timeout=5,
        prepare_threshold=None,
        row_factory=dict_row,
    ) as conn:
        conn.execute("set local role pix_api")
        conn.execute("set local search_path=pg_catalog,pixmixa,pg_temp")
        conn.execute("set local time zone 'UTC'")
        conn.execute("set local statement_timeout='8s'")
        yield conn.execute


def supabase(method, path, *, token=None, privileged=False, **kwargs):
    key = service_key() if privileged else (
        os.getenv("SUPABASE_ANON_KEY") or os.environ["SUPABASE_PUBLISHABLE_KEY"]
    )
    headers = {"apikey": key, **kwargs.pop("headers", {})}
    if token or (privileged and not key.startswith("sb_secret_")):
        headers["Authorization"] = "Bearer " + (token or key)
    return httpx.request(
        method,
        os.environ["SUPABASE_URL"].rstrip("/") + path,
        headers=headers,
        timeout=10,
        **kwargs,
    )


def event(q, r, kind, module="account"):
    q(
        """insert into pixmixa.tbl_user_activity_logs(user_id,session_id,activity_type,module_name,request_id)
         values(%s,%s,%s,%s,%s)""",
        (r.state.uid, r.state.sid, kind, module, r.state.rid),
    )
    if kind not in ("ERROR", "LOGIN_FAILURE", "LOGOUT", "LOGIN"):
        q("update pixmixa.tbl_profiles set last_activity=now() where id=%s", (r.state.uid,))


def limit(q, r, kind, n, identity=None):
    source = identity or r.state.uid or (r.client.host if r.client else "unknown")
    key = kind + hashlib.sha256(str(source).encode()).hexdigest()
    hits = q(
        """insert into pixmixa.tbl_rate_limits(key,hits) values(%s,1) on conflict(key) do update
      set hits=case when tbl_rate_limits.created_at<now()-interval '10 minutes' then 1 else tbl_rate_limits.hits+1 end,
      created_at=case when tbl_rate_limits.created_at<now()-interval '10 minutes' then now() else tbl_rate_limits.created_at end
      returning hits""",
        (key,),
    ).fetchone()["hits"]
    if hits > n:
        raise HTTPException(429, "Too many attempts. Try again in ten minutes.")


def authenticate(r):
    scheme, _, token = r.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token or len(token) > 16000:
        raise HTTPException(401)
    response = supabase("GET", "/auth/v1/user", token=token)
    if response.status_code >= 500:
        raise HTTPException(503)
    if response.status_code != 200:
        raise HTTPException(401)
    user = response.json()
    if not user.get("email_confirmed_at"):
        raise HTTPException(403)
    return bind_session(r, user, token)


def bind_session(r, user, token, password_login=False):
    # Only inspect claims after Auth validates this exact bearer.
    try:
        claims = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "==="))
        uid = UUID(user["id"])
        sid = UUID(claims["session_id"])
        if claims["sub"] != str(uid):
            raise ValueError
    except (ValueError, IndexError, KeyError, TypeError):
        raise HTTPException(401) from None
    with database() as q:
        profile = q(
            """select m.*,s.expires from pixmixa.members m join pixmixa.valid_sessions s on s.user_id=m.id
                     where m.id=%s and s.id=%s and not exists
                     (select 1 from pixmixa.tbl_user_sessions where id=s.id and ended_at is not null)""",
            (uid, sid),
        ).fetchone()
        if not profile:
            raise HTTPException(401)
        r.state.uid, r.state.sid, r.state.profile = uid, sid, profile
        q(
            """insert into pixmixa.tbl_user_sessions(id,user_id,created_at)
             select id,user_id,created_at from pixmixa.valid_sessions where id=%s
             on conflict do nothing returning id""",
            (sid,),
        )
        if (
            password_login
            and q(
                "insert into pixmixa.tbl_login_history(user_id,session_id,success,request_id) values(%s,%s,true,%s) on conflict do nothing returning id",
                (uid, sid, r.state.rid),
            ).fetchone()
        ):
            profile["last_login"] = q(
                "update pixmixa.tbl_profiles set last_login=now() where id=%s returning last_login",
                (uid,),
            ).fetchone()["last_login"]
            event(q, r, "LOGIN")


def error_record(q, r, module, code, severity="ERROR", exc=None):
    route = getattr(r.scope.get("route"), "path", None)
    frames = traceback.extract_tb(exc.__traceback__)[-8:] if exc else []
    stack = "\n".join(
        f"{os.path.basename(f.filename)}:{f.lineno} {f.name}" for f in frames
    )
    return q(
        """insert into pixmixa.tbl_application_errors(user_id,session_id,request_id,module_name,error_code,
      severity,error_type,error_message,stack_trace,api_endpoint,environment)
      values(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning id""",
        (
            r.state.uid,
            r.state.sid,
            r.state.rid,
            module,
            code,
            severity,
            type(exc).__name__ if exc else module,
            code.replace("_", " "),
            stack,
            route,
            os.getenv("VERCEL_ENV", "local"),
        ),
    ).fetchone()["id"]


def report(r, status, exc=None):
    try:
        with database() as q:
            limit(q, r, "errors", 50)
            path = r.url.path.split("/")
            module = (
                "database"
                if isinstance(exc, psycopg.Error)
                else (
                    path[2]
                    if len(path) > 2
                    and path[2]
                    in {
                        "assistant",
                        "voice",
                        "ai",
                        "photo",
                        "account",
                        "replace",
                        "sequence",
                        "waveform",
                    }
                    else "api"
                )
            )
            error_record(
                q,
                r,
                module,
                f"HTTP_{status}",
                "ERROR" if status >= 500 else "WARNING",
                exc,
            )
    except (psycopg.Error, HTTPException, KeyError, ValueError, OSError):
        # Telemetry must never replace an application response.
        return


def install(app: FastAPI):
    app.include_router(router)

    @app.middleware("http")
    async def guard(r: Request, call_next):
        r.state.rid = uuid4()
        r.state.uid = r.state.sid = None
        failure = None
        path = r.scope["path"]
        r.state.guest = guest_mode() or (
            os.getenv("PIX_ALLOW_GUEST") == "true"
            and guest_editor(path)
            and "authorization" not in r.headers
        )
        try:
            if r.state.guest:
                if path not in {"/", "/api/health"} and not guest_editor(path):
                    return JSONResponse(
                        {"detail": "Accounts are unavailable during setup."}, 403
                    )
            elif (
                r.scope["path"] not in public
                or r.url.path == "/api/account/fault"
                and r.headers.get("authorization")
            ):
                await asyncio.to_thread(authenticate, r)
            result = await call_next(r)
            if result.status_code == 422 and r.url.path.startswith("/api/account"):
                result = JSONResponse({"detail": "Check the submitted fields."}, 422)
            elif result.status_code >= 500:
                result = JSONResponse(
                    {"detail": "Service temporarily unavailable."}, result.status_code
                )
        except HTTPException as e:
            result = JSONResponse(
                {"detail": "Sign in again or check account access."}, e.status_code
            )
        except Exception as e:  # noqa: BLE001 - last boundary for uncaught API errors
            failure = e
            result = JSONResponse({"detail": "Service temporarily unavailable."}, 503)
        if (
            not r.state.guest
            and result.status_code >= 400
            and r.url.path != "/api/account/fault"
            and not isinstance(failure, psycopg.OperationalError)
        ):
            await asyncio.to_thread(report, r, result.status_code, failure)
        result.headers["X-Request-ID"] = str(r.state.rid)
        result.headers["Cache-Control"] = "no-store"
        return result


class Credentials(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: str = Field(min_length=1, max_length=256)


@router.post("/login")
def login(r: Request, data: Credentials):
    with database() as q:
        limit(q, r, "login", 30)
        limit(q, r, "email", 10, data.email.lower())
    res = supabase("POST", "/auth/v1/token?grant_type=password", json=data.model_dump())
    if res.status_code == 200:
        tokens = res.json()
        try:
            if tokens["user"].get("email_confirmed_at"):
                bind_session(
                    r, tokens["user"], tokens["access_token"], password_login=True
                )
                return {key: tokens[key] for key in ("access_token", "refresh_token")}
        except HTTPException as error:
            if error.status_code != 401:
                raise
        supabase("POST", "/auth/v1/logout?scope=local", token=tokens["access_token"])
    elif res.status_code == 429:
        raise HTTPException(429, "Too many attempts. Please wait.")
    elif res.status_code >= 500:
        raise HTTPException(503)
    with database() as q:
        q(
            """insert into pixmixa.tbl_login_history(user_id,success,request_id)
             values((select id from pixmixa.tbl_profiles where lower(email)=lower(%s) limit 1),false,%s)""",
            (data.email, r.state.rid),
        )
        event(q, r, "LOGIN_FAILURE")
    raise HTTPException(
        401, "Check credentials, email confirmation and account status."
    )


@router.get("/me")
def me(r: Request):
    with database() as q:
        q("update pixmixa.tbl_user_sessions set last_seen=now() where id=%s", (r.state.sid,))
        return {**r.state.profile, **q("select prompt_days from pixmixa.tbl_retention").fetchone()}


@router.post("/logout")
def logout(r: Request):
    with database() as q:
        q("update pixmixa.tbl_user_sessions set ended_at=now() where id=%s", (r.state.sid,))
        event(q, r, "LOGOUT")


class Personal(BaseModel):
    first_name: str = Field(max_length=70)
    last_name: str = Field(max_length=70)
    phone: str = Field(default="", pattern=r"^$|^\+?[0-9 ()-]{7,24}$")
    consent: bool


@router.post("/profile")
def profile(r: Request, data: Personal):
    with database() as q:
        q(
            """update pixmixa.tbl_profiles set first_name=%s,last_name=%s,phone=%s,updated_by=id,
           consent_at=case when %s then coalesce(consent_at,now()) end where id=%s""",
            (data.first_name, data.last_name, data.phone, data.consent, r.state.uid),
        )
        if not data.consent:
            q(
                "update pixmixa.tbl_ai_prompts set prompt_text=null where user_id=%s and prompt_text is not null",
                (r.state.uid,),
            )
        event(q, r, "PROFILE_UPDATE")


@router.post("/forget")
def forget(r: Request):
    with database() as q:
        q("update pixmixa.tbl_profiles set consent_at=null where id=%s", (r.state.uid,))
        q("delete from pixmixa.tbl_ai_prompts where user_id=%s", (r.state.uid,))


bucket = "/storage/v1/object/pixmixa-avatars/"


@router.post("/avatar")
def upload(r: Request, file: UploadFile):
    with database() as q:
        limit(q, r, "avatar", 10)
    raw = file.file.read(2097153)
    if len(raw) > 2097152:
        raise HTTPException(413, "Choose an image up to 2 MB.")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP"]) as im:
            if (
                im.width * im.height > 16000000
                or file.content_type != Image.MIME[im.format]
            ):
                raise ValueError
            im.thumbnail((512, 512))
            output = io.BytesIO()
            ImageOps.exif_transpose(im).convert("RGB").save(output, "WEBP", quality=85)
    except (ValueError, OSError, Image.DecompressionBombError, KeyError):
        raise HTTPException(
            400, "Choose a valid PNG, JPEG or WebP under 16 megapixels."
        ) from None
    key = str(r.state.uid) + "/avatar.webp"
    supabase(
        "POST",
        bucket + key,
        privileged=True,
        content=output.getvalue(),
        headers={"Content-Type": "image/webp", "x-upsert": "true"},
    ).raise_for_status()
    with database() as q:
        q("update pixmixa.tbl_profiles set avatar=%s where id=%s", (key, r.state.uid))
        event(q, r, "PROFILE_UPDATE")


@router.get("/avatar")
def avatar(r: Request):
    if not r.state.profile["avatar"]:
        raise HTTPException(404)
    image = supabase("GET", bucket + str(r.state.uid) + "/avatar.webp", privileged=True)
    image.raise_for_status()
    return Response(image.content, media_type="image/webp")


Module = Literal[
    "photo",
    "video",
    "passport",
    "dashboard",
    "profile",
    "contact",
    "admin",
    "auth",
    "assistant",
    "upload",
]


class Fault(BaseModel):
    module: Module
    code: Literal["EXCEPTION", "REJECTION", "PROCESSING", "UPLOAD", "AUTH", "NETWORK"]
    severity: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "ERROR"


@router.post("/fault")
def fault(r: Request, data: Fault):
    with database() as q:
        limit(q, r, "fault", 20)
        error_record(q, r, data.module, data.code, data.severity)


class Activity(BaseModel):
    module: Module
    kind: Literal[
        "PAGE_VIEW",
        "PASSWORD_CHANGE",
        "IMAGE_UPLOAD",
        "IMAGE_EDIT",
        "BACKGROUND_REMOVE",
        "BACKGROUND_REPLACE",
        "ENHANCE",
        "VIDEO_UPLOAD",
        "VIDEO_EDIT",
        "VIDEO_TRIM",
        "VIDEO_CUT",
        "VIDEO_EXPORT",
        "AUDIO_ADD",
        "AI_ASSISTANT",
        "FILE_EXPORT",
    ]


@router.post("/event")
def activity(r: Request, data: Activity):
    with database() as q:
        limit(q, r, "activity", 600)
        event(q, r, data.kind, data.module)


class Prompt(BaseModel):
    text: str = Field(default="", max_length=4000)
    category: Literal[
        "background removal",
        "background replacement",
        "enhancement",
        "object removal",
        "color",
        "general",
    ]


@router.post("/prompt")
def prompt(r: Request, data: Prompt):
    with database() as q:
        limit(q, r, "prompt", 120)
        event(q, r, "AI_PROMPT", "assistant")
        safe = (
            None
            if re.search(
                r"(?i)password|secret|token|api.?key|bearer|sk-|@|https?://|[a-z0-9_-]{32,}|\d{7}",
                data.text,
            )
            else data.text
        )
        return q(
            """insert into pixmixa.tbl_ai_prompts(user_id,session_id,prompt_text,prompt_category,execution_status)
           select id,%s,case when consent_at is not null then nullif(%s,'') end,%s,'PENDING'
           from (select id,consent_at from pixmixa.tbl_profiles where id=%s for update) p returning id""",
            (r.state.sid, safe, data.category, r.state.uid),
        ).fetchone()


def start_plan(r: Request, text: str):
    # A browser submission already has a row. Accept it once, only for this session.
    try:
        supplied = UUID(r.headers.get("x-prompt-id", ""))
    except ValueError:
        supplied = None
    if supplied:
        with database() as q:
            if q(
                """update pixmixa.tbl_ai_prompts set planner_request_id=%s where id=%s and user_id=%s
                 and session_id=%s and execution_status='PENDING' and planner_request_id is null
                 and created_at>now()-interval '5 minutes' returning id""",
                (r.state.rid, supplied, r.state.uid, r.state.sid),
            ).fetchone():
                return None
    return prompt(r, Prompt(text=text, category="general"))["id"]


class Outcome(BaseModel):
    id: UUID
    model: Literal["device-qwen", "built-in", "server", "assistant"]
    status: Literal["SUCCESS", "FAILED", "CANCELLED"]
    ms: int = Field(ge=0, le=2147483647)


@router.post("/outcome")
def outcome(r: Request, data: Outcome):
    with database() as q:
        ref = (
            error_record(q, r, "assistant", "AI_FAILED")
            if data.status == "FAILED"
            else None
        )
        if not q(
            """update pixmixa.tbl_ai_prompts set execution_time_ms=%s,execution_status=%s,ai_model=%s,error_id=%s
           where id=%s and user_id=%s and session_id=%s and execution_status='PENDING' returning id""",
            (
                data.ms,
                data.status,
                os.path.basename(os.getenv("LLM_MODEL", "server"))[:120]
                if data.model == "server"
                else data.model,
                ref,
                data.id,
                r.state.uid,
                r.state.sid,
            ),
        ).fetchone():
            raise HTTPException(404)


class Contact(BaseModel):
    name: str = Field(max_length=140, pattern=r"\S")
    subject: str = Field(max_length=150, pattern=r"\S")
    phone: str = Field(default="", pattern=r"^$|^\+?[0-9 ()-]{7,24}$")
    message: str = Field(max_length=5000, pattern=r"\S")


@router.post("/contact")
def contact(r: Request, data: Contact):
    with database() as q:
        limit(q, r, "contact", 4)
        q(
            """insert into pixmixa.tbl_contact_messages(user_id,email,name,phone,subject,message)
             values(%s,%s,%s,%s,%s,%s)""",
            (
                r.state.uid,
                r.state.profile["email"],
                data.name,
                data.phone,
                data.subject,
                data.message,
            ),
        )
        event(q, r, "CONTACT")


@router.get("/contact")
def inbox(r: Request):
    with database() as q:
        return q(
            "select subject,message,status,created_at from pixmixa.tbl_contact_messages where user_id=%s order by created_at desc limit 100",
            (r.state.uid,),
        ).fetchall()


@contextmanager
def authorized(r, permission, action, target=None):
    with database() as q:
        actor = q(
            "select * from pixmixa.members where id=%s and status='ACTIVE'", (r.state.uid,)
        ).fetchone()
        if not actor or permission not in actor["permissions"]:
            raise HTTPException(403, "Permission required.")
        q("select set_config('pixmixa.actor',%s,true)", (str(r.state.uid),))
        q(
            "insert into pixmixa.tbl_audit_log(actor,operation,details) values(%s,%s,%s)",
            (r.state.uid, action, Jsonb({"target": str(target) if target else None})),
        )
        yield q, actor


reports = {
    "dashboard": ("vw_admin_dashboard_statistics", "registered"),
    "users": ("members", "created_at"),
    "reports": ("vw_daily_active_users", "day"),
    "weekly": ("vw_weekly_active_users", "week_start"),
    "monthly": ("vw_monthly_active_users", "month_start"),
    "features": ("vw_feature_usage_statistics", "day,uses"),
    "leaders": ("vw_user_activity_summary", "actions"),
    "logins": ("vw_daily_login_statistics", "day"),
    "registrations": ("vw_user_registration_statistics", "day"),
    "prompts": ("vw_ai_prompt_usage", "day"),
    "history": ("tbl_ai_prompts", "created_at"),
    "errors": ("tbl_application_errors", "created_at"),
    "frequency": ("vw_application_error_summary", "day"),
    "messages": ("tbl_contact_messages", "created_at"),
    "audit": ("tbl_audit_log", "created_at"),
    "activity": ("tbl_user_activity_logs", "created_at"),
    "signins": ("tbl_login_history", "created_at"),
    "sessions": ("tbl_user_sessions", "created_at"),
}
permissions = {
    "weekly": "reports",
    "monthly": "reports",
    "features": "reports",
    "leaders": "reports",
    "logins": "reports",
    "registrations": "reports",
    "frequency": "errors",
    "history": "prompts",
    "audit": "roles",
    "activity": "users",
    "sessions": "users",
    "signins": "users",
}


@router.get("/admin/{section}")
def records(
    r: Request,
    section: str,
    search: str = "",
    status: str = "",
    role: str = "",
    day: date | None = None,
    severity: str = "",
    module: str = "",
    user_id: UUID | None = None,
    page: int = 0,
):
    if section == "roles":
        with authorized(r, "roles", "read_roles") as (q, _):
            return q("""select permission_code,permission_name,exists(select from pixmixa.tbl_role_permissions rp
             join pixmixa.tbl_user_roles ur on ur.id=rp.role_id where ur.role_code='ADMIN' and rp.permission_id=p.id) enabled
             from pixmixa.tbl_permissions p where permission_code not in ('roles','purge') order by permission_name""").fetchall()
    if section not in reports or not 0 <= page <= 100000:
        raise HTTPException(404)
    table, order = reports[section]
    fields = "*"
    where = ["true"]
    values = []
    if section == "users":
        fields = """id,first_name,last_name,email,phone,roles,status,created_at,last_login,last_activity,
             (select count(*) from pixmixa.tbl_login_history where user_id=members.id and success) total_logins"""
        if search:
            where.append("concat_ws(' ',id,first_name,last_name,email,phone) ilike %s")
            values.append("%" + search[:150] + "%")
        if role:
            where.append("%s=any(roles)")
            values.append(role)
    if section in ("messages", "users") and status:
        where.append("status=%s")
        values.append(status)
    if section in ("activity", "signins", "history", "sessions") and user_id:
        where.append("user_id=%s")
        values.append(user_id)
    if section == "errors":
        fields = "id,request_id,user_id,module_name,error_code,error_type,severity,environment,api_endpoint,created_at,resolved_at"
        for key, value in [("severity", severity), ("module_name", module)]:
            if value:
                where.append(key + "=%s")
                values.append(value)
    if day and section in ("messages", "errors", "history", "activity", "signins"):
        where.append("created_at>=%s::date and created_at<%s::date+1")
        values.extend([day, day])
    # All identifiers and predicates come from the closed lists above.
    with authorized(
        r, permissions.get(section, section), "read_" + section, user_id
    ) as (q, _):
        return q(
            f"select {fields} from pixmixa.{table} where {' and '.join(where)} order by {order} desc limit 40 offset %s",
            (*values, page * 40),
        ).fetchall()


class Change(BaseModel):
    action: Literal[
        "status", "grant", "revoke", "enable", "disable", "purge", "resolve", "message"
    ]
    id: UUID | None = None
    value: str = Field(default="", max_length=254)
    notes: str = Field(default="", max_length=4000)


@router.post("/admin")
def modify(r: Request, data: Change):
    a, target, v = data.action, data.id, data.value
    perm = {
        "resolve": "errors",
        "message": "messages",
        "enable": "roles",
        "disable": "roles",
        "grant": "roles",
        "revoke": "roles",
        "purge": "purge",
    }.get(a, "users")
    with authorized(
        r,
        perm,
        a
        + (
            ":" + v
            if a in ("grant", "revoke", "status", "enable", "disable", "message")
            else ""
        ),
        target,
    ) as (
        q,
        actor,
    ):
        superior = "SUPER_ADMIN" in actor["roles"]
        if perm in ("roles", "purge") and not superior:
            raise HTTPException(403)
        if a == "resolve":
            q("update pixmixa.tbl_application_errors set resolved_at=now() where id=%s", (target,))
        elif a == "message" and v in ("NEW", "IN_PROGRESS", "RESOLVED", "CLOSED"):
            q(
                """update pixmixa.tbl_contact_messages set status=%s,admin_notes=%s,
                 resolved_at=case when %s in ('RESOLVED','CLOSED') then now() end where id=%s""",
                (v, data.notes, v, target),
            )
        elif a in ("enable", "disable") and v not in ("roles", "purge"):
            ids = q(
                """select r.id role,p.id permission from pixmixa.tbl_user_roles r cross join pixmixa.tbl_permissions p
                     where role_code='ADMIN' and permission_code=%s""",
                (v,),
            ).fetchone()
            if not ids:
                raise HTTPException(400)
            q(
                (
                    "insert into pixmixa.tbl_role_permissions(role_id,permission_id) values(%s,%s) on conflict do nothing"
                    if a == "enable"
                    else "delete from pixmixa.tbl_role_permissions where role_id=%s and permission_id=%s"
                ),
                (ids["role"], ids["permission"]),
            )
        elif a in ("status", "grant", "revoke", "purge"):
            if target == r.state.uid or not target:
                raise HTTPException(403, "Cannot modify your own account here.")
            q("select id from pixmixa.tbl_profiles where id=%s for update", (target,))
            member = q("select * from pixmixa.members where id=%s", (target,)).fetchone()
            if not member or (not superior and set(member["roles"]) - {"USER"}):
                raise HTTPException(403, "A super administrator is required.")
            if member["purge_started_at"] and a != "purge":
                raise HTTPException(409, "Permanent deletion has started.")
            if a == "status" and v in ("ACTIVE", "INACTIVE", "SUSPENDED", "DELETED"):
                q(
                    """update pixmixa.tbl_profiles set status=%s,updated_by=%s,revoked_before=now() where id=%s""",
                    (v, r.state.uid, target),
                )
                q(
                    "update pixmixa.tbl_user_sessions set ended_at=now() where user_id=%s and ended_at is null",
                    (target,),
                )
            elif a in ("grant", "revoke") and v in ("ADMIN", "SUPER_ADMIN"):
                if a == "grant":
                    q(
                        """insert into pixmixa.tbl_user_role_assignments(user_id,role_id,assigned_by)
                      select %s,id,%s from pixmixa.tbl_user_roles where role_code=%s on conflict do nothing""",
                        (target, r.state.uid, v),
                    )
                else:
                    q(
                        "delete from pixmixa.tbl_user_role_assignments where user_id=%s and role_id=(select id from pixmixa.tbl_user_roles where role_code=%s)",
                        (target, v),
                    )
            elif (
                a == "purge"
                and member["status"] == "DELETED"
                and v
                and v == member["email"]
            ):
                service_key()  # Fail before marking the account for purge.
                # Prevent reactivation while Auth and Storage complete the purge.
                q("update pixmixa.tbl_profiles set purge_started_at=now() where id=%s", (target,))
            else:
                raise HTTPException(400, "Check the action and confirmation.")
        else:
            raise HTTPException(400)
    if a == "purge":
        if member["avatar"]:
            res = supabase(
                "DELETE", bucket + str(target) + "/avatar.webp", privileged=True
            )
            if res.status_code != 404:
                res.raise_for_status()
        supabase(
            "DELETE", "/auth/v1/admin/users/" + str(target), privileged=True
        ).raise_for_status()
