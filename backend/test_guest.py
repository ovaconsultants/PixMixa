import os
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

import accounts
import planner


class GuestTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(planner.router)
        accounts.install(app)
        self.client = TestClient(app)

    @patch.dict(os.environ, {}, clear=True)
    def test_unconfigured_editor(self):
        with (
            patch("planner.run_plan", return_value={"operations": []}),
            patch(
                "accounts.database",
                side_effect=AssertionError("Guest touched database"),
            ),
        ):
            response = self.client.post("/api/assistant/plan", json={"prompt": "crop"})
            self.assertEqual(response.status_code, 200)
            for path in ("me", "admin/users", "contact", "avatar", "fault", "login"):
                self.assertEqual(
                    self.client.get("/api/account/" + path).status_code, 403
                )

    @patch.dict(os.environ, {}, clear=True)
    def test_fail_closed(self):
        for key, value in (
            ("SUPABASE_URL", "https://example.org"),
            ("PIX_GUEST_MODE", "false"),
        ):
            with patch.dict(os.environ, {key: value}):
                response = self.client.post(
                    "/api/assistant/plan", json={"prompt": "crop"}
                )
                self.assertEqual(response.status_code, 401)
