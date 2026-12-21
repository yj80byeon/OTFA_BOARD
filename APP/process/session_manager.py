"""로그인 상태를 쿠키와 DB에 기록하고 확인합니다."""

import hmac
import secrets
from contextlib import closing
from datetime import datetime, timedelta
from typing import Any

from fastapi import HTTPException, Request
from starlette.requests import HTTPConnection

from config import Config
from APP.process.db_config import DB_USER, TB_USER_LIST, TB_USER_SESS
from APP.process.db_manager import DBM


class SessionManager:
    """브라우저의 로그인 쿠키와 DB 세션 정보를 함께 관리합니다."""

    def __init__(self, db: DBM, logger: Any):
        self.db = db
        self.log = logger

    def expire_old_sessions(self) -> int:
        """설정 기간보다 오래된 로그인 기록을 로그아웃 상태로 바꿉니다."""
        cutoff = (
            datetime.now() - timedelta(days=Config.SESSION_TIME)
        ).isoformat(timespec="seconds")
        with closing(self.db.get_db(DB_USER)) as connection:
            # 브라우저 쿠키가 만료된 뒤에도 DB에 로그인 상태가 남지 않게 정리합니다.
            cursor = connection.execute(
                f'UPDATE "{TB_USER_SESS}" SET login = ? '
                "WHERE login = ? AND start < ?",
                ("N", "Y", cutoff),
            )
            connection.commit()
            return cursor.rowcount

    def start(self, request: Request, user: dict[str, str]) -> str:
        """로그인할 때 새 세션 ID와 CSRF 토큰을 만들어 브라우저에 넣습니다."""
        # 기존 세션이 있으면 먼저 종료한 뒤 새 세션을 시작합니다.
        self.end(request)
        session_id = secrets.token_urlsafe(32)
        now = datetime.now().isoformat(timespec="seconds")

        # 서버 DB에도 현재 세션을 기록해 로그인/로그아웃 여부를 확인합니다.
        self.db.insert_row_data(
            DB_USER,
            TB_USER_SESS,
            {
                "session_id": session_id,
                "user_id": user["id"],
                "login": "Y",
                "start": now,
                "last_seen": now,
            },
        )
        request.session.clear()
        csrf_token = secrets.token_urlsafe(32)
        request.session["session_id"] = session_id
        request.session["user_id"] = user["id"]
        request.session["csrf_token"] = csrf_token
        self.log.session_msg(user["id"], "login")
        return csrf_token

    def end(self, request: Request) -> None:
        """현재 세션의 DB 상태를 로그아웃으로 바꾸고 쿠키 내용을 비웁니다."""
        session_id = request.session.get("session_id")
        user_id = request.session.get("user_id")
        if session_id:
            now = datetime.now().isoformat(timespec="seconds")
            self.db.update_row_data(
                DB_USER,
                TB_USER_SESS,
                {"session_id": session_id},
                {"login": "N", "last_seen": now},
            )
        request.session.clear()
        if user_id:
            self.log.session_msg(str(user_id), "logout")

    def current_user(self, request: HTTPConnection) -> dict[str, str] | None:
        """HTTP 요청이나 웹소켓의 세션을 확인해 현재 로그인 사용자를 찾습니다."""
        user_id = request.session.get("user_id")
        session_id = request.session.get("session_id")
        if not user_id or not session_id:
            return None

        # 쿠키에 적힌 세션이 DB에서도 로그인 상태인지 확인합니다.
        sessions = self.db.get_row_data(
            DB_USER,
            TB_USER_SESS,
            {"session_id": session_id, "user_id": user_id, "login": "Y"},
        )
        if sessions.empty:
            request.session.clear()
            return None

        # 세션이 살아 있어도 사용자 계정이 삭제되었다면 로그아웃 처리합니다.
        users = self.db.get_row_data(DB_USER, TB_USER_LIST, {"id": user_id})
        if users.empty:
            request.session.clear()
            return None
        now = datetime.now().isoformat(timespec="seconds")
        self.db.update_row_data(
            DB_USER,
            TB_USER_SESS,
            {"session_id": session_id},
            {"last_seen": now},
        )

        # 화면에서는 비밀번호 해시 등 민감한 DB 정보를 반환하지 않습니다.
        user = users.iloc[0]
        safe_user = {}
        safe_user["id"] = str(user["id"])
        safe_user["name"] = str(user["name"])
        safe_user["dept"] = str(user["dept"])
        safe_user["level"] = str(user["level"])
        # 과제 모달의 라인/분임조 기본 선택에 쓰는 소속 정보입니다.
        safe_user["line"] = str(user["line"])
        safe_user["sdwt"] = str(user["sdwt"])
        return safe_user


def require_csrf(request: Request) -> None:
    """상태를 바꾸는 요청에 로그인 세션의 CSRF 토큰이 있는지 검사합니다."""
    expected = request.session.get("csrf_token", "")
    supplied = request.headers.get("x-csrf-token", "")

    # 쿠키만 자동으로 전송하는 위조 요청은 올바른 토큰을 알 수 없습니다.
    if not expected or not supplied or not hmac.compare_digest(expected, supplied):
        raise HTTPException(status_code=403, detail="요청 토큰이 만료되었습니다. 새로고침해 주세요.")