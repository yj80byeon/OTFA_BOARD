"""날짜별 앱 로그와 사용자 로그인/접속 로그를 저장합니다."""

import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from config import Config


class _LogDeleteWorker:
    """정해진 시각에 오래된 앱 로그를 지우는 백그라운드 작업입니다."""

    def __init__(self, logger: "LOGGER"):
        self.logger = logger
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        # 이미 실행 중인 삭제 스레드가 있으면 하나 더 만들지 않습니다.
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(
            target=self._run, name="log-retention", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2)

    def _run(self) -> None:
        # 잘못된 시간 설정으로 스레드가 계속 대기하지 않게 범위를 검사합니다.
        hour = Config.TIME_DELETE
        if not 0 <= hour <= 23:
            self.logger.msg("LOG_DELETE_HOUR must be between 0 and 23", "LOGGER")
            return
        while not self._stop.is_set():
            now = datetime.now()

            # 오늘의 삭제 시각을 계산하고, 이미 지났으면 다음 날로 미룹니다.
            next_run = now.replace(hour=hour, minute=0, second=0, microsecond=0)
            if next_run <= now:
                next_run += timedelta(days=1)

            # stop()이 호출되면 대기 중에도 바로 깨어나 종료합니다.
            if self._stop.wait((next_run - now).total_seconds()):
                return
            try:
                self.logger._file_delete()
            except OSError as error:
                self.logger.msg(f"Log retention failed: {error}", "LOGGER")


class LOGGER:
    """두 종류의 일별 로그 파일에 한 줄씩 기록합니다."""

    def __init__(self):
        self.name = "MAIN"
        self._lock = threading.Lock()
        self.delete_work = _LogDeleteWorker(self)
        self._file_create()

    @staticmethod
    def _today_file(directory: Path) -> Path:
        return directory / f"{datetime.now().strftime(Config.NAME_FORMAT)}.txt"

    def _file_create(self) -> None:
        """로그 폴더와 오늘 날짜의 빈 로그 파일을 준비합니다."""
        for directory in (Config.DIR_LOG_APP, Config.DIR_LOG_SES):
            directory.mkdir(parents=True, exist_ok=True)
            self._today_file(directory).touch(exist_ok=True)

    def _file_delete(self) -> None:
        """보존 기간이 지난 앱 로그를 지웁니다. 세션 로그는 지우지 않습니다."""
        Config.DIR_LOG_APP.mkdir(parents=True, exist_ok=True)
        cutoff = datetime.now().date() - timedelta(days=Config.FILE_REMAIN_DATE)
        for path in Config.DIR_LOG_APP.glob("*.txt"):
            try:
                # 파일명이 날짜 형식이 아닌 파일은 삭제 대상에서 제외합니다.
                file_date = datetime.strptime(path.stem, Config.NAME_FORMAT).date()
            except ValueError:
                continue
            if file_date < cutoff:
                path.unlink()

    @staticmethod
    def _clean(value: Any) -> str:
        # 줄바꿈 문자를 제거해 로그 한 건이 여러 줄로 섞이지 않게 합니다.
        return str(value).replace("\r", " ").replace("\n", " ").strip()

    def msg(self, message: str, nick: str = "NAME") -> None:
        """앱 내부 동작을 LOG/app 폴더의 오늘 파일에 기록합니다."""
        self._file_create()
        timestamp = datetime.now().strftime(Config.TIME_FORMAT)[:-3]

        # 담당자 이름은 최대 10자로 맞춰 로그를 보기 쉽게 정렬합니다.
        actor = self._clean(nick)[:10].ljust(10, ".")
        line = f"{timestamp} |{actor}| {self._clean(message)}\n"
        with self._lock:
            with self._today_file(Config.DIR_LOG_APP).open(
                "a", encoding="utf-8"
            ) as output:
                output.write(line)

    def session_msg(self, user_id: str, action: str, page: str = "") -> None:
        """사용자 로그인, 로그아웃, 페이지 접속을 LOG/session에 기록합니다."""
        self._file_create()
        timestamp = datetime.now().strftime(Config.TIME_FORMAT)[:-3]
        line = (
            f"{timestamp} | {self._clean(user_id)} | "
            f"{self._clean(action)} | {self._clean(page)}\n"
        )
        with self._lock:
            with self._today_file(Config.DIR_LOG_SES).open(
                "a", encoding="utf-8"
            ) as output:
                output.write(line)
