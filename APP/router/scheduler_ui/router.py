"""예약 작업 화면과 작업 API를 처리합니다."""

import asyncio
import json
import uuid
from datetime import datetime
from typing import Any

from fastapi import (
    APIRouter,
    HTTPException,
    Request,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import RedirectResponse
from APP.process.db_config import DB_SCH, TB_JOB_LIST
from APP.router.scheduler_ui.param import *
from APP.process.session_manager import require_csrf

# 이 파일에 있는 URL은 모두 /schedule으로 시작합니다.
router = APIRouter(prefix=prefix, tags=["scheduler"])

def _current_user(request: Request) -> dict[str, str]:
    """요청을 보낸 사용자가 로그인되어 있는지 확인합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    return user


def _get_job(request: Request, job_id: str) -> dict[str, Any]:
    """작업 ID로 DB를 검색해 작업 한 건을 사전 형태로 반환합니다."""
    rows = request.app.state.db.get_row_data(
        DB_SCH, TB_JOB_LIST, {"job_id": job_id}
    )
    if rows.empty:
        raise HTTPException(status_code=404, detail="작업을 찾을 수 없습니다.")

    # pandas 결과에서 첫 번째 행을 가져와 일반 파이썬 사전으로 바꿉니다.
    return rows.iloc[0].to_dict()


def _can_manage(job: dict[str, Any], user: dict[str, str]) -> bool:
    """관리자이거나 작업을 만든 사용자만 해당 작업을 관리할 수 있습니다."""
    is_admin = user["level"] in {"super", "admin"}
    is_owner = job["owner"] == user["id"]
    if is_admin or is_owner:
        return True
    return False


@router.get("")
@router.get("/")
async def scheduler_home(request: Request):
    """로그인 여부에 따라 로그인 또는 작업 목록 화면으로 이동합니다."""
    if request.app.state.sessions.current_user(request) is None:
        return RedirectResponse("/login/", status_code=303)
    return RedirectResponse("/schedule/job_ui", status_code=303)


@router.get("/job_ui")
async def jobs_page(request: Request):
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    request.app.state.logger.session_msg(user["id"], "접속", "job_list.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="scheduler_ui/job_list.html",
        context={"request": request, "user": user},
    )


@router.websocket("/ws/jobs")
async def jobs_updates(websocket: WebSocket) -> None:
    """로그인 사용자가 작업 목록 변경 알림을 실시간으로 받습니다."""
    user = websocket.app.state.sessions.current_user(websocket)
    if user is None:
        await websocket.accept()
        await websocket.close(code=1008)
        return

    await websocket.accept()
    update_manager = websocket.app.state.job_updates
    message_queue = update_manager.subscribe(websocket, user)

    async def send_updates() -> None:
        """알림 큐에 새 메시지가 들어오면 브라우저로 보냅니다."""
        while True:
            message = await message_queue.get()
            await websocket.send_json(message)

    async def wait_for_disconnect() -> None:
        """브라우저가 연결을 닫을 때까지 수신 대기를 유지합니다."""
        while True:
            await websocket.receive_text()

    sender = asyncio.create_task(send_updates())
    receiver = asyncio.create_task(wait_for_disconnect())
    try:
        completed, _ = await asyncio.wait(
            {sender, receiver},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in completed:
            task.result()
    except (WebSocketDisconnect, OSError):
        # 브라우저 탭을 닫거나 네트워크가 끊기면 연결 정리만 합니다.
        pass
    finally:
        update_manager.unsubscribe(websocket)
        sender.cancel()
        receiver.cancel()
        await asyncio.gather(sender, receiver, return_exceptions=True)


@router.get("/add_job")
async def job_form_page(request: Request):
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    request.app.state.logger.session_msg(user["id"], "접속", "create_job.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="scheduler_ui/create_job.html",
        context={"request": request, "user": user},
    )


@router.get("/api/scripts")
async def list_scripts(request: Request):
    """작업 등록 화면에서 고를 수 있는 Python 파일 이름을 반환합니다."""
    _current_user(request)
    return {"scripts": request.app.state.scheduler.available_scripts()}


@router.get("/api/jobs")
async def list_jobs(request: Request):
    """로그인 사용자가 볼 수 있는 작업 목록을 반환합니다."""
    user = _current_user(request)
    rows = request.app.state.db.get_row_data(DB_SCH, TB_JOB_LIST, {"all": "all"})
    jobs = rows.to_dict(orient="records")

    # 일반 사용자는 본인이 만든 작업만 볼 수 있습니다.
    if user["level"] not in {"super", "admin"}:
        owned_jobs = []
        for job in jobs:
            if job["owner"] == user["id"]:
                owned_jobs.append(job)
        jobs = owned_jobs

    for job in jobs:
        _prepare_job_for_response(job, request)
    return {"jobs": jobs}


@router.get("/api/jobs/{job_id}")
async def get_job(request: Request, job_id: str):
    """권한이 있는 사용자에게 작업 한 건의 최신 정보를 반환합니다."""
    user = _current_user(request)
    job = _get_job(request, job_id)
    if not _can_manage(job, user):
        raise HTTPException(status_code=404, detail="작업을 찾을 수 없습니다.")

    _prepare_job_for_response(job, request)
    return {"job": job}


def _prepare_job_for_response(
    job: dict[str, Any], request: Request
) -> None:
    """브라우저가 바로 사용할 수 있게 실행 상태와 이력을 정리합니다."""
    try:
        request.app.state.scheduler.resolve_job_script(job)
    except (OSError, ValueError):
        pass

    job["is_running"] = (
        str(job["job_id"]) in request.app.state.scheduler._running
    )
    try:
        job["history"] = json.loads(job["history"] or "[]")
    except json.JSONDecodeError:
        job["history"] = []


@router.post("/api/jobs")
async def create_job(payload: JobInput, request: Request):
    """요청 데이터를 검사하고 새 예약 작업을 DB에 저장합니다."""
    user = _current_user(request)
    require_csrf(request)
    title = payload.title.strip()
    if not title or len(title) > 120:
        raise HTTPException(status_code=400, detail="작업 이름은 1~120자로 입력해 주세요.")
    try:
        request.app.state.scheduler.resolve_script(payload.job_file)
        schedule = request.app.state.scheduler.validate_schedule(payload.model_dump())
        next_time = request.app.state.scheduler.next_time(schedule)
    except (OSError, ValueError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    now = datetime.now().isoformat(timespec="seconds")
    job_id = uuid.uuid4().hex

    # 화면의 True/False 값을 DB에 저장하는 Y/N 값으로 바꿉니다.
    if payload.inUse:
        active_value = "Y"
        next_time_value = next_time.isoformat(timespec="seconds")
    else:
        active_value = "N"
        next_time_value = ""

    values = {
        "job_id": job_id,
        "inUse": active_value,
        "title": title,
        "job_file": payload.job_file,
        "owner": user["id"],
        "last_time": "",
        "next_time": next_time_value,
        "history": "[]",
        "created_at": now,
        "updated_at": now,
    }

    # cron/interval 종류에 따라 검증된 시각 값을 함께 저장합니다.
    for column_name, value in schedule.items():
        values[column_name] = value

    request.app.state.db.insert_row_data(DB_SCH, TB_JOB_LIST, values)
    request.app.state.job_updates.notify_job_changed(job_id, user["id"])
    return {"ok": True, "job": values}


@router.put("/api/jobs/{job_id}")
async def update_job(job_id: str, payload: JobInput, request: Request):
    """기존 작업을 찾고 소유권을 확인한 후 새 값으로 바꿉니다."""
    user = _current_user(request)
    require_csrf(request)
    job = _get_job(request, job_id)
    if not _can_manage(job, user):
        raise HTTPException(status_code=403, detail="작업을 수정할 권한이 없습니다.")
    title = payload.title.strip()
    if not title or len(title) > 120:
        raise HTTPException(status_code=400, detail="작업 이름은 1~120자로 입력해 주세요.")
    try:
        request.app.state.scheduler.resolve_script(payload.job_file)
        schedule = request.app.state.scheduler.validate_schedule(payload.model_dump())
        next_time = request.app.state.scheduler.next_time(schedule)
    except (OSError, ValueError) as error:
        if payload.job_file == str(job["job_file"]):
            try:
                request.app.state.scheduler.resolve_job_script(job)
            except (OSError, ValueError):
                pass
        raise HTTPException(status_code=400, detail=str(error)) from error
    if payload.inUse:
        active_value = "Y"
        next_time_value = next_time.isoformat(timespec="seconds")
    else:
        active_value = "N"
        next_time_value = ""

    values = {
        "title": title,
        "job_file": payload.job_file,
        "inUse": active_value,
        "next_time": next_time_value,
        "updated_at": datetime.now().isoformat(timespec="seconds"),
    }
    for column_name, value in schedule.items():
        values[column_name] = value

    request.app.state.db.update_row_data(
        DB_SCH, TB_JOB_LIST, {"job_id": job_id}, values
    )

    # 응답에는 DB에서 읽은 기존 값에 방금 저장한 새 값을 덮어 씁니다.
    updated_job = job.copy()
    for column_name, value in values.items():
        updated_job[column_name] = value
    request.app.state.job_updates.notify_job_changed(
        job_id,
        str(job["owner"]),
    )
    return {"ok": True, "job": updated_job}


@router.delete("/api/jobs/{job_id}")
async def delete_job(job_id: str, request: Request):
    """실행 중이 아닌 작업을 권한 확인 후 삭제합니다."""
    user = _current_user(request)
    require_csrf(request)
    job = _get_job(request, job_id)
    if not _can_manage(job, user):
        raise HTTPException(status_code=403, detail="작업을 삭제할 권한이 없습니다.")
    if job_id in request.app.state.scheduler._running:
        raise HTTPException(status_code=409, detail="실행 중인 작업은 삭제할 수 없습니다.")
    request.app.state.db.delete_row_data(DB_SCH, TB_JOB_LIST, {"job_id": job_id})
    request.app.state.job_updates.notify_job_changed(
        job_id,
        str(job["owner"]),
        deleted=True,
    )
    return {"ok": True}


@router.post("/api/jobs/{job_id}/run")
async def run_job(job_id: str, request: Request):
    """작업을 지금 실행하도록 비동기 스케줄러에 전달합니다."""
    user = _current_user(request)
    require_csrf(request)
    job = _get_job(request, job_id)
    if not _can_manage(job, user):
        raise HTTPException(status_code=403, detail="작업을 실행할 권한이 없습니다.")
    try:
        request.app.state.scheduler.resolve_job_script(job)
    except (OSError, ValueError) as error:
        raise HTTPException(
            status_code=409,
            detail="실행 파일이 없어 작업을 중지했습니다.",
        ) from error
    try:
        request.app.state.scheduler.run_now(job)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    request.app.state.job_updates.notify_job_changed(
        job_id,
        str(job["owner"]),
    )
    return {"ok": True, "message": "작업을 실행 대기열에 추가했습니다."}