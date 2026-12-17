"""예약 시각을 계산하고 Python 작업 파일을 실행합니다."""

import asyncio
import json
import locale
import os
import sqlite3
import sys
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from config import Config
from APP.process.db_config import DB_SCH, TB_JOB_HISTORY, TB_JOB_LIST
from APP.process.db_manager import DBM
from APP.process.job_update_manager import JobUpdateManager


class ScheduleManager:
    """DB의 예약 작업을 주기적으로 확인하고 실행하는 관리자입니다."""

    def __init__(
        self,
        db: DBM,
        logger: Any,
        job_updates: JobUpdateManager | None = None,
    ):
        self.db = db
        self.log = logger
        self.job_updates = job_updates

        # _task는 예약 시각을 계속 확인하는 반복 작업입니다.
        self._task: asyncio.Task[None] | None = None

        # _running에는 현재 실행 중인 작업 ID와 비동기 실행 객체를 저장합니다.
        self._running: dict[str, asyncio.Task[None]] = {}

        # 한 번에 너무 많은 사용자 스크립트가 실행되지 않게 최대 4개로 제한합니다.
        self._semaphore = asyncio.Semaphore(4)

    @staticmethod
    def _int_value(value: Any, field: str, minimum: int, maximum: int) -> int:
        """입력값이 숫자이고 허용 범위 안에 있는지 확인합니다."""
        try:
            result = int(value)
        except (TypeError, ValueError) as error:
            raise ValueError(f"{field} 값을 확인해 주세요.") from error
        if not minimum <= result <= maximum:
            raise ValueError(f"{field} 값은 {minimum}~{maximum} 사이여야 합니다.")
        return result

    @classmethod
    def validate_schedule(cls, values: dict[str, Any]) -> dict[str, str]:
        """예약 종류에 따라 필요한 시간/간격 값만 검증해 반환합니다."""
        schedule_type = str(values.get("type", ""))
        if schedule_type == "cron":
            hour = cls._int_value(values.get("cron_hour"), "실행 시", 0, 23)
            minute = cls._int_value(values.get("cron_minute"), "실행 분", 0, 59)
            return {
                "type": "cron",
                "cron_hour": str(hour),
                "cron_minute": str(minute),
                "interval_hour": "0",
                "interval_minute": "0",
            }
        if schedule_type == "interval":
            hours = cls._int_value(
                values.get("interval_hour", 0), "간격(시간)", 0, 8760
            )
            minutes = cls._int_value(
                values.get("interval_minute", 0), "간격(분)", 0, 59
            )
            if hours * 60 + minutes == 0:
                raise ValueError("실행 간격은 1분 이상이어야 합니다.")
            return {
                "type": "interval",
                "cron_hour": "0",
                "cron_minute": "0",
                "interval_hour": str(hours),
                "interval_minute": str(minutes),
            }
        raise ValueError("실행 방식은 cron 또는 interval이어야 합니다.")

    @staticmethod
    def next_time(schedule: dict[str, Any], now: datetime | None = None) -> datetime:
        """현재 시각을 기준으로 작업의 다음 실행 시각을 계산합니다."""
        if now is None:
            now = datetime.now()

        if schedule["type"] == "interval":
            # 간격 예약: 시간과 분을 모두 분 단위로 바꿔 더합니다.
            minutes = int(schedule["interval_hour"]) * 60 + int(
                schedule["interval_minute"]
            )
            return now + timedelta(minutes=minutes)

        # 매일 지정 시각 예약: 오늘 시각이 이미 지났으면 내일로 예약합니다.
        run_at = now.replace(
            hour=int(schedule["cron_hour"]),
            minute=int(schedule["cron_minute"]),
            second=0,
            microsecond=0,
        )
        if run_at <= now:
            run_at += timedelta(days=1)
        return run_at

    def available_scripts(self) -> list[str]:
        """USER_FILE 폴더의 실행 가능한 .py 파일 이름을 반환합니다."""
        Config.DIR_USER_FILE.mkdir(parents=True, exist_ok=True)
        scripts = []
        for path in Config.DIR_USER_FILE.glob("*.py"):
            if not path.is_file():
                continue
            try:
                self.resolve_script(path.name)
            except (OSError, ValueError):
                continue
            scripts.append(path.name)
        return sorted(scripts)

    def resolve_script(self, filename: str) -> Path:
        """선택한 파일이 USER_FILE 바로 아래에 있는 Python 파일인지 확인합니다."""
        if not filename or Path(filename).name != filename or not filename.endswith(".py"):
            raise ValueError("USER_FILE 폴더의 Python 파일만 선택할 수 있습니다.")
        root = Config.DIR_USER_FILE.resolve()
        candidate = (root / filename).resolve(strict=True)
        if not candidate.is_file() or candidate.parent != root:
            raise ValueError("선택한 스크립트 경로가 올바르지 않습니다.")
        return candidate

    def resolve_job_script(self, job: dict[str, Any]) -> Path:
        """작업 파일을 찾고, 파일이 없으면 해당 예약을 중지합니다."""
        try:
            script = self.resolve_script(str(job.get("job_file", "")))
        except (OSError, ValueError):
            job["script_available"] = False
            if job.get("inUse") == "Y" or job.get("next_time"):
                values = {
                    "inUse": "N",
                    "next_time": "",
                    "updated_at": datetime.now().isoformat(timespec="seconds"),
                }
                changed_rows = self.db.update_row_data(
                    DB_SCH,
                    TB_JOB_LIST,
                    {"job_id": str(job["job_id"])},
                    values,
                )
                job.update(values)
                if changed_rows and self.job_updates is not None:
                    self.job_updates.notify_job_changed(
                        str(job["job_id"]),
                        str(job.get("owner", "")),
                    )
            raise

        job["script_available"] = True
        return script

    async def start(self) -> None:
        """앱이 시작될 때 예약 확인 반복 작업을 한 번 실행합니다."""
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run_loop(), name="job-scheduler")
            self.log.msg("Scheduler started", "SCHEDULER")

    async def stop(self) -> None:
        """앱 종료 시 예약 확인과 실행 중인 작업을 정리합니다."""
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        tasks = list(self._running.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._running.clear()

    def run_now(self, job: dict[str, Any]) -> None:
        """웹 요청에서 선택한 작업을 기다리지 않고 즉시 실행시킵니다."""
        job_id = str(job["job_id"])
        if job_id in self._running:
            raise ValueError("이 작업은 이미 실행 중입니다.")

        # create_task는 함수를 백그라운드에서 시작하고 즉시 다음 줄로 넘어갑니다.
        task = asyncio.create_task(self._execute_job(job), name=f"manual-job-{job_id}")
        self._running[job_id] = task
        display_name = self._job_display_name(job)
        owner_id = str(job.get("owner", ""))

        # 작업이 끝났을 때 실행 목록에서 지우도록 완료 함수를 연결합니다.
        def when_manual_job_finishes(completed_task: asyncio.Task[None]) -> None:
            self._job_finished(job_id, completed_task, display_name, owner_id)

        task.add_done_callback(when_manual_job_finishes)

    @staticmethod
    def _job_display_name(job: dict[str, Any]) -> str:
        """로그에는 알아보기 어려운 ID 대신 사용자가 정한 작업 제목을 씁니다."""
        title = str(job.get("title", "")).strip()
        if title:
            return title
        return str(job.get("job_id", "unknown"))

    def _job_finished(
        self,
        job_id: str,
        task: asyncio.Task[None],
        display_name: str,
        owner_id: str,
    ) -> None:
        """완료된 작업을 실행 목록에서 빼고 예상치 못한 오류를 기록합니다."""
        self._running.pop(job_id, None)
        if self.job_updates is not None:
            self.job_updates.notify_job_changed(job_id, owner_id)
        if task.cancelled():
            return
        error = task.exception()
        if error is not None:
            # 실행 함수 안에서 처리하지 못한 오류가 있으면 로그로 남깁니다.
            self.log.msg(
                f'Job "{display_name}" failed unexpectedly: {error}', "SCHEDULER"
            )

    async def _run_loop(self) -> None:
        """DB에서 매초 실행 시각이 된 작업이 있는지 확인합니다."""
        while True:
            now = datetime.now()
            try:
                # inUse가 Y인 작업만 실행 후보로 가져옵니다.
                jobs = self.db.get_row_data(DB_SCH, TB_JOB_LIST, {"inUse": "Y"})
            except sqlite3.Error as error:
                self.log.msg(f"Scheduler database read failed: {error}", "SCHEDULER")
                await asyncio.sleep(Config.SCHEDULER_POLL_SECONDS)
                continue
            # DataFrame을 한 행씩 읽을 수 있는 파이썬 사전 목록으로 바꿉니다.
            job_records = jobs.to_dict(orient="records")
            for job in job_records:
                job_id = str(job["job_id"])
                # 이미 실행 중인 작업을 또 시작하지 않습니다.
                if job_id in self._running:
                    continue
                try:
                    # DB의 날짜 문자열을 datetime으로 바꿔 현재 시각과 비교합니다.
                    due = datetime.fromisoformat(str(job["next_time"])) <= now
                except ValueError:
                    self.log.msg(
                        f'Invalid next_time for job "{self._job_display_name(job)}"',
                        "SCHEDULER",
                    )
                    continue
                if due:
                    # 예약 시각이 된 작업은 별도의 비동기 작업으로 실행합니다.
                    task = asyncio.create_task(
                        self._execute_job(job), name=f"scheduled-job-{job_id}"
                    )
                    self._running[job_id] = task

                    # 작업이 끝나면 딕셔너리에서 빼도록 완료 함수를 연결합니다.
                    display_name = self._job_display_name(job)
                    owner_id = str(job.get("owner", ""))

                    def when_scheduled_job_finishes(
                        completed_task: asyncio.Task[None],
                        finished_job_id: str = job_id,
                        finished_job_name: str = display_name,
                        finished_owner_id: str = owner_id,
                    ) -> None:
                        # 기본값에 현재 작업 ID/이름/소유자를 저장해 둡니다.
                        # 그래야 반복문이 다음 작업으로 넘어가도 이름이 바뀌지 않습니다.
                        self._job_finished(
                            finished_job_id,
                            completed_task,
                            finished_job_name,
                            finished_owner_id,
                        )

                    task.add_done_callback(when_scheduled_job_finishes)
            await asyncio.sleep(Config.SCHEDULER_POLL_SECONDS)

    async def _execute_job(self, job: dict[str, Any]) -> None:
        """스크립트를 실행하고 시작/종료 시각과 결과를 DB 및 로그에 저장합니다."""
        job_id = str(job["job_id"])
        display_name = self._job_display_name(job)
        started = datetime.now()
        self.log.msg(f'Job "{display_name}" started', "SCHEDULER")

        # DB에는 예약 값이 문자열로 저장되어 있어 필요한 값만 새 사전에 복사합니다.
        schedule = {}
        schedule["type"] = job["type"]
        schedule["cron_hour"] = job["cron_hour"]
        schedule["cron_minute"] = job["cron_minute"]
        schedule["interval_hour"] = job["interval_hour"]
        schedule["interval_minute"] = job["interval_minute"]
        output = ""
        status = "success"
        try:
            script = self.resolve_job_script(job)
        except (OSError, ValueError) as error:
            script = None
            status = "failed"
            output = str(error)
            self.db.update_row_data(
                DB_SCH,
                TB_JOB_LIST,
                {"job_id": job_id},
                {"last_time": started.isoformat(timespec="seconds")},
            )
        else:
            next_time = self.next_time(schedule, started).isoformat(
                timespec="seconds"
            )
            self.db.update_row_data(
                DB_SCH,
                TB_JOB_LIST,
                {"job_id": job_id},
                {
                    "last_time": started.isoformat(timespec="seconds"),
                    "next_time": next_time,
                },
            )
            if self.job_updates is not None:
                self.job_updates.notify_job_changed(
                    job_id,
                    str(job.get("owner", "")),
                )

        if script is not None:
            # 동시에 실행하는 사용자 스크립트 수를 4개로 제한합니다.
            async with self._semaphore:
                process: asyncio.subprocess.Process | None = None
                stdout_task: asyncio.Task[bytes] | None = None
                stderr_task: asyncio.Task[bytes] | None = None
                try:
                    process = await asyncio.create_subprocess_exec(
                        sys.executable,
                        "-u",
                        str(script),
                        cwd=str(Config.DIR_USER_FILE),
                        env={
                            **os.environ,
                            "PYTHONIOENCODING": "utf-8",
                            "PYTHONUTF8": "1",
                        },
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                    )

                    # 표준 출력(stdout)과 오류 출력(stderr)을 동시에 읽습니다.
                    stdout_task = asyncio.create_task(
                        self._capture_output(process.stdout)
                    )
                    stderr_task = asyncio.create_task(
                        self._capture_output(process.stderr)
                    )
                    try:
                        # 오래 멈춰 있는 스크립트는 제한 시간이 지나면 종료합니다.
                        await asyncio.wait_for(
                            process.wait(), timeout=Config.JOB_TIMEOUT_SECONDS
                        )
                    except asyncio.TimeoutError:
                        status = "timed out"
                        process.kill()
                        await process.wait()

                    # 두 출력 스트림을 모두 모은 후 사람이 읽을 수 있는 문자열로 바꿉니다.
                    stdout, stderr = await asyncio.gather(stdout_task, stderr_task)
                    output = self._decode_output(stdout + stderr)
                    if process.returncode and status == "success":
                        status = f"failed (exit {process.returncode})"
                except asyncio.CancelledError:
                    # 앱을 종료할 때 자식 프로세스도 남지 않도록 함께 종료합니다.
                    if process is not None and process.returncode is None:
                        process.kill()
                        await process.wait()
                    if stdout_task and stderr_task:
                        await asyncio.gather(
                            stdout_task, stderr_task, return_exceptions=True
                        )
                    raise
                except OSError as error:
                    status = f"failed ({error})"

        finished = datetime.now()
        history = self._history(job.get("history", ""))

        # 실행 결과는 JSON 문자열로 저장하고, 최근 10건만 남깁니다.
        one_run_result = {}
        one_run_result["start"] = started.isoformat(timespec="seconds")
        one_run_result["finish"] = finished.isoformat(timespec="seconds")
        one_run_result["status"] = status
        one_run_result["output"] = output
        history.append(one_run_result)
        recent_history = history[-10:]
        history_text = json.dumps(recent_history, ensure_ascii=False)

        # 최근 10건 목록과 별도로 전체 실행 이력을 별도 테이블에 쌓습니다.
        # 대시보드의 시간별 통계가 오래된 실행 기록도 놓치지 않게 합니다.
        execution_record = {}
        execution_record["run_id"] = uuid.uuid4().hex
        execution_record["job_id"] = job_id
        execution_record["title"] = display_name
        execution_record["owner"] = str(job.get("owner", ""))
        execution_record["started_at"] = started.isoformat(timespec="seconds")
        execution_record["finished_at"] = finished.isoformat(timespec="seconds")
        execution_record["status"] = status
        execution_record["output"] = output
        self.db.insert_row_data(DB_SCH, TB_JOB_HISTORY, execution_record)

        self.db.update_row_data(
            DB_SCH,
            TB_JOB_LIST,
            {"job_id": job_id},
            {"history": history_text},
        )
        if self.job_updates is not None:
            self.job_updates.notify_job_changed(
                job_id,
                str(job.get("owner", "")),
            )
        self.log.msg(
            f'Job "{display_name}" completed with status "{status}"; '
            f"output: {output or '(no output)'}",
            "SCHEDULER",
        )

    @staticmethod
    async def _capture_output(stream: asyncio.StreamReader | None) -> bytes:
        """자식 프로세스의 출력을 읽되 마지막 4000바이트만 보관합니다."""
        if stream is None:
            return b""
        result = bytearray()
        while True:
            chunk = await stream.read(8192)
            if not chunk:
                break
            result.extend(chunk)
            if len(result) > 4000:
                # 출력이 너무 커져 메모리를 많이 쓰지 않도록 앞부분을 버립니다.
                del result[:-4000]
        return bytes(result)

    @staticmethod
    def _decode_output(output: bytes) -> str:
        """UTF-8을 먼저 시도하고, 실패하면 Windows 기본 인코딩도 시도합니다."""
        try:
            return output.decode("utf-8")
        except UnicodeDecodeError:
            encoding = locale.getpreferredencoding(False)
            try:
                return output.decode(encoding)
            except UnicodeDecodeError:
                return output.decode("utf-8", errors="replace")

    @staticmethod
    def _history(value: Any) -> list[dict[str, Any]]:
        """DB에 저장된 실행 기록을 파이썬 리스트로 되돌립니다."""
        try:
            history = json.loads(value or "[]")
        except (TypeError, json.JSONDecodeError):
            return []
        if isinstance(history, list):
            return history
        return []