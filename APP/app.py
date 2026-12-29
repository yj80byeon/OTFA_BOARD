"""FastAPI 앱을 만들고 DB, 화면, API, 백그라운드 작업을 연결합니다."""

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware

from config import Config
from APP.process.dashboard_manager import DashboardManager
from APP.process.db_manager import DBM
from APP.process.db_seed import seed_default_data
from APP.process.log_manager import LOGGER
from APP.process.login_manager import LoginManager
from APP.process.mail_manager import MAIL
from APP.process.job_update_manager import JobUpdateManager
from APP.process.scedule_manager import ScheduleManager
from APP.process.session_manager import SessionManager
from APP.router.scheduler_ui.router import router as scheduler_ui_router
from APP.router.user_manage.router import router as user_manage_router
from APP.router.log_view.router import router as log_view_router
from APP.router.dashboard.router import router as dashboard_router
from APP.router.file_ui.router import router as file_ui_router
from APP.router.login.router import router as login_router
from APP.router.task_manager.router import (
    ensure_default_params,
    router as task_manager_router,
)
from APP.router.tool_kit.router import router as tool_kit_router


class RevalidatingStaticFiles(StaticFiles):
    """정적 파일에 "항상 변경 확인" 캐시 정책(Cache-Control: no-cache)을 적용합니다.

    브라우저가 캐시본을 쓰기 전 매번 서버에 "이 파일 바뀌었냐"고 물어봅니다
    (StaticFiles가 보내는 ETag/Last-Modified 사용). 변경이 없으면 304(본문 재전송
    없음, 빠름), 있으면 즉시 새 파일을 받습니다. 덕분에 템플릿 링크에 ?v=N 같은
    캐시버전 접미사가 필요 없습니다 — 파일을 고치고 새로고침하면 바로 반영됩니다.
    """

    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


def create_app() -> FastAPI:
    # 앱에서 공통으로 사용할 기능들을 먼저 만듭니다.
    logger = LOGGER()
    logger.msg(f"{'▨' * 30} SCHEDULER APP START {'▨' * 30}")
    db = DBM(logger)
    db.initial_DBS()
    # 테이블 초기화 후 db_config에 정의된 기본 데이터(시드)를 채웁니다.
    seed_default_data(db)
    # 테이블 초기화 후 목표년도(target_year) 등 화면 파라미터 기본값을 채웁니다.
    ensure_default_params(db)
    mail_manager = MAIL(logger)
    login_manager = LoginManager(db, logger, mail_manager)
    login_manager.ensure_bootstrap_admin()
    sessions = SessionManager(db, logger)
    sessions.expire_old_sessions()
    job_updates = JobUpdateManager()
    scheduler = ScheduleManager(db, logger, job_updates)
    dashboard_manager = DashboardManager(db)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        # 서버가 시작될 때 로그 정리와 예약 확인 작업을 시작합니다.
        application.state.logger.delete_work.start()
        await application.state.scheduler.start()
        try:
            # 이 지점에서 서버가 요청을 받을 준비가 됩니다.
            yield
        finally:
            # 서버를 종료할 때 백그라운드 작업도 정리합니다.
            await application.state.scheduler.stop()
            application.state.logger.delete_work.stop()

    # FastAPI 객체가 웹 앱의 출발점입니다.
    app = FastAPI(
        title="Local Python Scheduler",
        description="Schedule Python scripts stored in USER_FILE.",
        lifespan=lifespan,
    )
    app.add_middleware(
        SessionMiddleware,
        secret_key=Config.SECRET_KEY,
        session_cookie="scheduler_session",
        max_age=Config.SESSION_TIME * 24 * 60 * 60,
        same_site="lax",
        https_only=Config.COOKIE_SECURE,
    )

    # 라우터나 미들웨어에서 재사용할 객체를 app.state에 보관합니다.
    app.state.logger = logger
    app.state.db = db
    app.state.mail_manager = mail_manager
    app.state.login_manager = login_manager
    app.state.sessions = sessions
    app.state.scheduler = scheduler
    app.state.job_updates = job_updates
    app.state.dashboard_manager = dashboard_manager
    app.state.templates = Jinja2Templates(
        directory=str(Path(__file__).resolve().parent / "template")
    )

    # CSS, JavaScript 같은 정적 파일은 /static 주소로 제공합니다.
    # (RevalidatingStaticFiles: 캐시본 사용 전 항상 서버에 변경 여부를 재확인합니다)
    static_dir = Path(__file__).resolve().parent / "static"
    app.mount(
        "/static",
        RevalidatingStaticFiles(directory=str(static_dir)),
        name="static",
    )

    # 기능별 URL과 함수를 FastAPI 앱에 등록합니다.
    app.include_router(login_router)
    app.include_router(scheduler_ui_router)
    app.include_router(user_manage_router)
    app.include_router(log_view_router)
    app.include_router(dashboard_router)
    app.include_router(file_ui_router)
    app.include_router(task_manager_router)
    app.include_router(tool_kit_router)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        # 실제 페이지/API 응답을 먼저 만든 뒤 브라우저 보안 헤더를 추가합니다.
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; img-src 'self' data:; connect-src 'self'; "
            "frame-ancestors 'none'",
        )
        return response

    @app.get("/", include_in_schema=False)
    async def index(request: Request):
        # 로그인 상태에 따라 첫 화면을 다르게 보냅니다.
        user = sessions.current_user(request)
        if user:
            logger.session_msg(user["id"], "접속", "index.html")
            # Home(루트) 접속 시 부서과제 관리로 보냅니다.
            return RedirectResponse("/task_manager/dept", status_code=303)
        return RedirectResponse("/login/", status_code=303)

    return app


app = create_app()
