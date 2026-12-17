import asyncio
import json
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from config import Config
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from fastapi.templating import Jinja2Templates
from starlette.types import Message
from starlette.middleware.sessions import SessionMiddleware
from starlette.websockets import WebSocket
from APP.process.db_config import (
    DB_SCH,
    DB_USER,
    TB_JOB_HISTORY,
    TB_JOB_LIST,
    TB_USER_LIST,
    TB_USER_SESS,
)
from APP.process.db_manager import DBM
from APP.process.dashboard_manager import DashboardManager
from APP.process.job_update_manager import JobUpdateManager
from APP.process.log_manager import LOGGER
from APP.process.login_manager import LoginManager
from APP.process.mail_manager import MAIL
from APP.process.scedule_manager import ScheduleManager
from APP.process.session_manager import SessionManager
from APP.router.file_ui.router import (
    _save_new_script,
    _update_script_file,
    _update_script_file,
    _validate_python_source,
    router as file_manager_router,
)
from APP.router.scheduler_ui.router import (
    _prepare_job_for_response,
    router as job_router,
)
from APP.router.user_manage.router import router as user_admin_router
from APP.router.login.router import router as login_router


class NullLogger:
    def __init__(self):
        self.messages = []
        self.sessions = []

    def msg(self, message, nick="NAME"):
        self.messages.append((message, nick))

    def session_msg(self, user_id, action, page=""):
        self.sessions.append((user_id, action, page))


class CountingJobUpdateManager(JobUpdateManager):
    """작업 테스트에서 전송한 변경 알림 횟수를 기록합니다."""

    def __init__(self):
        super().__init__()
        self.notifications = 0

    def notify_job_changed(self, job_id, owner_id, deleted=False):
        self.notifications += 1
        super().notify_job_changed(job_id, owner_id, deleted)


class ProjectCoreTests(unittest.TestCase):
    """DB와 로그 폴더를 임시 위치에 만들어 핵심 동작을 검사합니다."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.patches = [
            patch.object(Config, "DIR_DB", self.root / "DB"),
            patch.object(Config, "DIR_LOG_APP", self.root / "LOG" / "app"),
            patch.object(Config, "DIR_LOG_SES", self.root / "LOG" / "session"),
            patch.object(Config, "DIR_USER_FILE", self.root / "USER_FILE"),
        ]
        for item in self.patches:
            item.start()
        self.logger = NullLogger()
        self.db = DBM(self.logger)
        self.db.initial_DBS()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp_dir.cleanup()

    def test_database_crud_and_identifier_validation(self):
        """DB에 저장, 조회, 수정, 삭제가 제대로 되는지 확인합니다."""
        self.db.insert_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {"job_id": "job-1", "title": "sample", "inUse": "Y"},
        )
        self.assertEqual(self.db.get_all_count(DB_SCH, TB_JOB_LIST), 1)
        self.assertEqual(
            self.db.get_row_count(DB_SCH, TB_JOB_LIST, {"inUse": "Y"}), 1
        )
        self.assertEqual(
            self.db.update_row_data(
                DB_SCH, TB_JOB_LIST, {"job_id": "job-1"}, {"title": "updated"}
            ),
            1,
        )
        result = self.db.get_row_data(
            DB_SCH, TB_JOB_LIST, {"job_id": "job-1"}
        )
        self.assertEqual(result.iloc[0]["title"], "updated")
        with self.assertRaises(ValueError):
            self.db.get_row_count(DB_SCH, TB_JOB_LIST, {"title OR 1=1": "x"})
        with self.assertRaises(ValueError):
            self.db.delete_row_data(DB_SCH, TB_JOB_LIST, {"all": "all"})
        self.assertEqual(
            self.db.delete_row_data(DB_SCH, TB_JOB_LIST, {"job_id": "job-1"}), 1
        )

    def test_password_hashing_and_authentication(self):
        """비밀번호 원문을 저장하지 않고 로그인 검증이 되는지 확인합니다."""
        manager = LoginManager(self.db, NullLogger())
        user = manager.create_user(
            "alice", "A1b2C3d4", "Alice", level="super"
        )
        self.assertEqual(user["level"], "super")
        self.assertNotIn("password_hash", user)
        self.assertIsNotNone(manager.authenticate("alice", "A1b2C3d4"))
        self.assertIsNone(manager.authenticate("alice", "Z9x8W7"))
        with self.assertRaises(ValueError):
            manager.create_user("short", "tiny", "Short")
        with self.assertRaises(ValueError):
            manager.create_user("bad-char", "a1$2c3", "Bad Character")
        self.assertEqual(
            manager.create_user("long-password", "A1b2C3d", "Long")["id"],
            "long-password",
        )
        with self.assertRaises(ValueError):
            manager.create_user("alice", "D4e5F6", "Duplicate")

    def test_email_verification_and_password_reset_codes(self):
        """이메일 코드가 가입 인증과 일회성 비밀번호 재설정에 사용됩니다."""
        manager = LoginManager(self.db, NullLogger())
        sent_codes = []
        manager.send_email_code = lambda email, code: sent_codes.append(code) or True
        manager.create_user(
            "new-user",
            "In1tA2",
            "New User",
            email="new@example.com",
            email_verified=False,
        )
        self.assertIsNone(manager.authenticate("new-user", "In1tA2"))

        self.assertTrue(
            manager.issue_email_code("new-user", "new@example.com", "signup")
        )
        signup_code = sent_codes[-1]
        self.assertEqual(len(signup_code), 10)
        stored_user = self.db.get_row_data(
            DB_USER, TB_USER_LIST, {"id": "new-user"}
        ).iloc[0]
        self.assertEqual(stored_user["token"], signup_code)
        self.assertTrue(
            manager.verify_email_code("new-user", "new@example.com", signup_code)
        )
        self.assertIsNotNone(manager.authenticate("new-user", "In1tA2"))
        self.assertFalse(
            manager.verify_email_code("new-user", "new@example.com", signup_code)
        )

        self.db.update_row_data(
            DB_USER,
            TB_USER_LIST,
            {"id": "new-user"},
            {
                "token_created_at": (
                    datetime.now() - timedelta(minutes=2)
                ).isoformat(timespec="seconds")
            },
        )
        self.assertTrue(
            manager.issue_email_code(
                "new-user", "new@example.com", "password_reset"
            )
        )
        reset_code = sent_codes[-1]
        wrong_code = f"{(int(reset_code) + 1) % (10**10):010d}"
        self.assertFalse(
            manager.reset_password(
                "new-user", "new@example.com", wrong_code, "Up4dat"
            )
        )
        self.assertTrue(
            manager.reset_password(
                "new-user", "new@example.com", reset_code, "Up4dat"
            )
        )
        self.assertIsNone(manager.authenticate("new-user", "In1tA2"))
        self.assertIsNotNone(manager.authenticate("new-user", "Up4dat"))
        self.assertFalse(
            manager.reset_password(
                "new-user", "new@example.com", reset_code, "An0th3"
            )
        )

    def test_login_account_pages_and_recovery_api_flow(self):
        """로그인 도움말 페이지와 가입·인증·비밀번호 재설정 API를 연결합니다."""
        manager = LoginManager(self.db, self.logger)
        manager.create_user(
            "admin", "Adm1n1", "Admin", level="super"
        )
        self.assertIsInstance(manager.mail, MAIL)
        sent_codes = []
        manager.send_email_code = lambda email, code: sent_codes.append(code) or True
        sent_emails = []
        manager.mail.send_mail = (
            lambda email, subject, body: sent_emails.append(
                (email, subject, body)
            )
            or True
        )

        app = FastAPI()
        app.add_middleware(SessionMiddleware, secret_key="test-session-secret")
        app.include_router(login_router)
        app.include_router(user_admin_router)
        app.state.db = self.db
        app.state.login_manager = manager
        app.state.sessions = SessionManager(self.db, self.logger)
        app.state.templates = Jinja2Templates(
            directory=str(Path(__file__).resolve().parents[1] / "APP" / "template")
        )

        with TestClient(app) as client:
            login_page = client.get("/login/")
            self.assertEqual(login_page.status_code, 200)
            self.assertIn(
                f'data-id-remember-days="{Config.LOGIN_ID_REMEMBER_DAYS}"',
                login_page.text,
            )
            self.assertIn("/login/forgot-id", login_page.text)
            self.assertIn("/login/forgot-password", login_page.text)
            self.assertIn("/login/signup", login_page.text)
            self.assertIn("O/T/F/A SCHEDULER", login_page.text)
            self.assertIn("Welcome back!", login_page.text)
            page_titles = {
                "/login/forgot-id": "Find Identity",
                "/login/forgot-password": "Reset Password",
                "/login/signup": "Make Your Account",
                "/login/verify-email": "Verify Email",
            }
            for page, title in page_titles.items():
                page_response = client.get(page)
                self.assertEqual(page_response.status_code, 200)
                self.assertIn("O/T/F/A SCHEDULER", page_response.text)
                self.assertIn(title, page_response.text)
                self.assertIn('data-slide-panel', page_response.text)
                if page == "/login/signup":
                    self.assertIn("가입하기", page_response.text)
                    self.assertNotIn("이메일 인증을 완료해야", page_response.text)
                if page == "/login/forgot-password":
                    self.assertIn('id="reset-complete-form"', page_response.text)
                    self.assertIn('id="reset-complete-form" class="form-stack account-secondary-form" hidden', page_response.text)

            missing_email = client.post(
                "/login/api/register",
                json={
                    "user_id": "no-email",
                    "password": "MemB1r",
                    "name": "No Email",
                    "dept": "Sales",
                    "email": "",
                },
            )
            self.assertEqual(missing_email.status_code, 400)
            invalid_email = client.post(
                "/login/api/register",
                json={
                    "user_id": "invalid-email",
                    "password": "MemB1r",
                    "name": "Invalid Email",
                    "dept": "Sales",
                    "email": "not-an-email",
                },
            )
            self.assertEqual(invalid_email.status_code, 400)
            registered = client.post(
                "/login/api/register",
                json={
                    "user_id": "member",
                    "password": "MemB1r",
                    "name": "Member",
                    "dept": "Sales",
                    "email": "member@example.com",
                },
            )
            self.assertEqual(registered.status_code, 200)
            self.assertEqual(sent_codes, [])
            self.assertEqual(
                self.db.get_row_data(
                    DB_USER, TB_USER_LIST, {"id": "member"}
                ).iloc[0]["email_verified"],
                "Y",
            )
            self.assertIsNotNone(
                manager.authenticate("member", "MemB1r")
            )

            found_ids = client.post(
                "/login/api/forgot-id", json={"name": "Member", "dept": "Sales"}
            )
            self.assertEqual(found_ids.json()["user_ids"], ["member"])
            self.db.update_row_data(
                DB_USER,
                TB_USER_LIST,
                {"id": "member"},
                {
                    "token_created_at": (
                        datetime.now() - timedelta(minutes=2)
                    ).isoformat(timespec="seconds")
                },
            )
            reset_requested = client.post(
                "/login/api/password-reset/request",
                json={"user_id": "member", "email": "member@example.com"},
            )
            self.assertEqual(reset_requested.status_code, 200)
            self.assertNotIn(sent_codes[-1], reset_requested.text)
            reset = client.post(
                "/login/api/password-reset/complete",
                json={
                    "user_id": "member",
                    "email": "member@example.com",
                    "code": sent_codes[-1],
                    "new_password": "UpdA72",
                },
            )
            self.assertEqual(reset.status_code, 200)
            self.db.update_row_data(
                DB_USER,
                TB_USER_LIST,
                {"id": "member"},
                {
                    "token": "1234567890",
                    "token_purpose": "password_reset",
                    "token_expiry": "2099-01-01T00:00:00",
                    "token_created_at": "2026-12-01T00:00:00",
                    "token_attempts": "2",
                },
            )
            login = client.post(
                "/login/api/login",
                json={
                    "user_id": "member",
                    "password": "UpdA72",
                },
            )
            self.assertEqual(login.status_code, 200)
            logged_in_user = self.db.get_row_data(
                DB_USER, TB_USER_LIST, {"id": "member"}
            ).iloc[0]
            self.assertEqual(logged_in_user["token"], "")
            self.assertEqual(logged_in_user["token_purpose"], "")
            self.assertEqual(logged_in_user["token_expiry"], "")
            self.assertEqual(logged_in_user["token_created_at"], "")
            self.assertEqual(logged_in_user["token_attempts"], "0")

            admin_login = client.post(
                "/login/api/login",
                json={"user_id": "admin", "password": "Adm1n1"},
            )
            self.assertEqual(admin_login.status_code, 200)
            create_managed_user = client.post(
                "/user/api/users",
                headers={"X-CSRF-Token": admin_login.json()["csrf_token"]},
                json={
                    "user_id": "managed",
                    "name": "Managed User",
                    "dept": "Sales",
                    "email": "managed@example.com",
                    "password": "Temp12",
                    "level": "general",
                },
            )
            self.assertEqual(create_managed_user.status_code, 200)
            self.assertNotIn("Temp12", create_managed_user.text)
            self.assertEqual(len(sent_emails), 1)
            email, subject, body = sent_emails[0]
            self.assertEqual(email, "managed@example.com")
            self.assertIn("가입 정보", subject)
            self.assertIn("아이디: managed", body)
            self.assertIn("초기 비밀번호: Temp12", body)
            self.assertIn("접속 후 비밀번호 변경을 권장합니다.", body)

    def test_schedule_validation_and_script_scope(self):
        """예약 시간 계산과 실행 파일 경로 제한을 확인합니다."""
        manager = ScheduleManager(self.db, NullLogger())
        cron = manager.validate_schedule(
            {"type": "cron", "cron_hour": 23, "cron_minute": 59}
        )
        now = datetime(2026, 11, 24, 23, 58)
        self.assertEqual(
            manager.next_time(cron, now), datetime(2026, 11, 24, 23, 59)
        )
        interval = manager.validate_schedule(
            {"type": "interval", "interval_hour": 0, "interval_minute": 5}
        )
        self.assertEqual(manager.next_time(interval, now), now + timedelta(minutes=5))
        with self.assertRaises(ValueError):
            manager.validate_schedule(
                {"type": "interval", "interval_hour": 0, "interval_minute": 0}
            )
        with self.assertRaises(ValueError):
            manager.resolve_script("..\\outside.py")
        script = Config.DIR_USER_FILE / "task.py"
        script.parent.mkdir(parents=True)
        script.write_text("print('ok')", encoding="utf-8")
        self.assertEqual(manager.resolve_script("task.py"), script.resolve())

    def test_missing_job_script_disables_schedule_for_job_card(self):
        """작업 카드 조회 시 파일이 없는 예약 작업을 중지하고 다음 시각을 지웁니다."""
        job = {
            "job_id": "missing-script-job",
            "job_file": "missing_task.py",
            "inUse": "Y",
            "next_time": "2026-11-27T01:00:00",
            "history": "[]",
            "owner": "alice",
        }
        self.db.insert_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {
                **job,
                "title": "Missing script",
                "type": "interval",
                "cron_hour": "0",
                "cron_minute": "0",
                "interval_hour": "0",
                "interval_minute": "5",
            },
        )
        updates = CountingJobUpdateManager()
        scheduler = ScheduleManager(self.db, self.logger, updates)
        request = SimpleNamespace(
            app=SimpleNamespace(
                state=SimpleNamespace(
                    scheduler=scheduler,
                    db=self.db,
                    job_updates=updates,
                )
            )
        )

        _prepare_job_for_response(job, request)

        self.assertFalse(job["script_available"])
        self.assertEqual(job["inUse"], "N")
        self.assertEqual(job["next_time"], "")
        stored_job = self.db.get_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {"job_id": "missing-script-job"},
        ).iloc[0]
        self.assertEqual(stored_job["inUse"], "N")
        self.assertEqual(stored_job["next_time"], "")
        self.assertEqual(updates.notifications, 1)

    def test_scheduled_run_with_missing_script_is_recorded_as_failed(self):
        """예약 실행 시 파일 누락 작업을 중지하고 실패 이력을 남깁니다."""
        job = {
            "job_id": "missing-scheduled-job",
            "title": "Missing scheduled script",
            "job_file": "missing_scheduled.py",
            "owner": "alice",
            "type": "interval",
            "cron_hour": "0",
            "cron_minute": "0",
            "interval_hour": "0",
            "interval_minute": "5",
            "inUse": "Y",
            "next_time": "2026-11-27T01:00:00",
            "history": "[]",
        }
        self.db.insert_row_data(DB_SCH, TB_JOB_LIST, job)
        updates = CountingJobUpdateManager()
        scheduler = ScheduleManager(self.db, self.logger, updates)

        with patch(
            "APP.process.scedule_manager.asyncio.create_subprocess_exec",
            new_callable=AsyncMock,
        ) as create_process:
            asyncio.run(scheduler._execute_job(dict(job)))

        stored_job = self.db.get_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {"job_id": job["job_id"]},
        ).iloc[0]
        self.assertEqual(stored_job["inUse"], "N")
        self.assertEqual(stored_job["next_time"], "")
        self.assertTrue(stored_job["last_time"])
        self.assertEqual(json.loads(stored_job["history"])[-1]["status"], "failed")
        self.assertEqual(
            self.db.get_row_count(
                DB_SCH,
                TB_JOB_HISTORY,
                {"job_id": job["job_id"]},
            ),
            1,
        )
        create_process.assert_not_awaited()

    def test_manual_run_with_missing_script_disables_job_without_queueing(self):
        """수동 실행 시 파일이 없으면 예약을 중지하고 실행하지 않습니다."""
        job = {
            "job_id": "missing-manual-job",
            "title": "Missing manual script",
            "job_file": "missing_manual.py",
            "owner": "admin",
            "type": "interval",
            "cron_hour": "0",
            "cron_minute": "0",
            "interval_hour": "0",
            "interval_minute": "5",
            "inUse": "Y",
            "next_time": "2026-11-27T01:00:00",
            "history": "[]",
        }
        self.db.insert_row_data(DB_SCH, TB_JOB_LIST, job)
        updates = CountingJobUpdateManager()
        scheduler = ScheduleManager(self.db, self.logger, updates)
        app = FastAPI()
        app.add_middleware(SessionMiddleware, secret_key="test-secret")
        app.include_router(job_router)

        class TestSessions:
            def current_user(self, _request):
                return {"id": "admin", "name": "Admin", "level": "admin"}

        app.state.sessions = TestSessions()
        app.state.db = self.db
        app.state.scheduler = scheduler
        app.state.job_updates = updates

        @app.get("/test-csrf")
        async def set_test_csrf(request: Request):
            request.session["csrf_token"] = "test-token"
            return {"ok": True}

        with TestClient(app) as client:
            client.get("/test-csrf")
            with patch.object(scheduler, "run_now") as run_now:
                response = client.post(
                    f"/schedule/api/jobs/{job['job_id']}/run",
                    headers={"X-CSRF-Token": "test-token"},
                )

        self.assertEqual(response.status_code, 409)
        run_now.assert_not_called()
        stored_job = self.db.get_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {"job_id": job["job_id"]},
        ).iloc[0]
        self.assertEqual(stored_job["inUse"], "N")
        self.assertEqual(stored_job["next_time"], "")

    def test_user_script_validation_and_creation(self):
        """파일 관리가 코드만 검사하고 안전한 새 Python 파일만 저장하는지 확인합니다."""
        _validate_python_source("task.py", "print('ok')\n")
        with self.assertRaises(HTTPException) as syntax_error:
            _validate_python_source("task.py", "def broken(:\n    pass\n")
        self.assertEqual(syntax_error.exception.status_code, 400)

        with self.assertRaises(HTTPException) as unsafe_name:
            _save_new_script("../outside.py", "print('not saved')\n")
        self.assertEqual(unsafe_name.exception.status_code, 400)
        self.assertFalse((self.root / "outside.py").exists())

        saved_path = _save_new_script("새_작업.py", "print('저장')\n")
        self.assertEqual(saved_path.read_text(encoding="utf-8"), "print('저장')\n")
        with self.assertRaises(HTTPException) as duplicate:
            _save_new_script("새_작업.py", "print('덮어쓰기 안 됨')\n")
        self.assertEqual(duplicate.exception.status_code, 409)
        self.assertEqual(saved_path.read_text(encoding="utf-8"), "print('저장')\n")

    def test_existing_user_script_can_be_updated_and_renamed(self):
        """기존 파일을 수정하고 이름을 바꾸며 다른 파일을 덮어쓰지 않는지 검사합니다."""
        original = _save_new_script("old_task.py", "print('old')\n")
        collision = _save_new_script("taken.py", "print('taken')\n")

        updated = _update_script_file(
            "old_task.py",
            "old_task.py",
            "print('updated')\n",
        )
        self.assertEqual(updated.read_text(encoding="utf-8"), "print('updated')\n")

        renamed = _update_script_file(
            "old_task.py",
            "renamed_task.py",
            "print('renamed')\n",
        )
        self.assertFalse(original.exists())
        self.assertEqual(renamed.read_text(encoding="utf-8"), "print('renamed')\n")
        with self.assertRaises(HTTPException) as duplicate:
            _update_script_file("renamed_task.py", "taken.py", "print('replace')\n")
        self.assertEqual(duplicate.exception.status_code, 409)
        self.assertEqual(collision.read_text(encoding="utf-8"), "print('taken')\n")

    def test_existing_user_script_can_be_updated_and_renamed(self):
        """기존 파일을 수정하고 이름을 바꾸며 다른 파일을 덮어쓰지 않는지 검사합니다."""
        original = _save_new_script("old_task.py", "print('old')\n")
        collision = _save_new_script("taken.py", "print('taken')\n")

        updated = _update_script_file(
            "old_task.py",
            "old_task.py",
            "print('updated')\n",
        )
        self.assertEqual(updated.read_text(encoding="utf-8"), "print('updated')\n")

        renamed = _update_script_file(
            "old_task.py",
            "renamed_task.py",
            "print('renamed')\n",
        )
        self.assertFalse(original.exists())
        self.assertEqual(renamed.read_text(encoding="utf-8"), "print('renamed')\n")
        with self.assertRaises(HTTPException) as duplicate:
            _update_script_file("renamed_task.py", "taken.py", "print('replace')\n")
        self.assertEqual(duplicate.exception.status_code, 409)
        self.assertEqual(collision.read_text(encoding="utf-8"), "print('taken')\n")

    def test_file_manager_api_validates_saves_lists_and_reads_scripts(self):
        """관리자 파일 API가 문법 검사, 저장, 목록 및 코드 조회를 연결하는지 확인합니다."""
        app = FastAPI()
        app.add_middleware(SessionMiddleware, secret_key="test-secret")
        app.include_router(file_manager_router)

        class TestSessions:
            user = {"id": "admin", "name": "Admin", "level": "admin"}

            def current_user(self, _request):
                return self.user

        app.state.sessions = TestSessions()
        app.state.scheduler = ScheduleManager(self.db, self.logger)
        app.state.logger = self.logger
        app.state.templates = Jinja2Templates(directory="APP/template")

        @app.get("/test-csrf")
        async def set_test_csrf(request: Request):
            request.session["csrf_token"] = "test-token"
            return {"ok": True}

        with TestClient(app) as client:
            page = client.get("/files/file_manage")
            self.assertEqual(page.status_code, 200)
            self.assertIn("파일관리", page.text)
            client.get("/test-csrf")
            headers = {"X-CSRF-Token": "test-token"}
            payload = {"filename": "api_task.py", "code": "print('api')\n"}
            invalid = client.post(
                "/files/api/scripts/validate",
                headers=headers,
                json={"filename": "api_task.py", "code": "def broken(:\n"},
            )
            self.assertEqual(invalid.status_code, 400)
            valid = client.post(
                "/files/api/scripts/validate",
                headers=headers,
                json=payload,
            )
            self.assertEqual(valid.status_code, 200)
            saved = client.post(
                "/files/api/scripts",
                headers=headers,
                json=payload,
            )
            self.assertEqual(saved.status_code, 200)
            self.assertIn("api_task.py", client.get("/files/api/scripts").json()["scripts"])
            read = client.get("/files/api/scripts/api_task.py")
            self.assertEqual(read.status_code, 200)
            self.assertEqual(read.json()["code"], payload["code"])
            renamed = client.put(
                "/files/api/scripts/api_task.py",
                headers=headers,
                json={
                    "filename": "renamed_api_task.py",
                    "code": "print('renamed via API')\n",
                },
            )
            self.assertEqual(renamed.status_code, 200)
            self.assertEqual(renamed.json()["filename"], "renamed_api_task.py")
            self.assertEqual(
                client.get("/files/api/scripts/api_task.py").status_code,
                404,
            )
            updated_file = client.get("/files/api/scripts/renamed_api_task.py")
            self.assertEqual(updated_file.status_code, 200)
            self.assertEqual(
                updated_file.json()["code"],
                "print('renamed via API')\n",
            )
            app.state.sessions.user = {
                "id": "general",
                "name": "General",
                "level": "general",
            }
            self.assertEqual(client.get("/files/api/scripts").status_code, 403)
            self.assertEqual(client.get("/files/file_manage").status_code, 403)

    def test_job_log_uses_title_and_preserves_korean_output(self):
        """시작/완료 로그에 작업 제목과 전체 한글 출력을 기록하는지 확인합니다."""
        script = Config.DIR_USER_FILE / "korean_output.py"
        script.parent.mkdir(parents=True)
        script.write_text("print('테스트1' + 'x' * 600)", encoding="utf-8")
        job = {
            "job_id": "opaque-job-id",
            "title": "한글 작업",
            "job_file": script.name,
            "type": "interval",
            "cron_hour": "0",
            "cron_minute": "0",
            "interval_hour": "0",
            "interval_minute": "5",
            "history": "[]",
        }
        self.db.insert_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {
                "job_id": job["job_id"],
                "title": job["title"],
                "job_file": job["job_file"],
                "type": job["type"],
                "cron_hour": job["cron_hour"],
                "cron_minute": job["cron_minute"],
                "interval_hour": job["interval_hour"],
                "interval_minute": job["interval_minute"],
                "history": job["history"],
            },
        )

        updates = CountingJobUpdateManager()
        asyncio.run(
            ScheduleManager(self.db, self.logger, updates)._execute_job(job)
        )

        saved = self.db.get_row_data(
            DB_SCH, TB_JOB_LIST, {"job_id": job["job_id"]}
        ).iloc[0]
        history = json.loads(saved["history"])
        expected_output = "테스트1" + "x" * 600
        self.assertEqual(history[-1]["output"].strip(), expected_output)
        self.assertIn('Job "한글 작업" started', self.logger.messages[0][0])
        completion_log = self.logger.messages[-1][0]
        self.assertIn(
            'Job "한글 작업" completed with status "success"',
            completion_log,
        )
        self.assertIn(expected_output, completion_log)
        self.assertNotIn(job["job_id"], completion_log)
        self.assertEqual(updates.notifications, 2)

    def test_log_retention_does_not_remove_session_logs(self):
        """보존 기간이 지난 앱 로그만 지우는지 확인합니다."""
        manager = LOGGER()
        old_date = (datetime.now().date() - timedelta(days=10)).strftime(
            Config.NAME_FORMAT
        )
        old_app_log = Config.DIR_LOG_APP / f"{old_date}.txt"
        old_session_log = Config.DIR_LOG_SES / f"{old_date}.txt"
        old_app_log.touch()
        old_session_log.touch()
        with patch.object(Config, "FILE_REMAIN_DATE", 7):
            manager._file_delete()
        self.assertFalse(old_app_log.exists())
        self.assertTrue(old_session_log.exists())
        manager.delete_work.stop()

    def test_expired_sessions_are_marked_logged_out(self):
        """세션 만료 정리가 오래된 로그인 기록만 바꾸는지 확인합니다."""
        self.db.insert_row_data(
            DB_USER,
            TB_USER_SESS,
            {
                "session_id": "expired",
                "user_id": "user",
                "login": "Y",
                "start": (
                    datetime.now() - timedelta(days=Config.SESSION_TIME + 1)
                ).isoformat(timespec="seconds"),
                "last_seen": "",
            },
        )
        self.db.insert_row_data(
            DB_USER,
            TB_USER_SESS,
            {
                "session_id": "active",
                "user_id": "user",
                "login": "Y",
                "start": datetime.now().isoformat(timespec="seconds"),
                "last_seen": "",
            },
        )
        sessions = SessionManager(self.db, NullLogger())
        self.assertEqual(sessions.expire_old_sessions(), 1)
        rows = self.db.get_row_data(DB_USER, TB_USER_SESS, {"all": "all"})
        self.assertEqual(
            dict(zip(rows["session_id"], rows["login"])),
            {"expired": "N", "active": "Y"},
        )

    def test_dashboard_summarizes_sessions_users_and_job_runs(self):
        """대시보드가 날짜별 로그, 사용자 구성, 작업 실행을 집계하는지 확인합니다."""
        selected_day = date.today()
        yesterday = selected_day - timedelta(days=1)
        today_file = (
            Config.DIR_LOG_SES
            / f"{selected_day.strftime(Config.NAME_FORMAT)}.txt"
        )
        yesterday_file = (
            Config.DIR_LOG_SES
            / f"{yesterday.strftime(Config.NAME_FORMAT)}.txt"
        )
        today_file.parent.mkdir(parents=True, exist_ok=True)
        today_file.write_text(
            "\n".join(
                [
                    f"{selected_day.isoformat()} 09:00:00 | alice | 접속 | dashboard.html",
                    f"{selected_day.isoformat()} 09:05:00 | alice | 접속 | dashboard.html",
                    f"{selected_day.isoformat()} 10:00:00 | bob | /schedule/job_ui | 접속",
                ]
            ),
            encoding="utf-8",
        )
        yesterday_file.write_text(
            f"{yesterday.isoformat()} 12:00:00 | alice | 접속 | dashboard.html",
            encoding="utf-8",
        )

        self.db.insert_row_data(
            DB_USER,
            TB_USER_LIST,
            {
                "id": "alice",
                "name": "Alice",
                "dept": "Engineering",
                "level": "admin",
            },
        )
        self.db.insert_row_data(
            DB_USER,
            TB_USER_LIST,
            {
                "id": "bob",
                "name": "Bob",
                "dept": "Operations",
                "level": "general",
            },
        )

        run_rows = [
            ("run-today-success", selected_day, 1, "success"),
            ("run-today-timeout", selected_day, 13, "timed out"),
            ("run-yesterday", yesterday, 13, "success"),
        ]
        for run_id, run_day, hour, status in run_rows:
            started_at = datetime(
                run_day.year, run_day.month, run_day.day, hour, 15
            ).isoformat(timespec="seconds")
            self.db.insert_row_data(
                DB_SCH,
                TB_JOB_HISTORY,
                {
                    "run_id": run_id,
                    "job_id": "job-1",
                    "title": "백업 작업",
                    "owner": "alice",
                    "started_at": started_at,
                    "finished_at": started_at,
                    "status": status,
                    "output": "",
                },
            )

        summary = DashboardManager(self.db).get_summary(
            date_text=selected_day.isoformat(),
            days=7,
        )

        self.assertEqual(summary["total_users"], 2)
        self.assertEqual(summary["runs_today"], 2)
        self.assertEqual(summary["daily_access"][-1]["unique_users"], 2)
        self.assertEqual(summary["daily_access"][-2]["unique_users"], 1)

        page_rows = {row["page"]: row for row in summary["page_access"]}
        self.assertEqual(page_rows["dashboard.html"]["unique_users"], 1)
        self.assertEqual(page_rows["dashboard.html"]["visits"], 2)
        self.assertEqual(page_rows["/schedule/job_ui"]["unique_users"], 1)

        daily_page_rows = summary["daily_page_access"]
        self.assertEqual(len(daily_page_rows), 7)
        selected_pages = {
            row["page"]: row for row in daily_page_rows[-1]["pages"]
        }
        self.assertEqual(selected_pages["dashboard.html"]["unique_users"], 1)
        self.assertEqual(selected_pages["dashboard.html"]["visits"], 2)
        yesterday_pages = {
            row["page"]: row for row in daily_page_rows[-2]["pages"]
        }
        self.assertEqual(yesterday_pages["dashboard.html"]["unique_users"], 1)
        self.assertEqual(yesterday_pages["dashboard.html"]["visits"], 1)
        self.assertTrue(
            all(row["visits"] == 0 for row in daily_page_rows[0]["pages"])
        )

        hourly_rows = {row["hour"]: row["runs"] for row in summary["hourly_runs"]}
        self.assertEqual(hourly_rows[1], 1)
        self.assertEqual(hourly_rows[13], 1)

        heatmap_rows = summary["hourly_heatmap"]
        self.assertEqual(len(heatmap_rows), 7)
        self.assertEqual(heatmap_rows[-1]["hours"][1], 1)
        self.assertEqual(heatmap_rows[-1]["hours"][13], 1)
        self.assertEqual(heatmap_rows[-2]["hours"][13], 1)
        self.assertTrue(all(count == 0 for count in heatmap_rows[0]["hours"]))

        job_row = summary["job_runs"][0]
        self.assertEqual(job_row["title"], "백업 작업")
        self.assertEqual(job_row["owner"], "Alice")
        self.assertEqual(job_row["runs"], 2)
        self.assertEqual(job_row["successes"], 1)
        self.assertEqual(job_row["failures"], 1)

    def test_websocket_job_updates_keep_latest_event_and_unsubscribe(self):
        """느린 화면에는 최신 변경 알림만 남기고 연결 종료 후에는 알리지 않습니다."""

        async def receive_message() -> Message:
            return {"type": "websocket.disconnect", "code": 1000}

        async def send_message(_message: Message) -> None:
            _ = _message
            return None

        async def check_notifications():
            websocket = WebSocket(
                {"type": "websocket"},
                receive_message,
                send_message,
            )
            other_websocket = WebSocket(
                {"type": "websocket"},
                receive_message,
                send_message,
            )
            manager = JobUpdateManager()
            message_queue = manager.subscribe(
                websocket,
                {"id": "alice", "level": "general"},
            )
            other_queue = manager.subscribe(
                other_websocket,
                {"id": "bob", "level": "general"},
            )

            self.assertEqual(
                message_queue.get_nowait(),
                {"type": "jobs_refresh"},
            )
            self.assertEqual(
                other_queue.get_nowait(),
                {"type": "jobs_refresh"},
            )
            manager.notify_job_changed("job-1", "alice")
            manager.notify_job_changed("job-2", "alice")
            self.assertEqual(message_queue.qsize(), 1)
            self.assertEqual(
                message_queue.get_nowait(),
                {
                    "type": "jobs_changed",
                    "changes": {"job-1": "updated", "job-2": "updated"},
                },
            )
            self.assertTrue(other_queue.empty())

            manager.unsubscribe(websocket)
            manager.notify_job_changed("job-3", "alice")
            self.assertTrue(message_queue.empty())
            self.assertTrue(other_queue.empty())

        asyncio.run(check_notifications())


if __name__ == "__main__":
    unittest.main()
