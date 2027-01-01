"""Run only against an empty disposable local Postgres database."""

import os
import unittest
from pathlib import Path
from uuid import uuid4

import psycopg


@unittest.skipUnless(
    os.getenv("PIX_TEST_DSN"), "Set PIX_TEST_DSN for disposable PostgreSQL"
)
class Accounts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = psycopg.connect(os.environ["PIX_TEST_DSN"], autocommit=True)
        cls.addClassCleanup(cls.db.close)
        assert cls.db.info.host in ("127.0.0.1", "localhost")
        cls.db.execute("""
        create schema auth;
        create schema storage;
        create role anon;
        create role authenticated;
        create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,created_at timestamptz default now(),last_sign_in_at timestamptz);
        create table auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz,not_after timestamptz);
        create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
        insert into auth.users(id,email) values(gen_random_uuid(),'existing@example.com');
        """)
        for migration in sorted(
            (Path(__file__).resolve().parents[1] / "supabase/migrations").glob("*.sql")
        ):
            cls.db.execute(migration.read_text())
        cls.db.execute("set search_path=pixmixa,pg_catalog")

    def test_table_names(self):
        tables = self.db.execute(
            "select tablename, rowsecurity from pg_tables where schemaname='pixmixa'"
        ).fetchall()
        self.assertEqual(len(tables), 15)
        self.assertTrue(all(name.startswith("tbl_") and secured for name, secured in tables))
        self.assertIn(("tbl_profiles", True), tables)

    def test_access(self):
        q = self.db.execute
        uid = uuid4()
        q("""insert into auth.users(id,email,raw_user_meta_data)
          values(%s,'new@example.com','{"first_name":"Test","last_name":"Member","role":"ADMIN"}')""", (uid,))
        self.assertEqual(
            q("select first_name,last_name from members where id=%s", (uid,)).fetchone(),
            ("Test", "Member"),
        )
        self.assertEqual(q("select roles from members").fetchall(), [(["USER"],)] * 2)
        for hours in (71, 73):
            q(
                "insert into auth.sessions values(gen_random_uuid(),%s,now()-make_interval(hours=>%s),null)",
                (uid, hours),
            )
        self.assertEqual(q("select count(*) from valid_sessions").fetchone()[0], 1)
        q("update tbl_profiles set status='SUSPENDED' where id=%s", (uid,))
        self.assertFalse(q("select * from valid_sessions").fetchall())
        q("update tbl_profiles set status='ACTIVE' where id=%s", (uid,))
        q("set role pix_api")
        q(
            "insert into tbl_user_activity_logs(user_id,activity_type) values(%s,'PAGE_VIEW')",
            (uid,),
        )
        self.assertEqual(
            q("select daily_users from vw_admin_dashboard_statistics").fetchone()[0], 0
        )
        for event in ["IMAGE_EDIT", "VIDEO_EDIT", "AI_PROMPT"]:
            q(
                "insert into tbl_user_activity_logs(user_id,activity_type) values(%s,%s)",
                (uid, event),
            )
        self.assertEqual(
            q(
                "select daily_users,weekly_users,monthly_users from vw_admin_dashboard_statistics"
            ).fetchone(),
            (1, 1, 1),
        )
        with self.assertRaises(psycopg.errors.ForeignKeyViolation):
            q(
                "insert into tbl_user_activity_logs(user_id,activity_type) values(gen_random_uuid(),'LOGIN')"
            )
        q("reset role")
        for role in ["authenticated", "anon"]:
            q("set role " + role)
            for sql in [
                "select * from pixmixa.tbl_profiles",
                "select * from pixmixa.vw_admin_dashboard_statistics",
                "select pixmixa.cleanup()",
                "delete from pixmixa.tbl_user_role_assignments",
            ]:
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    q(sql)
            q("reset role")
        q("select cleanup()")

    def test_http(self):
        import base64
        import json
        from concurrent.futures import ThreadPoolExecutor
        from unittest.mock import patch

        import accounts
        import httpx
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        app = FastAPI()
        from planner import router as planner_router

        app.include_router(planner_router)
        accounts.install(app)
        client = TestClient(app)
        q = self.db.execute
        users = {}
        for name in ("admin", "member"):
            uid, sid = uuid4(), uuid4()
            q(
                "insert into auth.users(id,email) values(%s,%s)",
                (uid, name + "@example.org"),
            )
            q("insert into auth.sessions values(%s,%s,now(),null)", (sid, uid))
            claims = {"sub": str(uid), "session_id": str(sid)}
            token = (
                "x."
                + base64.urlsafe_b64encode(json.dumps(claims).encode()).decode()
                + ".y"
            )
            users[name] = (uid, {"Authorization": "Bearer " + token})
        admin, ah = users["admin"]
        member, mh = users["member"]

        def auth(method, path, token=None, **kw):
            if path.startswith("/auth/v1/token"):
                if kw["json"]["password"] == "valid":
                    return httpx.Response(
                        200,
                        json={
                            "user": {"id": str(member), "email_confirmed_at": "now"},
                            "access_token": mh["Authorization"][7:],
                            "refresh_token": "fixture",
                        },
                    )
                return httpx.Response(400, json={})
            uid = admin if token == ah["Authorization"][7:] else member
            return httpx.Response(
                200, json={"id": str(uid), "email_confirmed_at": "now"}
            )

        base = "/api/account/"

        def post(path, headers=mh, **body):
            return client.post(base + path, headers=headers, json=body)

        with (
            patch.dict(os.environ, PIX_DATABASE_URL=os.environ["PIX_TEST_DSN"]),
            patch.object(accounts, "supabase", auth),
        ):
            self.assertEqual(client.get(base + "me").status_code, 401)
            self.assertEqual(
                post(
                    "login", {}, email="member@example.org", password="invalid"
                ).status_code,
                401,
            )
            self.assertEqual(
                post(
                    "login", {}, email="member@example.org", password="valid"
                ).status_code,
                200,
            )
            with ThreadPoolExecutor(3) as pool:
                self.assertEqual(
                    list(
                        pool.map(
                            lambda _: client.get(base + "me", headers=mh).status_code,
                            range(3),
                        )
                    ),
                    [200] * 3,
                )
            self.assertEqual(
                q(
                    "select success from tbl_login_history where user_id=%s order by created_at",
                    (member,),
                ).fetchall(),
                [(False,), (True,)],
            )
            self.assertEqual(
                client.get(base + "admin/users", headers=mh).status_code, 403
            )
            self.assertEqual(
                post(
                    "admin", action="grant", id=str(member), value="ADMIN"
                ).status_code,
                403,
            )
            q(
                "insert into tbl_user_role_assignments(user_id,role_id) select %s,id from tbl_user_roles where role_code='SUPER_ADMIN'",
                (admin,),
            )
            for section in [*accounts.reports, "roles"]:
                res = client.get(base + "admin/" + section, headers=ah)
                self.assertEqual(res.status_code, 200, (section, res.text))
            for action in ("grant", "revoke"):
                self.assertEqual(
                    post(
                        "admin", ah, action=action, id=str(member), value="ADMIN"
                    ).status_code,
                    200,
                )
            for action in ("disable", "enable"):
                self.assertEqual(
                    post("admin", ah, action=action, value="messages").status_code, 200
                )
            self.assertEqual(
                post(
                    "contact", name="Test", message="Feedback", subject="Edit"
                ).status_code,
                200,
            )
            self.assertEqual(client.get(base + "contact", headers=ah).json(), [])
            self.assertNotIn(
                "admin_notes", client.get(base + "contact", headers=mh).json()[0]
            )
            for consent, text, expected in [
                (False, "edit", None),
                (True, "edit", "edit"),
                (True, "password here", None),
            ]:
                self.assertEqual(
                    post(
                        "profile", first_name="Test", last_name="", consent=consent
                    ).status_code,
                    200,
                )
                pid = post("prompt", text=text, category="general").json()["id"]
                self.assertEqual(
                    q(
                        "select prompt_text from tbl_ai_prompts where id=%s", (pid,)
                    ).fetchone()[0],
                    expected,
                )
                for headers, code in [(ah, 404), (mh, 200)]:
                    self.assertEqual(
                        post(
                            "outcome",
                            headers,
                            id=pid,
                            status="FAILED",
                            ms=50,
                            model="server",
                        ).status_code,
                        code,
                    )
            with patch("planner.run_plan", return_value={"operations": []}):
                pid = post("prompt", text="test", category="general").json()["id"]
                count = q("select count(*) from tbl_ai_prompts").fetchone()[0]
                for headers, increment in [({**mh, "X-Prompt-ID": pid}, 0), (mh, 1)]:
                    res = client.post(
                        "/api/assistant/plan", headers=headers, json={"prompt": "test"}
                    )
                    self.assertEqual(res.status_code, 200, res.text)
                    self.assertEqual(
                        q("select count(*) from tbl_ai_prompts").fetchone()[0],
                        count + increment,
                    )
            self.assertEqual(post("forget").status_code, 200)
            self.assertEqual(q("select count(*) from tbl_ai_prompts").fetchone()[0], 0)
            self.assertEqual(
                post("event", kind="VIDEO_TRIM", module="video").status_code, 200
            )
            self.assertEqual(
                post("fault", {}, module="auth", code="AUTH").status_code, 200
            )
            self.assertTrue(
                q("select * from tbl_application_errors where error_code='AUTH'").fetchone()
            )
            self.assertEqual(
                post(
                    "admin", ah, action="status", id=str(member), value="SUSPENDED"
                ).status_code,
                200,
            )
            self.assertEqual(client.get(base + "me", headers=mh).status_code, 401)
            self.assertEqual(
                post(
                    "login", {}, email="member@example.org", password="valid"
                ).status_code,
                401,
            )
            self.assertEqual(post("logout", ah).status_code, 200)
            self.assertEqual(client.get(base + "me", headers=ah).status_code, 401)
