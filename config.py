"""프로젝트 경로와 실행 설정을 한곳에서 관리합니다."""

import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent
# .env에 적힌 환경 변수도 os.getenv()로 읽을 수 있게 불러옵니다.
load_dotenv(ROOT_DIR / ".env")


class Config:
    # 앱에서 공통으로 사용하는 폴더 경로입니다.
    name = "config"

    ROOT_DIR = ROOT_DIR
    DIR_DB = ROOT_DIR / "DB"
    DIR_LOG_APP = ROOT_DIR / "LOG" / "app"
    DIR_LOG_SES = ROOT_DIR / "LOG" / "session"
    DIR_USER_FILE = ROOT_DIR / "JOB_FILES"

    # 아래 값들은 환경 변수로 바꾸지 않는 기본 설정입니다.
    UNIQ_COL = ["job_id", "id", "session_id"]

    # 환경 변수에 값을 적으면 기본값 대신 그 값을 사용합니다.
    FILE_REMAIN_DATE = int(os.getenv("LOG_RETAIN_DAYS", "7"))
    NAME_FORMAT = "%Y-%m-%d"
    TIME_FORMAT = "%Y-%m-%d %H:%M:%S.%f"
    TIME_DELETE = int(os.getenv("LOG_DELETE_HOUR", "1"))

    SESSION_TIME = int(os.getenv("SESSION_DAYS", "7"))
    LOGIN_ID_REMEMBER_DAYS = max(
        0, int(os.getenv("LOGIN_ID_REMEMBER_DAYS", str(SESSION_TIME)))
    )
    # 임의 키는 앱을 실행할 때마다 달라질 수 있습니다.
    # 계속 같은 로그인 세션을 유지하려면 .env에 APP_SECRET_KEY를 설정하세요.
    SECRET_KEY = os.getenv("APP_SECRET_KEY") or secrets.token_urlsafe(48)
    # HTTPS 서비스에서만 쿠키를 보내려면 COOKIE_SECURE=true로 설정합니다.
    COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").strip().lower() in {
        "1",
        "true",
        "yes",
    }

    APP_HOST = os.getenv("APP_HOST", "127.0.0.1")
    APP_PORT = int(os.getenv("APP_PORT", "8000"))
    JOB_TIMEOUT_SECONDS = int(os.getenv("JOB_TIMEOUT_SECONDS", "3600"))
    SCHEDULER_POLL_SECONDS = 1
