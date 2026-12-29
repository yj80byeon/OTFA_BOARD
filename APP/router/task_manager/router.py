"""과제 관리(TB_TASK_DEPT / TB_TASK_INDI) 화면과 API를 처리합니다.

- 부서 과제(task_dept)와 개인 과제(task_indi) 두 테이블을 표 형식으로 관리합니다.
- 목록 조회는 db_manager를 사용하고, row_id 단위 조회/수정/삭제는
  db_manager가 내부 행 번호(row_id) 조건을 컬럼 목록으로 검사하기 때문에
  라우터에서 안전한 매개변수 SQL로 직접 처리합니다.
"""

import json
import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query, Request
from fastapi.responses import RedirectResponse

from APP.process.db_config import (
    DB_DEPT,
    DB_TASK,
    DB_USER,
    TB_DEPT_LIST,
    TB_TASK_DEPT,
    TB_TASK_INDI,
    TB_TASK_SUB,
    TB_EFF_LEVEL,
    TB_PARAMS,
    TB_USER_LIST,
    COL_TASK_DEPT,
    COL_TASK_INDI,
)
from APP.process.session_manager import require_csrf
from APP.router.task_manager.param import (
    PRIORITY,
    STATUS,
    UNITS,
    USE_TOOL,
    prefix,
)

router = APIRouter(prefix=prefix, tags=["task-manager"])

# 화면에서 쓰는 테이블 이름과 실제 DB 테이블/컬럼 목록 매핑입니다.
TASK_TABLES = {
    "task_dept": (TB_TASK_DEPT, COL_TASK_DEPT),
    "task_indi": (TB_TASK_INDI, COL_TASK_INDI),
}

# 서버가 자동으로 채우는 컬럼(사용자가 직접 편집하지 않음)입니다.
AUTO_COLUMNS = {"created_at", "updated_at"}

# 상태 코드를 요약 썸네일 칸 이름으로 묶습니다.
STATUS_BUCKETS = {
    "doing": "doing",
    "ready": "ready_notset",
    "notset": "ready_notset",
    "hold": "hold_drop",
    "drop": "hold_drop",
    "comp": "comp",
}

# 요약 썸네일 칸 이름 -> 목록 필터가 포함할 상태 코드 집합
BUCKET_STATUSES = {
    "doing": {"doing"},
    "ready_notset": {"ready", "notset"},
    "hold_drop": {"hold", "drop"},
    "comp": {"comp"},
}


def _coworker_ids(value: Any) -> set[str]:
    """co-worker 문자열(쉼표 구분)을 id 집합으로 정리합니다."""
    return {
        part.strip()
        for part in str(value or "").split(",")
        if part.strip()
    }


def _current_user(request: Request) -> dict[str, str]:
    """로그인한 사용자를 반환하고, 없으면 401을 발생시킵니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    return user


def _resolve_table(table: str) -> tuple[str, list[str]]:
    """URL의 테이블 이름(task_dept/task_indi)을 검증하고 DB 정보를 반환합니다."""
    info = TASK_TABLES.get(table)
    if info is None:
        raise HTTPException(status_code=404, detail="존재하지 않는 과제 테이블입니다.")
    return info


def _is_admin(user: dict[str, str]) -> bool:
    """최고 관리자 또는 관리자 권한이 있는지 확인합니다(계정 레벨)."""
    return user["level"] in {"super", "admin"}


def _is_admin_view(request: Request, user: dict[str, str]) -> bool:
    """관리자 레벨이고 현재 세션 보기 모드가 'admin'인지 확인합니다.

    상단바 개인/관리자 스위치의 모드(세션 tm_view_mode, 기본=개인)를 반영한
    조회 범위 판정입니다: 개인 모드에서는 관리자 계정이라도 일반 사용자와
    같은 범위(담당/협력)로 봅니다. 수정/삭제 권한(_can_manage)은 모드와
    무관하게 계정 레벨을 따릅니다.
    """
    return _is_admin(user) and request.session.get("tm_view_mode") == "admin"


def _can_manage(row: dict[str, Any], user: dict[str, str]) -> bool:
    """관리자이거나 과제 주인이면 수정/삭제할 수 있습니다.

    개인 과제는 owner, 부서 과제는 dept_owner 컬럼에 과제주인 id가 들어갑니다.
    """
    if _is_admin(user):
        return True
    uid = user["id"]
    return str(row.get("owner", "")) == uid or str(row.get("dept_owner", "")) == uid


def _task_no_column(columns: list[str]) -> str:
    """테이블의 과제 번호 컬럼 이름을 반환합니다.

    부서 과제는 스키마 재편으로 dept_task_no가 번호 컬럼이고,
    개인 과제는 기존대로 task_no입니다.
    """
    return "dept_task_no" if "dept_task_no" in columns else "task_no"


def _sanitize_no_part(value: Any) -> str:
    """과제번호에 쓸 문자열에서 특수문자를 제거합니다.

    분임조 이름(예: ASTRO_S3)처럼 밑줄·공백 등 특수문자가 섞인 값을
    번호에 그대로 쓰지 않도록 영숫자·한글만 남깁니다. (ASTRO_S3 -> ASTROS3)
    """
    return re.sub(r"[^0-9A-Za-z가-힣]", "", str(value or ""))


def _line_of_sdwt(db: Any, sdwt: str) -> str:
    """분임소가 소속된 라인을 dept_list에서 찾습니다. 없으면 빈 문자열."""
    if not sdwt:
        return ""
    with closing(db.get_db(DB_DEPT)) as connection:
        row = connection.execute(
            f'SELECT "line" FROM "{TB_DEPT_LIST}" WHERE "sdwt" = ?', (sdwt,)
        ).fetchone()
    return str(row["line"]) if row is not None else ""


def _next_task_no(
    db: Any, tb_name: str, number_column: str, year: str, prefix_owner: str
) -> tuple[str, str]:
    """과제번호 (접두사, 발급번호)를 계산합니다.

    접두사는 계획년도+생성일자(YYYYMMDD)+prefix_owner+일련번호3자리입니다.
    prefix_owner는 테이블별로 다릅니다:
    - 개인 과제: 로그인 사용자 아이디
    - 부서 과제: 분임조 이름
    prefix_owner에는 특수문자 제거(영숫자·한글만 유지)를 거쳐 번호에
    연결합니다. (ASTRO_S3 -> ASTROS3) 호출부와 상관없이 생성 지점에서
    일괄 적용됩니다.
    같은 접두사(일련번호 제외)의 번호가 이미 있으면 가장 큰 일련번호+1을
    사용해 연속된 번호가 되도록 합니다.
    """
    today = datetime.now()
    cre_date = today.strftime("%Y%m%d")
    plan_year = (year or "").strip() or str(today.year)
    # 특수문자 제거: 밑줄·공백·하이픈 등이 섞인 접두사 주체(분임조/사용자 id)를
    # 정리해 번호에 연결합니다. 생성 지점 단일 적용이라 호출부는 원값 전달.
    task_prefix = f"{plan_year}{cre_date}{_sanitize_no_part(prefix_owner)}"

    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT "{number_column}" FROM "{tb_name}" '
            f'WHERE "{number_column}" LIKE ?',
            (task_prefix + "%",),
        ).fetchall()

    max_serial = 0
    for row in rows:
        tail = str(row[0] or "")[len(task_prefix):]
        if len(tail) == 3 and tail.isdigit():
            max_serial = max(max_serial, int(tail))

    return task_prefix, f"{task_prefix}{max_serial + 1:03d}"


def _now() -> str:
    """DB에 저장할 현재 시각 문자열을 만듭니다."""
    return datetime.now().isoformat(timespec="seconds")


def _editable_columns(columns: list[str]) -> list[str]:
    """사용자가 직접 입력할 수 있는 컬럼 목록(자동 컬럼 제외)을 반환합니다."""
    return [column for column in columns if column not in AUTO_COLUMNS]


def _get_row(db: Any, tb_name: str, row_id: int) -> dict[str, Any] | None:
    """row_id로 과제 한 행을 조회합니다.

    db_manager의 조건 기반 조회는 등록 컬럼만 허용하므로 내부 행 번호인
    row_id 조건은 여기서 안전한 매개변수 SQL로 직접 처리합니다.
    """
    with closing(db.get_db(DB_TASK)) as connection:
        row = connection.execute(
            f'SELECT * FROM "{tb_name}" WHERE row_id = ?', (row_id,)
        ).fetchone()
    return dict(row) if row is not None else None


def _update_row(db: Any, tb_name: str, row_id: int, values: dict[str, Any]) -> None:
    """row_id에 해당하는 행의 컬럼 값을 갱신합니다."""
    if not values:
        return
    assignments = ", ".join(f'"{column}" = ?' for column in values)
    with closing(db.get_db(DB_TASK)) as connection:
        connection.execute(
            f'UPDATE "{tb_name}" SET {assignments} WHERE row_id = ?',
            (*values.values(), row_id),
        )
        connection.commit()


def _delete_rows(db: Any, tb_name: str, row_ids: list[int]) -> int:
    """row_id 목록에 해당하는 행을 삭제하고 삭제된 행 수를 반환합니다."""
    deleted = 0
    with closing(db.get_db(DB_TASK)) as connection:
        for row_id in row_ids:
            cursor = connection.execute(
                f'DELETE FROM "{tb_name}" WHERE row_id = ?', (row_id,)
            )
            deleted += cursor.rowcount
        connection.commit()
    return deleted


def _clean_values(
    payload: Any, columns: list[str], user: dict[str, str]
) -> dict[str, str]:
    """요청 본사에서 허용된 컬럼만 골라 문자열로 정리합니다.

    허용되지 않은 키는 무시하고, 값은 None이면 빈 문자열로 바꿉니다.
    SQL에 컬럼 이름이 그대로 들어가므로 키는 반드시 등록 컬럼만 허용합니다.
    """
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    editable = set(_editable_columns(columns))
    values: dict[str, str] = {}
    for key, value in payload.items():
        if key not in editable:
            continue
        if value is None:
            value = ""
        values[key] = str(value).strip()
    # 과제주인을 비워 두면 로그인 사용자 아이디를 기본값으로 넣습니다.
    if "owner" in editable and not values.get("owner"):
        values["owner"] = user["id"]
    return values


def _ensure_task_no(values: dict[str, str], number_column: str) -> None:
    """과제 번호 컬럼은 비어 있을 수 없습니다. (UNIQUE 제약)

    번호 컬럼은 테이블별로 다릅니다: 개인=task_no, 부서=dept_task_no.
    """
    if not values.get(number_column):
        raise HTTPException(status_code=400, detail="과제 번호는 필수 입력입니다.")


# ---------- 화면 페이지 ----------

@router.get("")
@router.get("/")
async def task_home(request: Request):
    """로그인 여부에 따라 로그인 또는 부서 과제 화면으로 이동합니다."""
    if request.app.state.sessions.current_user(request) is None:
        return RedirectResponse("/login/", status_code=303)
    return RedirectResponse("/task_manager/dept", status_code=303)


@router.get("/dept")
async def task_dept_page(request: Request):
    """부서 과제(task_dept) 관리 화면을 보여줍니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    request.app.state.logger.session_msg(user["id"], "접속", "task_dept.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="task_manager/task_dept.html",
        context={"request": request, "user": user},
    )


@router.get("/indi")
async def task_indi_page(request: Request):
    """개인 과제(task_indi) 관리 화면을 보여줍니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    request.app.state.logger.session_msg(user["id"], "접속", "task_indi.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="task_manager/task_indi.html",
        context={"request": request, "user": user},
    )


@router.get("/board")
async def task_board_page(request: Request):
    """과제 대시보드 화면을 보여줍니다.

    관리자/구성원 모두 같은 주소를 쓰고, 데이터 범위(전체/본인)와
    구성원별 업무량 패널 제공 여부는 서버가 보기 모드(개인/관리자)에
    따라 결정합니다(관리자 모드의 관리자=전체+패널, 그 외=본인 범위).
    """
    user = _current_user(request)
    request.app.state.logger.session_msg(user["id"], "접속", "task_board.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="task_manager/task_board.html",
        context={"request": request, "user": user},
    )


@router.get("/kanban")
async def task_kanban_page(request: Request):
    """과제 칸반 보드 화면을 보여줍니다.

    상태별 컬럼에 과제 카드를 배치한 보드 형태입니다. 조회 범위는
    개인 과제 목록 API와 동일한 규칙(관리자 모드=전체, 개인 모드=담당/협력)
    을 화면에서 적용합니다.
    """
    user = _current_user(request)
    request.app.state.logger.session_msg(user["id"], "접속", "task_kanban.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="task_manager/task_kanban.html",
        context={"request": request, "user": user},
    )


@router.get("/member")
async def task_member_page(request: Request):
    """구성원 과제 상세 화면을 보여줍니다.

    관리자는 구성원을 골라 그 사람의 담당 과제 현황을 보고,
    구성원 본인도 자기 현황을 같은 포맷으로 확인할 수 있습니다.
    """
    user = _current_user(request)
    request.app.state.logger.session_msg(user["id"], "접속", "task_member.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="task_manager/task_member.html",
        context={"request": request, "user": user},
    )


# ---------- 목록 조회 API ----------

@router.get("/api/{table}/list")
async def list_tasks(table: str, request: Request):
    """과제 목록을 반환합니다.

    개인 과제(task_indi)는 개인 모드(기본)에서 관리자 포함 담당/협력 과제만,
    관리자 모드에서는 조회 범위 셀렉터가 '전체'(기본)면 전체 과제를 봅니다.
    부서 과제는 로그인 사용자면 전체를 봅니다(모드와 무관).

    요약 썸네일 필터용 쿼리 파라미터(개인 과제 전용):
    - scope=mine:   과제주인=나
    - scope=collab: 공동 작업자에 나 포함
    - bucket=doing|ready_notset|hold_drop|comp: 상태 그룹으로 추가 제한
      (bucket은 scope와 함께 쓰이며, scope가 없으면 기본 조회 범위에서 제한)
    - admin_view=1: 관리자 모드 전용(개인 모드에서는 무시). 조회 범위 셀렉터
      가 '전체'일 때 클라이언트가 보냅니다 — 조회 범위를 전체 과제로 broaden.
      일반 사용자/개인 모드는 과제주인=나 또는 공동 작업자에 나 포함인
      과제만 봅니다. scope/member 파라미터가 있으면 scope/member가 우선합니다.
    - member=ID: 관리자 모드 전용(개인 모드에서는 무시). 조회 범위 셀렉터에서
      분임원을 선택하면 그 사람이 과제주인인 업무만 조회합니다. bucket(상태
      그룹) 제한은 함께 쓸 수 있습니다.
    필터/페이징은 화면(클라이언트)에서 처리하고 조건에 맞는 행을 내려줍니다.

    개인 과제 항목에는 배정 요청(task_request) 주석이 덧붙습니다: owner가 없고
    배정중("request" 항목)인 과제는 request_owner/request_owner_name 필드가
    추가됩니다 — 화면(개인 표 담당자 칸)은 "배정중(ooo)"으로 표시합니다.
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table(table)
    db = request.app.state.db
    scope = request.query_params.get("scope", "").strip()
    bucket = request.query_params.get("bucket", "").strip()
    member = request.query_params.get("member", "").strip()
    admin_view = request.query_params.get("admin_view", "").strip().lower() in {
        "1", "true", "y", "yes",
    }
    bucket_statuses = BUCKET_STATUSES.get(bucket)

    if tb_name == TB_TASK_INDI:
        if member and _is_admin_view(request, user):
            # 분임원 선택(관리자 모드): 선택한 분임원이 과제주인인 업무만 봅니다.
            # 개인 모드에서는 member 파라미터가 무시되고 아래 기본 범위로 봅니다.
            rows = db.get_row_data(DB_TASK, tb_name, {"owner": member})
        elif scope == "mine":
            rows = db.get_row_data(DB_TASK, tb_name, {"owner": user["id"]})
        elif scope == "collab":
            rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})
            rows = rows[
                rows["co-worker"].map(lambda value: user["id"] in _coworker_ids(value))
            ]
        elif admin_view and _is_admin_view(request, user):
            # 조회 범위 '전체'(관리자 모드에서만): 전체 과제 목록을 조회 대상으로 합니다.
            # 개인 모드에서는 admin_view 파라미터가 무시되고 아래 기본 범위(담당/협력)로 봅니다.
            rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})
        else:
            # 기본(개인 모드)/일반 사용자:
            # 담당자이거나 협력자인 과제만 봅니다.
            rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})
            owner_mask = rows["owner"].map(lambda value: str(value or "") == user["id"])
            collab_mask = rows["co-worker"].map(
                lambda value: user["id"] in _coworker_ids(value)
            )
            rows = rows[owner_mask | collab_mask]
        if bucket_statuses is not None:
            rows = rows[rows["status"].isin(bucket_statuses)]
    else:
        rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})

    items: list[dict[str, Any]] = []
    for record in rows.to_dict(orient="records"):
        # row_id는 화면에서 행을 구분하는 키이므로 정수로 맞춰줍니다.
        record["row_id"] = int(record["row_id"])
        items.append(record)
    # 배정중인 과제(owner 없음 + 배정 요청 진행중): 담당자 표시 칸이
    # "배정중(ooo)"로 보이도록 요청 대상 정보를 주석합니다(사용자 요청).
    # owner가 있는 과제는 담당자 이름이 우선이라 주석하지 않습니다(카드 관례와 동일).
    if tb_name == TB_TASK_INDI:
        pending_by_task: dict[str, str] = {}
        for entry in _load_task_requests(db):
            if entry[2] == "request" and entry[0]:
                pending_by_task[entry[1]] = entry[0]
        if pending_by_task:
            name_ids = set(pending_by_task.values())
            names: dict[str, str] = {}
            user_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})
            for record in user_rows.to_dict(orient="records"):
                uid = str(record.get("id", ""))
                if uid in name_ids:
                    names[uid] = str(record.get("name", "") or "")
            for record in items:
                if str(record.get("owner") or "").strip():
                    continue
                request_owner = pending_by_task.get(str(record.get("task_no") or ""))
                if request_owner:
                    record["request_owner"] = request_owner
                    record["request_owner_name"] = names.get(
                        request_owner, request_owner
                    )
    return {"items": items, "total": len(items)}


@router.get("/api/task_indi/summary")
async def task_indi_summary(request: Request):
    """개인 과제 관리 제목줄 오른쪽 요약 썸네일 개수를 반환합니다.

    썸네일 칸별 범위를 한 번에 내려줍니다(칸 클릭 시 재조회 없이 쓰도록).
    각 그룹 안의 키:
    - total: 그 범위 과제 전체 개수
    - doing: 그 범위 중 상태가 진행중(doing)인 개수
    - ready_notset: 시작전(ready)/미설정(notset)인 개수
    - hold_drop: 보류(hold)/취소(drop)인 개수
    - comp: 그 범위 중 상태가 완료(comp)인 개수

    그룹:
    - mine: 과제주인=나 (개인 모드 썸네일 칸1)
    - collab: 공동 작업자에 나 포함 (협업 칸 — 개인/관리자 모드 공통)
    - all: 전체 과제 (관리자 모드 썸네일 칸1 '전체 업무' — 옛 관리자 보기)
    - member: member=ID 쿼리일 때만(관리자 모드 전용, 그 외에는 키 없음).
      지정된 분임원이 과제주인인 업무 (칸1 'ooo 업무' 집계)

    협업 개수는 목록 API가 일반 사용자에게 본인 과제만 내려주는 것과
    달리, 전체 과제에서 공동 작업자 필드를 검사해 서버가 셉니다.
    """
    user = _current_user(request)
    db = request.app.state.db
    uid = user["id"]
    member = request.query_params.get("member", "").strip()
    member_scope = bool(member) and _is_admin_view(request, user)

    def empty_group() -> dict[str, int]:
        return {"total": 0, "doing": 0, "ready_notset": 0, "hold_drop": 0, "comp": 0}

    rows = db.get_row_data(DB_TASK, TB_TASK_INDI, {"all": "all"})
    summary = {
        "mine": empty_group(),
        "collab": empty_group(),
        "all": empty_group(),
    }
    if member_scope:
        summary["member"] = empty_group()
    for record in rows.to_dict(orient="records"):
        status = str(record.get("status", "") or "")
        bucket = STATUS_BUCKETS.get(status, "")
        owner = str(record.get("owner", "") or "")
        coworkers = _coworker_ids(record.get("co-worker"))
        if owner == uid:
            summary["mine"]["total"] += 1
            if bucket:
                summary["mine"][bucket] += 1
        if uid in coworkers:
            summary["collab"]["total"] += 1
            if bucket:
                summary["collab"][bucket] += 1
        summary["all"]["total"] += 1
        if bucket:
            summary["all"][bucket] += 1
        if member_scope and owner == member:
            summary["member"]["total"] += 1
            if bucket:
                summary["member"][bucket] += 1
    return summary


# ---------- 과제 대시보드 ----------

# 위험 신호 규칙(우선순위 순서)과 화면에 보여줄 이름.
# 과제 하나에 여러 신호가 걸릴 수 있으며, 검토 목록은 이 순서로 정렬합니다.
RISK_RULES = [
    ("overdue", "기한 초과"),
    ("sub_overdue", "서브아이템 기한 초과"),
    ("not_started", "시작 지연"),
    ("stalled", "업데이트 정체"),
    ("hold", "보류 중"),
]
RISK_ORDER = {code: index for index, (code, _) in enumerate(RISK_RULES)}

# 상태=진행중(doing) 과제에서 이 일수보다 오래 업데이트가 없으면 "정체"로 봅니다.
STALLED_DAYS = 14
# 검토 목록/예정 일정에서 최대 보여줄 개수입니다.
RISK_LIMIT = 100
UPCOMING_LIMIT = 15


def _parse_board_date(value: Any):
    """YYYY-MM-DD 형식 문자열을 date로 변환합니다. 빈값/형식 오류는 None."""
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _board_risk_reasons(
    record: dict[str, Any], subs: list[dict[str, Any]], today
) -> list[dict[str, Any]]:
    """과제 한 건의 위험 신호를 규칙 순서대로 계산합니다.

    - 기한 초과: 목표 종료일이 지났는데 아직 완료/취소가 아닌 과제
    - 서브아이템 기한 초과: 진행/시작전 과제에서 끝내지 않은 서브아이템의 목표 종료일 초과
    - 시작 지연: 시작전/미설정 상태인데 목표 시작일이 지난 과제
    - 업데이트 정체: 진행중 상태인데 updated_at이 STALLED_DAYS일 초과된 경우
    - 보류 중: 상태=보류(hold)
    """
    reasons: list[dict[str, Any]] = []
    status = str(record.get("status") or "")
    target_s = _parse_board_date(record.get("target_sDate"))
    target_e = _parse_board_date(record.get("target_eDate"))

    sub_overdue = 0
    if status in ("doing", "ready", "notset"):
        for sub in subs:
            sub_e = _parse_board_date(sub.get("target_eDate"))
            if (
                sub_e
                and sub_e < today
                and str(sub.get("item_status") or "") not in ("comp", "drop")
            ):
                sub_overdue += 1

    flags = {
        "overdue": status not in ("comp", "drop") and bool(target_e and target_e < today),
        "sub_overdue": sub_overdue > 0,
        "not_started": status in ("ready", "notset") and bool(target_s and target_s <= today),
        "stalled": False,
        "hold": status == "hold",
    }
    if status == "doing":
        updated = _parse_board_date(record.get("updated_at"))
        flags["stalled"] = bool(updated and (today - updated).days > STALLED_DAYS)

    for code, name in RISK_RULES:
        if flags.get(code):
            item = {"code": code, "name": name}
            if code == "sub_overdue":
                item["count"] = sub_overdue
            reasons.append(item)
    return reasons


@router.get("/api/board")
async def task_board_data(request: Request):
    """과제 대시보드 데이터를 역할과 연도별로 집계해 반환합니다.

    대상 범위: 관리자 모드의 관리자는 전체 과제, 그 외(구성원·개인 모드의
    관리자 포함)는 담당자(owner) 또는 공동작업자(co-worker)로 포함된
    과제(개인 과제 화면의 기본 범위와 동일).
    member 파라미터로 특정 구성원(담당 과제만) 범위로 좁힐 수 있으며,
    남의 범위는 관리자 모드에서만, 본인 범위는 누구나 볼 수 있습니다
    (구성원 상세 화면용).

    반환 키:
    - today/year/years/role: 기준일, 선택 연도, 선택 가능한 연도, 역할
    - member_id/member_name: member 파라미터로 좁힌 경우 대상 구성원
    - kpis: 상태별 개수, 완료율, 위험 개수, 서브아이템 완료율
    - status_dist/category_dist/monthly_comp: 차트용 집계
    - risks: 위험 신호가 걸린 과제 목록(신호 우선순위 순)
    - members: 관리자 모드 전용 구성원별 업무량(과제 0건 사용자도 포함)
    - upcoming: 오늘 이후 시작하는 과제/서브아이템(가까운 순, 최대 UPCOMING_LIMIT개)
    """
    user = _current_user(request)
    db = request.app.state.db
    uid = user["id"]
    # 조회 범위(전체/본인)와 구성원 패널은 보기 모드를 반영합니다(개인=본인 범위).
    admin = _is_admin_view(request, user)
    today = datetime.now().date()

    rows = db.get_row_data(DB_TASK, TB_TASK_INDI, {"all": "all"})
    records = rows.to_dict(orient="records")

    # 연도 선택: 쿼리(year) > 목표년도 파라미터 > 데이터에 있는 최댓값 순으로 결정합니다.
    years = sorted(
        {
            str(record.get("year") or "").strip()
            for record in records
            if str(record.get("year") or "").strip()
        }
    )
    target_year = _get_param_value(db, "target_year")
    year = request.query_params.get("year", "").strip()
    if not year:
        year = target_year if target_year in years else (years[-1] if years else "")
    if years and year not in years:
        year = years[-1]

    # 사용자 이름 매핑(표시용)
    user_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})
    names: dict[str, str] = {}
    for record in user_rows.to_dict(orient="records"):
        user_id = str(record.get("id", ""))
        if user_id:
            names[user_id] = str(record.get("name", ""))

    # 선택 연도의 전체 과제(구성원별 집계와 member 범위 검사에 쓰이는 기준 집합)
    year_records = [
        record for record in records
        if str(record.get("year") or "").strip() == year
    ]

    # member 파라미터: 특정 구성원의 담당 과제만 봅니다(남은 범위 관리자는 전체).
    member_id = request.query_params.get("member", "").strip()
    member_name = ""
    if member_id:
        if member_id != uid and not admin:
            raise HTTPException(
                status_code=403, detail="다른 구성원의 대시보드는 관리자만 볼 수 있습니다."
            )
        member_name = names.get(member_id, member_id)

    # 대상 과제: member 범위 > 역할 범위(관리자=전체, 구성원=담당/협력) 순으로 결정
    if member_id:
        scoped = [
            record for record in year_records
            if str(record.get("owner") or "") == member_id
        ]
    elif admin:
        scoped = year_records
    else:
        scoped = [
            record for record in year_records
            if str(record.get("owner") or "") == uid
            or uid in _coworker_ids(record.get("co-worker"))
        ]

    # 서브아이템은 task_no별로 묶어 씁니다(분포/위험/예정 집계용).
    with closing(db.get_db(DB_TASK)) as connection:
        sub_rows = connection.execute(
            'SELECT "task_no", "item_name", "item_status", '
            '"target_sDate", "target_eDate" '
            'FROM "task_sub"'
        ).fetchall()
    subs_by_task: dict[str, list[dict[str, Any]]] = {}
    for row in sub_rows:
        subs_by_task.setdefault(str(row["task_no"] or ""), []).append(dict(row))

    # 상태별 개수와 KPI
    status_counts = {code: 0 for code in STATUS if code}
    for record in scoped:
        status = str(record.get("status") or "")
        if status in status_counts:
            status_counts[status] += 1
    total = len(scoped)
    comp_count = status_counts["comp"]
    comp_rate = round(comp_count * 100 / total) if total else 0

    # 서브아이템 완료율: 취소(drop)는 분모에서 제외(과제 진행률 규칙과 동일)
    sub_total = sub_comp = 0
    for record in scoped:
        for sub in subs_by_task.get(str(record.get("task_no") or ""), []):
            sub_status = str(sub.get("item_status") or "")
            if sub_status == "drop":
                continue
            sub_total += 1
            if sub_status == "comp":
                sub_comp += 1
    sub_rate = round(sub_comp * 100 / sub_total) if sub_total else 0

    # 위험 신호: 검토 목록(신호 규칙 우선순위 순, 같은 신호면 목표 종료일 빠른 순)
    risks: list[dict[str, Any]] = []
    for record in scoped:
        task_no = str(record.get("task_no") or "")
        reasons = _board_risk_reasons(record, subs_by_task.get(task_no, []), today)
        if not reasons:
            continue
        owner = str(record.get("owner") or "")
        target_e = _parse_board_date(record.get("target_eDate"))
        risks.append(
            {
                "row_id": int(record["row_id"]),
                "task_no": task_no,
                "subject": str(record.get("subject") or ""),
                "owner": owner,
                "owner_name": names.get(owner, owner),
                "status": str(record.get("status") or ""),
                "progress": str(record.get("progress") or ""),
                "target_sDate": str(record.get("target_sDate") or ""),
                "target_eDate": str(record.get("target_eDate") or ""),
                "reasons": reasons,
                # 정렬 키: 첫 신호의 규칙 우선순위, 같은 신호면 목표 종료일 빠른 순
                # (목표 종료일이 없으면 가장 뒤로)
                "_sort": (
                    RISK_ORDER.get(reasons[0]["code"], len(RISK_RULES)),
                    target_e or datetime.max.date(),
                ),
            }
        )
    risks.sort(key=lambda item: item.pop("_sort"))
    risk_total = len(risks)
    risks = risks[:RISK_LIMIT]

    # 대분류별 과제 분포(완료/미완 스택)
    category_map: dict[str, dict[str, int]] = {}
    for record in scoped:
        category = str(record.get("eff_level1") or "").strip() or "(미지정)"
        entry = category_map.setdefault(category, {"total": 0, "comp": 0})
        entry["total"] += 1
        if str(record.get("status") or "") == "comp":
            entry["comp"] += 1
    category_dist = [
        {"name": name, "total": entry["total"], "comp": entry["comp"]}
        for name, entry in sorted(category_map.items(), key=lambda kv: -kv[1]["total"])
    ]

    # 월별 완료 추이: 실적 종료일(없으면 업데이트일)이 선택 연도인 완료 과제
    year_int = int(year) if year.isdigit() else None
    monthly_comp = []
    if year_int:
        monthly = {f"{year_int}-{month:02d}": 0 for month in range(1, 13)}
        for record in scoped:
            if str(record.get("status") or "") != "comp":
                continue
            done_date = _parse_board_date(record.get("result_eDate")) or _parse_board_date(
                record.get("updated_at")
            )
            if done_date and done_date.year == year_int:
                key = done_date.isoformat()[:7]
                if key in monthly:
                    monthly[key] += 1
        monthly_comp = [{"month": key, "count": value} for key, value in monthly.items()]

    # 구성원별 업무량(관리자 전용): 과제 0건 사용자도 포함해 등록 공백을 보여줍니다.
    # member 범위와 무관하게 항상 연도 전체 과제로 집계해 셀렉터에서 일관되게 씁니다.
    members: list[dict[str, Any]] = []
    if admin:
        per_user: dict[str, dict[str, Any]] = {}
        for record in year_records:
            owner = str(record.get("owner") or "")
            if not owner:
                continue
            stats = per_user.setdefault(
                owner,
                {"counts": {code: 0 for code in STATUS if code},
                 "progress": [], "risk": 0, "collab": 0, "last_updated": ""},
            )
            status = str(record.get("status") or "")
            if status in stats["counts"]:
                stats["counts"][status] += 1
            progress_text = str(record.get("progress") or "").strip()
            if progress_text:
                try:
                    stats["progress"].append(float(progress_text))
                except ValueError:
                    pass
            updated = str(record.get("updated_at") or "")
            if updated > stats["last_updated"]:
                stats["last_updated"] = updated
        # 협력자 집계: 공동작업자로 참여한 과제 수
        for record in year_records:
            for coworker in _coworker_ids(record.get("co-worker")):
                stats = per_user.setdefault(
                    coworker,
                    {"counts": {code: 0 for code in STATUS if code},
                     "progress": [], "risk": 0, "collab": 0, "last_updated": ""},
                )
                stats["collab"] += 1
        # 위험 신호 집계: 소유자별로 신호가 걸린 과제 수를 셉니다.
        risk_owner_counts: dict[str, int] = {}
        for record in year_records:
            task_no = str(record.get("task_no") or "")
            if _board_risk_reasons(record, subs_by_task.get(task_no, []), today):
                owner = str(record.get("owner") or "")
                if owner:
                    risk_owner_counts[owner] = risk_owner_counts.get(owner, 0) + 1

        for record in user_rows.to_dict(orient="records"):
            user_id = str(record.get("id", ""))
            if not user_id:
                continue
            stats = per_user.get(user_id, {"counts": {}, "progress": [], "collab": 0, "last_updated": ""})
            counts = stats["counts"]
            progress_values = stats["progress"]
            members.append(
                {
                    "id": user_id,
                    "name": str(record.get("name") or ""),
                    "total": sum(counts.values()),
                    "notset": counts.get("notset", 0),
                    "ready": counts.get("ready", 0),
                    "doing": counts.get("doing", 0),
                    "comp": counts.get("comp", 0),
                    "hold": counts.get("hold", 0),
                    "drop": counts.get("drop", 0),
                    "avg_progress": round(sum(progress_values) / len(progress_values))
                    if progress_values
                    else 0,
                    "collab": stats["collab"],
                    "risk": risk_owner_counts.get(user_id, 0),
                    "last_updated": stats["last_updated"][:10] if stats["last_updated"] else "",
                }
            )
        # 위험 신호가 많은 구성원부터(코칭 대상), 그다음 과제가 많은 순
        members.sort(key=lambda item: (-item["risk"], -item["total"], item["name"]))

    # 앞으로 예정된 일정: 오늘 이후에 시작하는 과제/서브아이템(완료·취소 제외)
    upcoming: list[dict[str, Any]] = []
    for record in scoped:
        if str(record.get("status") or "") in ("comp", "drop"):
            continue
        task_no = str(record.get("task_no") or "")
        owner = str(record.get("owner") or "")
        target_s = _parse_board_date(record.get("target_sDate"))
        if target_s and target_s >= today:
            upcoming.append(
                {
                    "date": target_s.isoformat(),
                    "d_day": (target_s - today).days,
                    "type": "task",
                    "name": str(record.get("subject") or ""),
                    "parent": "",
                    "owner": owner,
                    "owner_name": names.get(owner, owner),
                    "status": str(record.get("status") or ""),
                }
            )
        for sub in subs_by_task.get(task_no, []):
            sub_status = str(sub.get("item_status") or "")
            if sub_status in ("comp", "drop"):
                continue
            sub_s = _parse_board_date(sub.get("target_sDate"))
            if sub_s and sub_s >= today:
                upcoming.append(
                    {
                        "date": sub_s.isoformat(),
                        "d_day": (sub_s - today).days,
                        "type": "sub",
                        "name": str(sub.get("item_name") or ""),
                        "parent": str(record.get("subject") or ""),
                        "owner": owner,
                        "owner_name": names.get(owner, owner),
                        "status": sub_status,
                    }
                )
    upcoming.sort(key=lambda item: (item["date"], item["type"] != "task"))
    upcoming = upcoming[:UPCOMING_LIMIT]

    status_dist = [
        {"code": code, "name": label, "count": status_counts.get(code, 0)}
        for code, label in STATUS.items()
        if code
    ]

    return {
        "today": today.isoformat(),
        "year": year,
        "years": years,
        "role": "admin" if admin else "member",
        "member_id": member_id,
        "member_name": member_name,
        "kpis": {
            "total": total,
            "notset": status_counts["notset"],
            "ready": status_counts["ready"],
            "doing": status_counts["doing"],
            "comp": comp_count,
            "hold": status_counts["hold"],
            "drop": status_counts["drop"],
            "comp_rate": comp_rate,
            "risk": risk_total,
            "sub_total": sub_total,
            "sub_comp": sub_comp,
            "sub_rate": sub_rate,
        },
        "status_dist": status_dist,
        "category_dist": category_dist,
        "monthly_comp": monthly_comp,
        "risks": risks,
        "members": members,
        "upcoming": upcoming,
    }


@router.get("/api/eff_levels")
async def eff_level_options(
    request: Request,
    line: str = Query("", description="설정 라인 필터(비면 전체)"),
    sdwt: str = Query("", description="설정 분임조 필터(비면 전체)"),
):
    """효과파악 대/중/소분류 후보를 반환해 입력창 자동완성에 사용합니다.

    line/sdwt 쿼리 파라미터를 주면 해당 라인/분임조에 설정된 효과파악
    분류만 반환합니다(둘 다 비면 전체 행). 각 옵션에는 그 분류를 설정한
    line/sdwt도 함께 실려서, 호출자가 자체 좁히기에 쓸 수 있습니다.
    """
    _current_user(request)
    db = request.app.state.db
    # 필터 조합: line/sdwt가 하나라도 있으면 실제 컬럼 조건으로,
    # 둘 다 비면 전체 조회(db_manager의 {"all": "all"} 특수 조건)합니다.
    conditions: dict[str, Any] = {}
    line = line.strip()
    sdwt = sdwt.strip()
    if line:
        conditions["line"] = line
    if sdwt:
        conditions["sdwt"] = sdwt
    rows = db.get_row_data(DB_TASK, TB_EFF_LEVEL, conditions or {"all": "all"})
    options: list[dict[str, str]] = []
    for record in rows.to_dict(orient="records"):
        # 값의 앞뒤 공백을 제거해 반환합니다: 시드 정의에 공백이 섞인 값이
        # 있어 과제 저장값(서버에서 strip됨)과 정확히 일치하지 않아
        # 수정 모달에서 체크가 보이지 않는 문제를 방지합니다.
        options.append(
            {
                "line": str(record.get("line", "") or "").strip(),
                "sdwt": str(record.get("sdwt", "") or "").strip(),
                "eff_level1": str(record.get("eff_level1", "") or "").strip(),
                "eff_level2": str(record.get("eff_level2", "") or "").strip(),
                "eff_level3": str(record.get("eff_level3", "") or "").strip(),
            }
        )
    return {"options": options}


# ---------- 과제 모달 옵션 API ----------

def _option_list(mapping: dict[str, str]) -> list[dict[str, str]]:
    """param.py의 코드->한글 사전을 {value, label} 옵션 목록으로 바꿉니다.

    빈 키("")는 "- 선택-" 자리표시자이므로 옵션에서 제외합니다.
    """
    return [
        {"value": key, "label": label}
        for key, label in mapping.items()
        if key
    ]


@router.get("/api/{table}/modal_options")
async def modal_options(table: str, request: Request):
    """과제 모달이 필요로 하는 옵션 데이터 묶음을 한 번에 반환합니다.

    - lines/sdwts/sdwt_by_line: 로그인 사용자 부서 기준 dept.db의 유니크 값
    - defaults: 사용자 소속 라인/분임조 기본 선택값
    - coworkers: 현재 사용자와 동일 분임조에 속한 사용자(본인 제외)
    - names: id->이름 목록(과제담당자/공동작업자를 이름으로 표시하기 위함)
    - options: 우선순위/과제상태/사용도구 코드 옵션
    """
    user = _current_user(request)
    _resolve_table(table)
    db = request.app.state.db

    dept_rows = db.get_row_data(DB_DEPT, TB_DEPT_LIST, {"dept": user["dept"]})
    lines: list[str] = []
    sdwts: list[str] = []
    sdwt_by_line: dict[str, list[str]] = {}
    for record in dept_rows.to_dict(orient="records"):
        line = str(record.get("line", ""))
        sdwt = str(record.get("sdwt", ""))
        if line and line not in lines:
            lines.append(line)
        if sdwt and sdwt not in sdwts:
            sdwts.append(sdwt)
        if line and sdwt:
            bucket = sdwt_by_line.setdefault(line, [])
            if sdwt not in bucket:
                bucket.append(sdwt)

    user_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})
    names: dict[str, str] = {}
    coworkers: list[dict[str, str]] = []
    # 분임조별 분임원 목록: 부서 과제 표의 담당자 셀렉터가 씁니다.
    # (본인 포함, 같은 부서 사용자만 — 키는 분임조 이름)
    members_by_sdwt: dict[str, list[dict[str, str]]] = {}
    for record in user_rows.to_dict(orient="records"):
        uid = str(record.get("id", ""))
        if not uid:
            continue
        names[uid] = str(record.get("name", ""))
        same_team = (
            user["sdwt"]
            and uid != user["id"]
            and str(record.get("dept", "")) == user["dept"]
            and str(record.get("line", "")) == user["line"]
            and str(record.get("sdwt", "")) == user["sdwt"]
        )
        if same_team:
            coworkers.append({"id": uid, "name": str(record.get("name", ""))})
        if str(record.get("dept", "")) == user["dept"]:
            member_sdwt = str(record.get("sdwt", ""))
            if member_sdwt:
                members_by_sdwt.setdefault(member_sdwt, []).append(
                    {"id": uid, "name": str(record.get("name", ""))}
                )

    return {
        "lines": lines,
        "sdwts": sdwts,
        "sdwt_by_line": sdwt_by_line,
        "defaults": {"line": user["line"], "sdwt": user["sdwt"]},
        "coworkers": coworkers,
        "members_by_sdwt": members_by_sdwt,
        "names": names,
        "options": {
            "priority": _option_list(PRIORITY),
            "status": _option_list(STATUS),
            "use_tool": _option_list(USE_TOOL),
            "unit": _option_list(UNITS),
        },
    }


# ---------- 파라미터(parameters) 저장 API ----------

# 파라미터 이름별 저장 값 검증 규칙(정규식, 실패 시 사용자에게 보여줄 메시지)
PARAM_VALIDATORS = {
    "target_year": (
        re.compile(r"^\d{4}$"),
        "목표년도는 YYYY 형식(숫자 4자리)만 저장할 수 있습니다.",
    ),
}


def _get_param_value(db: Any, name: str) -> str:
    """parameters 테이블에서 이름에 맞는 값을 반환합니다. 없으면 빈 문자열."""
    with closing(db.get_db(DB_TASK)) as connection:
        row = connection.execute(
            f'SELECT "value" FROM "{TB_PARAMS}" WHERE "name" = ?', (name,)
        ).fetchone()
    return str(row["value"]) if row is not None else ""


def _save_param_value(db: Any, name: str, value: str) -> None:
    """parameters 테이블에 name/value를 저장합니다. 같은 이름이 있으면 값을 갱신합니다."""
    with closing(db.get_db(DB_TASK)) as connection:
        cursor = connection.execute(
            f'UPDATE "{TB_PARAMS}" SET "value" = ? WHERE "name" = ?',
            (value, name),
        )
        if cursor.rowcount == 0:
            connection.execute(
                f'INSERT INTO "{TB_PARAMS}" ("name", "value") VALUES (?, ?)',
                (name, value),
            )
        connection.commit()


def ensure_default_params(db: Any) -> None:
    """DB 테이블 초기화 후 화면 파라미터의 기본값을 채웁니다.

    - target_year: 저장된 행이 없거나 값이 비어 있으면 이번 해(YYYY)를 넣습니다.
    - 이미 저장된 값은 사용자 입력을 보존하기 위해 덮어쓰지 않습니다.
    """
    current_year = str(datetime.now().year)
    with closing(db.get_db(DB_TASK)) as connection:
        row = connection.execute(
            f'SELECT "value" FROM "{TB_PARAMS}" WHERE "name" = ?',
            ("target_year",),
        ).fetchone()
        if row is None:
            connection.execute(
                f'INSERT INTO "{TB_PARAMS}" ("name", "value") VALUES (?, ?)',
                ("target_year", current_year),
            )
        elif not str(row["value"] or "").strip():
            connection.execute(
                f'UPDATE "{TB_PARAMS}" SET "value" = ? WHERE "name" = ?',
                (current_year, "target_year"),
            )
        connection.commit()


@router.get("/api/params/{name}")
async def get_param(name: str, request: Request):
    """파라미터 값을 조회합니다. 저장된 행이 없으면 빈 문자열을 반환합니다."""
    _current_user(request)
    db = request.app.state.db
    return {"name": name, "value": _get_param_value(db, name)}


@router.put("/api/params/{name}")
async def put_param(name: str, request: Request, payload: dict = Body(...)):
    """파라미터 값을 저장합니다. 검증 규칙이 등록된 이름은 형식을 확인합니다.

    목표년도 등 파라미터 관리 UI는 기준정보 관리 화면(관리자 전용)으로
    이동했으므로 저장도 super/admin만 할 수 있습니다.
    """
    user = _current_user(request)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    require_csrf(request)
    value = str(payload.get("value", "")).strip() if isinstance(payload, dict) else ""
    rule = PARAM_VALIDATORS.get(name)
    if rule is not None:
        pattern, message = rule
        if not pattern.match(value):
            raise HTTPException(status_code=400, detail=message)
    db = request.app.state.db
    _save_param_value(db, name, value)
    return {"ok": True, "name": name, "value": value}


@router.get("/api/{table}/next_task_no")
async def next_task_no(table: str, request: Request, year: str = "", sdwt: str = ""):
    """과제번호를 계획년도+생성일자+접두사+일련번호3자리로 계산합니다.

    접두사 주체: 개인 과제는 로그인 사용자 아이디, 부서 과제는 분임조
    (특수문자 제거)입니다. 부서 분임오는 sdwt 파라미터로 받을 수 있고,
    없으면 로그인 사용자의 분임조를 씁니다.
    같은 접두사(일련번호 제외)의 번호가 이미 있으면 가장 큰 일련번호+1을
    사용해 연속된 번호가 되도록 합니다.
    """
    user = _current_user(request)
    tb_name, columns = _resolve_table(table)
    db = request.app.state.db
    number_column = _task_no_column(columns)
    # 접두사 주체: 개인=사용자 id, 부서=분임조
    # (특수문자 제거는 _next_task_no 생성 지점에서 일괄 처리)
    prefix_owner = (
        sdwt.strip() or user["sdwt"]
        if tb_name == TB_TASK_DEPT
        else user["id"]
    )
    task_prefix, task_no = _next_task_no(
        db, tb_name, number_column, year, prefix_owner
    )
    return {
        "prefix": task_prefix,
        "task_no": task_no,
        "number_column": number_column,
    }


# ---------- 추가 / 수정 / 삭제 API ----------

@router.post("/api/{table}/add")
async def add_task(table: str, request: Request, payload: dict = Body(...)):
    """새 과제를 등록합니다. 과제 번호는 중복될 수 없습니다.

    부서 과제는 번호(dept_task_no)를 받지 않으면 서버가 자동 발급합니다:
    부서 과제 화면의 "행 추가(+)" 버튼처럼 폼 없이 행을 추가하는 흐름용입니다.
    과제주인/라인/분임조 값이 비어 있으면 로그인 사용자의 정보가 기본값입니다.
    """
    user = _current_user(request)
    require_csrf(request)
    tb_name, columns = _resolve_table(table)
    values = _clean_values(payload, columns, user)
    db = request.app.state.db
    number_column = _task_no_column(columns)

    now = _now()
    if not values.get("cre_date"):
        values["cre_date"] = now[:10]
    if not values.get("year"):
        values["year"] = now[:4]

    if tb_name == TB_TASK_DEPT:
        # 부서 과제 기본값: 분임조는 요청값(툴바에서 선택한 분임조) 또는 로그인
        # 사용자 분임조, 라인은 분임조에 소속된 라인을 찾아 채웁니다.
        if not values.get("sdwt"):
            values["sdwt"] = user["sdwt"]
        # 과제번호 자동 발급: 계획년도+생성일+분임조+일련번호3자리
        # (분임조 이름의 특수문자 제거는 _next_task_no 생성 지점에서 처리)
        if not values.get("dept_task_no"):
            _, values["dept_task_no"] = _next_task_no(
                db, tb_name, number_column, values["year"], values["sdwt"]
            )
        # 그룹 번호: 원본 과제는 자기 과제번호를 그룹 키로 씁니다.
        # (과거 액션아이템 중복 기능으로 남은 구 행도 이 group_no로 한 그룹에 묶입니다.)
        if not values.get("group_no"):
            values["group_no"] = values["dept_task_no"]
        # 과제주인 기본값 없음(사용자 요청): 담당자는 "-"(미선택)로 시작합니다.
        # (담당자 지정은 표의 담당자 셀렉터에서 수동으로 고릅니다.)
        if not values.get("line"):
            values["line"] = _line_of_sdwt(db, values["sdwt"]) or user["line"]
    _ensure_task_no(values, number_column)

    values["created_at"] = now
    values["updated_at"] = now

    try:
        row_id = db.insert_row_data(DB_TASK, tb_name, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(
            status_code=409, detail="이미 존재하는 과제 번호입니다."
        ) from error
    return {"ok": True, "row_id": row_id}


@router.put("/api/{table}/update/{row_id}")
async def update_task(
    table: str, row_id: int, request: Request, payload: dict = Body(...)
):
    """기존 과제를 수정합니다. 본인 과제 또는 관리자만 수정할 수 있습니다."""
    user = _current_user(request)
    require_csrf(request)
    tb_name, columns = _resolve_table(table)
    db = request.app.state.db
    number_column = _task_no_column(columns)

    existing = _get_row(db, tb_name, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    if not _can_manage(existing, user):
        raise HTTPException(status_code=403, detail="수정할 권한이 없습니다.")

    values = _clean_values(payload, columns, user)
    _ensure_task_no(values, number_column)
    values["updated_at"] = _now()

    try:
        _update_row(db, tb_name, row_id, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(
            status_code=409, detail="이미 존재하는 과제 번호입니다."
        ) from error
    # 부서 과제의 대/중/소분류가 수정된 경우: 카드와 연결된 개인 과제(task_indi)
    # 전체(상태 무관)의 같은 내용도 갱신합니다(사용자 요청 — 카드 연동 세부사항은
    # _sync_eff_to_card_tasks 참조).
    # 효과 셀렉터는 그룹 전체 행에 저장하므로 그룹 어느 행의 PUT에서도 같은
    # 값을 동기화합니다(멱등 — 여러 번 실행되어도 결과 동일).
    if tb_name == TB_TASK_DEPT:
        eff_values = {
            key: values[key]
            for key in ("eff_level1", "eff_level2", "eff_level3")
            if key in values
        }
        if eff_values:
            _sync_eff_to_card_tasks(db, existing, eff_values)
    return {"ok": True, "row_id": row_id}


@router.post("/api/{table}/reorder")
async def reorder_tasks(table: str, request: Request, payload: dict = Body(...)):
    """보기모드 분류 블록 수동 정렬 — sort_order 일괄 갱신(부서 과제 전용).

    클라이언트는 그룹(=행 목록)별 적용할 sort_order를 보냅니다:
    ``{"updates": [{"row_ids": [row_id, ...], "sort_order": 0}, ...]}``.
    같은 sort_order인 행은 한 groups로 함께 표시되고, 빈 값('')은 미설정(자동
    정렬)입니다. 정렬 순서는 표시 순서일 뿐 과제 내용이 바뀌지 않으므로
    updated_at은 갱신하지 않습니다. 로그인한 사용자면 수행할 수 있습니다
    (부서 표는 로그인 사용자 전체 열람 — 보기모드 정렬도 동일 범위).
    """
    user = _current_user(request)
    require_csrf(request)
    tb_name, columns = _resolve_table(table)
    if tb_name != TB_TASK_DEPT:
        raise HTTPException(status_code=400, detail="부서 과제만 정렬할 수 있습니다.")
    if "sort_order" not in columns:
        raise HTTPException(
            status_code=400, detail="정렬 순서(sort_order) 컬럼이 없습니다."
        )
    updates = payload.get("updates") if isinstance(payload, dict) else None
    if not isinstance(updates, list):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")

    db = request.app.state.db
    updated = 0
    with closing(db.get_db(DB_TASK)) as connection:
        for entry in updates:
            if not isinstance(entry, dict):
                continue
            row_ids = entry.get("row_ids")
            sort_order = entry.get("sort_order")
            if not isinstance(row_ids, list) or sort_order is None:
                continue
            value = str(sort_order)
            for row_id in row_ids:
                try:
                    rid = int(row_id)
                except (TypeError, ValueError):
                    continue
                connection.execute(
                    f'UPDATE "{tb_name}" SET "sort_order" = ? WHERE row_id = ?',
                    (value, rid),
                )
                updated += 1
        connection.commit()
    return {"ok": True, "updated": updated}


# ---------- 부서 카드 -> 개인 과제 연동 API ----------

@router.post("/api/task_dept/card_task")
async def create_card_task(request: Request, payload: dict = Body(...)):
    """부서 과제 카드 저장과 함께 연결된 개인 과제(task_indi)를 생성합니다.

    부서 과제 표의 과제제목 칸에서 새 카드 행에 내용을 넣고 [저장]하면
    (인풋이 라벨로 바뀌는 시점) 카드 한 장마다 개인 과제가 하나씩 생성됩니다:
    - line/sdwt/year/cre_date: 부서 과제 행과 동일
    - dept_flag: Y(부서과제)
    - task_no: 계획년도+생성일(YYYYMMDD)+분임조명(특수문자 제거)+sub+일련번호3자리
    - subject: 카드 내용(앞뒤 공백 제거)
    - 대/중/소분류(eff_level1/2/3)·중요도(priority): 부서 과제에 값이 있으면 복사
    - 과제상태(status): notset(미설정), 사용도구(use_tool): 공란(미설정 —
      USE_TOOL 사전에 미설정 코드가 없으므로 빈 값 = 미설정)
    - 기타 미확인 정보(과제주인/협력자/설명 등): 공란
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_dept, _ = _resolve_table("task_dept")
    tb_indi, indi_columns = _resolve_table("task_indi")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    try:
        row_id = int(payload.get("row_id") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_id가 올바르지 않습니다.")
    subject = str(payload.get("subject") or "").strip()
    if not subject:
        raise HTTPException(status_code=400, detail="카드 내용을 입력하세요.")

    dept_row = _get_row(db, tb_dept, row_id)
    if dept_row is None:
        raise HTTPException(status_code=404, detail="부서 과제를 찾을 수 없습니다.")
    if not _can_manage(dept_row, user):
        raise HTTPException(status_code=403, detail="카드를 저장할 권한이 없습니다.")

    # 부서 과제 행에서 복사할 값: 라인/분임조/계획년도/생성일은 그대로 동일하게.
    year = str(dept_row.get("year") or "").strip() or datetime.now().strftime("%Y")
    cre_date = str(dept_row.get("cre_date") or "").strip()
    line = str(dept_row.get("line") or "").strip()
    sdwt = str(dept_row.get("sdwt") or "").strip()

    # 과제번호: 계획년도+생성일(YYYYMMDD)+분임조명(특수문자 제거)+sub+일련번호3자리.
    # 부서 과제번호(_next_task_no)와 같은 접두사 언어를 쓰되 "sub" 접미사로
    # 개인 과제 번호 공간을 나눕니다. 생성일은 부서 행의 생성일(YYYY-MM-DD)을
    # YYYYMMDD로 압축해 쓰고, 비어 있으면 오늘 날짜를 씁니다. 일련번호는 같은
    # 접두사(task_indi)의 가장 큰 3자리 번호+1(부서 번호 발급과 같은 규칙).
    cre_compact = re.sub(r"\D", "", cre_date) or datetime.now().strftime("%Y%m%d")
    task_prefix = f"{year}{cre_compact}{_sanitize_no_part(sdwt)}sub"
    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT "task_no" FROM "{tb_indi}" WHERE "task_no" LIKE ?',
            (task_prefix + "%",),
        ).fetchall()
    max_serial = 0
    for row in rows:
        tail = str(row[0] or "")[len(task_prefix):]
        if len(tail) == 3 and tail.isdigit():
            max_serial = max(max_serial, int(tail))

    # 컬럼 매핑: 전체 컬럼을 공란으로 초운 뒤 지정 값만 덮어씁니다
    # (사용자 요청: 기타 미확인 정보는 공란으로 저장).
    values = {column: "" for column in indi_columns}
    values.update(
        {
            "line": line,
            "sdwt": sdwt,
            "year": year,
            "cre_date": cre_date,
            "task_no": f"{task_prefix}{max_serial + 1:03d}",
            "subject": subject,
            "dept_flag": "Y",   # 부서과제
            "status": "notset", # 미설정
        }
    )
    # 대/중/소분류·중요도: 부서 과제에 입력/설정된 경우에만 복사합니다.
    for key in ("eff_level1", "eff_level2", "eff_level3", "priority"):
        copied = str(dept_row.get(key) or "").strip()
        if copied:
            values[key] = copied

    now = _now()
    values["created_at"] = now
    values["updated_at"] = now

    try:
        new_row_id = db.insert_row_data(DB_TASK, tb_indi, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(
            status_code=409, detail="이미 존재하는 과제 번호입니다."
        ) from error
    return {"ok": True, "row_id": new_row_id, "task_no": values["task_no"]}


@router.get("/api/task_dept/card_tasks")
async def card_tasks(request: Request, task_nos: str = ""):
    """카드 과제 표시 정보 일괄 조회 — 부서 화면 "진행중인업무" 컬럼용.

    화면이 카드들의 과제번호(task_nos, 쉼표 구분)를 일괄 보내면 task_no별
    표시 정보를 돌려줍니다:
    - task_indi 조회: subject(과제제목), owner/owner_name(담당자 이름),
      progress, updated_at — 담당자 이름 호버 팁은 "progress [updated_at]"
    - job(담당자)이 배정되지 않은 task_no: parameters(task_request) 상태 —
      "request" = 배정중(request_owner: 요청한 사용자),
      "reject" = 요청한 사용자가 거절함
    - owner id·요청 대상 id는 화면 표시용으로 이름으로 바꿉니다
      (시스템 관례: 화면에는 이름, 저장에는 id).
    찾지 못한 과제번호는 subject 빈 값으로 돌려줍니다(화면은 과제번호로 폴백).
    """
    _current_user(request)  # 로그인 게이트(부서 화면과 동일한 조회 권한)
    db = request.app.state.db
    tb_indi, _ = _resolve_table("task_indi")
    # 요청 목록: 공백 제거·중복 제거·상한(300개) — 쿼리스트링 남용 방지
    requested: list[str] = []
    for raw in task_nos.split(","):
        task_no = raw.strip()
        if task_no and task_no not in requested:
            requested.append(task_no)
        if len(requested) >= 300:
            break
    # task_request 상태: task_no -> 항목([id, task_no, status]) —
    # 같은 과제번호 항목이 여러 개면 마지막 것이 유효(재요청 대체 관례)
    request_by_task: dict[str, list[str]] = {}
    for entry in _load_task_requests(db):
        request_by_task[entry[1]] = entry
    # task_indi 조회: 요청된 과제번호의 표시 컬럼(owner/subject/progress/updated_at)
    found: dict[str, dict[str, str]] = {}
    if requested:
        placeholders = ", ".join("?" for _ in requested)
        with closing(db.get_db(DB_TASK)) as connection:
            rows = connection.execute(
                f'SELECT "task_no", "owner", "subject", "progress", "updated_at" '
                f'FROM "{tb_indi}" WHERE "task_no" IN ({placeholders})',
                requested,
            ).fetchall()
        for row in rows:
            found[str(row["task_no"])] = {
                "owner": str(row["owner"] or "").strip(),
                "subject": str(row["subject"] or ""),
                "progress": str(row["progress"] or ""),
                "updated_at": str(row["updated_at"] or ""),
            }
    # 이름을 조회할 id: owner + 요청 대상 id(user_list 일괄 조회)
    name_ids: set[str] = set()
    for info in found.values():
        if info["owner"]:
            name_ids.add(info["owner"])
    for task_no in requested:
        entry = request_by_task.get(task_no)
        if entry is not None and entry[0]:
            name_ids.add(entry[0])
    names: dict[str, str] = {}
    if name_ids:
        user_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})
        for record in user_rows.to_dict(orient="records"):
            uid = str(record.get("id", ""))
            if uid in name_ids:
                names[uid] = str(record.get("name", "") or "")
    items: list[dict[str, str]] = []
    for task_no in requested:
        info = found.get(task_no) or {}
        owner = str(info.get("owner", ""))
        entry = request_by_task.get(task_no)
        request_owner = str(entry[0]) if entry is not None else ""
        items.append(
            {
                "task_no": task_no,
                "subject": str(info.get("subject", "")),
                "owner": owner,
                "owner_name": names.get(owner, owner) if owner else "",
                "progress": str(info.get("progress", "")),
                "updated_at": str(info.get("updated_at", "")),
                "request_status": str(entry[2]) if entry is not None else "",
                "request_owner": request_owner,
                "request_owner_name": (
                    names.get(request_owner, request_owner) if request_owner else ""
                ),
            }
        )
    return {"items": items}


@router.post("/api/task_dept/card_task_subject")
async def card_task_subject(request: Request, payload: dict = Body(...)):
    """카드 과제 제목 변경 저장(task_indi.subject).

    "진행중인업무" 컬럼의 과제제목은 연결된 개인 과제의 task_indi.subject
    자체가므로, 카드 행 [수정] 저장 시 이 엔드포인트로 갱신합니다.
    권한은 카드 저장(create_card_task)과 동일: 부서 과제 주인/관리자
    (_can_manage(dept 행)) — owner가 비어 있는 카드 과제는 개인 과제 수정
    엔드포인트(PUT update)로 바꿀 수 없기(403)에 별도 엔드포인트가 필요합니다.
    과제번호는 부서 행의 task_items(카드 목록)에 포함되어야 합니다.
    updated_at도 함께 갱신합니다(담당자 이름 호버 팁에 표시되는 값).
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_dept, _ = _resolve_table("task_dept")
    tb_indi, _ = _resolve_table("task_indi")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    try:
        row_id = int(payload.get("row_id") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_id가 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    subject = str(payload.get("subject") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    if not subject:
        raise HTTPException(status_code=400, detail="과제 제목을 입력하세요.")
    dept_row = _get_row(db, tb_dept, row_id)
    if dept_row is None:
        raise HTTPException(status_code=404, detail="부서 과제를 찾을 수 없습니다.")
    if not _can_manage(dept_row, user):
        raise HTTPException(status_code=403, detail="카드를 수정할 권한이 없습니다.")
    # 소속 검사: 부서 행의 카드 목록(task_items)에 있는 과제번호인지
    if task_no not in _card_task_nos(dept_row.get("task_items")):
        raise HTTPException(
            status_code=404, detail="이 부서 과제에 연결된 과제번호가 아닙니다."
        )
    now = _now()
    with closing(db.get_db(DB_TASK)) as connection:
        cursor = connection.execute(
            f'UPDATE "{tb_indi}" SET "subject" = ?, "updated_at" = ? '
            'WHERE "task_no" = ?',
            (subject, now, task_no),
        )
        connection.commit()
        updated = cursor.rowcount
    if updated == 0:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    return {"ok": True, "task_no": task_no, "subject": subject, "updated_at": now}


@router.post("/api/task_dept/card_task_release")
async def card_task_release(request: Request, payload: dict = Body(...)):
    """[빼기] 버튼 — 과제를 부서 "진행중인업무" 목록에서 제외합니다.

    두 동작을 함께 수행합니다:
    - 부서 행 task_items(카드 목록)에서 과제번호를 제거하고 저장합니다
      (현재 형식 [task_no, ...] JSON — 순서 보존, 대상만 제거; updated_at도 갱신).
    - 연결된 개인 과제(task_indi)의 dept_flag를 N(부서과제 플래그 해제),
      dept_sign을 NULL(요청/승인/거절 이력 소거)로 바꿉니다.
    권한은 카드 저장과 동일: 부서 과제 주인/관리자(_can_manage(dept 행)).
    과제번호는 부서 행의 task_items에 포함되어야 합니다(소속 검사).
    task_indi 행이 없으면 task_items 제거만 수행합니다(목록 정리 — 별도 오류 없음).
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_dept, _ = _resolve_table("task_dept")
    tb_indi, _ = _resolve_table("task_indi")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    try:
        row_id = int(payload.get("row_id") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_id가 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    dept_row = _get_row(db, tb_dept, row_id)
    if dept_row is None:
        raise HTTPException(status_code=404, detail="부서 과제를 찾을 수 없습니다.")
    if not _can_manage(dept_row, user):
        raise HTTPException(status_code=403, detail="카드를 제외할 권한이 없습니다.")
    nos = _card_task_nos(dept_row.get("task_items"))
    if task_no not in nos:
        raise HTTPException(
            status_code=404, detail="이 부서 과제에 연결된 과제번호가 아닙니다."
        )
    # 1) task_items에서 과제번호 제거 후 저장(순서 보존 — 현재 형식 JSON)
    remaining = [no for no in nos if no != task_no]
    _update_row(
        db,
        tb_dept,
        row_id,
        {"task_items": json.dumps(remaining), "updated_at": _now()},
    )
    # 2) task_indi 부서과제 플래그 해제(dept_flag=N, dept_sign=NULL)
    #    행이 없으면 목록 제거만 (별도 오류 없음).
    with closing(db.get_db(DB_TASK)) as connection:
        connection.execute(
            f'UPDATE "{tb_indi}" SET "dept_flag" = ?, "dept_sign" = NULL '
            'WHERE "task_no" = ?',
            ("N", task_no),
        )
        connection.commit()
    # 3) task_request 항목 정리: 담당자 배정이 배정중 상태에서 제외하면
    #    요청 대상의 수락 대기 목록에 유령 요청이 남지 않게 합니다(사용자 지시).
    _drop_task_requests(db, task_no)
    return {"ok": True, "task_no": task_no, "task_items": remaining}


@router.post("/api/task_dept/card_task_remove")
async def card_task_remove(request: Request, payload: dict = Body(...)):
    """[삭제] 버튼 — 카드를 목록(task_items)에서만 제거합니다.

    카드 삭제는 목록 연결만 해제합니다: 연결된 개인 과제(task_indi) 행은
    그대로 둡니다(빼기(card_task_release)와의 차이 — 빼기는 dept_flag=N/
    dept_sign=NULL까지 처리합니다).
    함께: parameters(task_request)에서 해당 과제번호의 요청 항목(배정중/
    거절)을 삭제합니다 — 담당자 배정 요청이 진행중인 상태에서 카드를 삭제하면
    요청 대상의 수락 대기 목록에 유령 요청이 남지 않게 합니다(사용자 지시).
    권한은 카드 저장과 동일: 부서 과제 주인/관리자(_can_manage(dept 행)).
    과제번호는 부서 행의 task_items에 포함되어야 합니다(소속 검사).
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_dept, _ = _resolve_table("task_dept")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    try:
        row_id = int(payload.get("row_id") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_id가 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    dept_row = _get_row(db, tb_dept, row_id)
    if dept_row is None:
        raise HTTPException(status_code=404, detail="부서 과제를 찾을 수 없습니다.")
    if not _can_manage(dept_row, user):
        raise HTTPException(status_code=403, detail="카드를 삭제할 권한이 없습니다.")
    nos = _card_task_nos(dept_row.get("task_items"))
    if task_no not in nos:
        raise HTTPException(
            status_code=404, detail="이 부서 과제에 연결된 과제번호가 아닙니다."
        )
    # 1) task_items에서 과제번호 제거 후 저장(순서 보존 — 현재 형식 JSON)
    remaining = [no for no in nos if no != task_no]
    _update_row(
        db,
        tb_dept,
        row_id,
        {"task_items": json.dumps(remaining), "updated_at": _now()},
    )
    # 2) task_request 항목 정리(배정중/거절 — 카드가 사라진 과제의 요청 잔재 제거)
    _drop_task_requests(db, task_no)
    return {"ok": True, "task_no": task_no, "task_items": remaining}


@router.get("/api/task_dept/personal_tasks")
async def personal_tasks_for_sdwt(request: Request):
    """개인업무 모달: 로그인 사용자의 분임조(sdwt) 소속 개인 과제(task_indi) 목록.

    부서 과제 화면의 [개인업무] 버튼이 여는 선택 모달이 씁니다.
    조건: task_indi의 sdwt = 로그인 사용자 sdwt (기타 조건 없음).
    """
    user = _current_user(request)
    tb_indi, _ = _resolve_table("task_indi")
    db = request.app.state.db
    rows = db.get_row_data(DB_TASK, tb_indi, {"sdwt": user["sdwt"]})
    items: list[dict[str, Any]] = []
    for record in rows.to_dict(orient="records"):
        # row_id는 화면에서 행을 구분하는 키이므로 정수로 맞춰줍니다.
        record["row_id"] = int(record["row_id"])
        items.append(record)
    return {"items": items, "total": len(items)}


# ---------- 과제 요청(task_request): 부서 카드 → 분임원 배정 요청 ----------
# parameters 테이블의 name=task_request 한 행에 value(JSON 배열)로 모든 요청을
# 저장합니다: [[분임원 id, 과제번호, 상태], ...] — 상태는 "request"(수락 대기)
# 또는 "reject"(거절). name이 UNIQUE라 행 하나는 여러 항목을 배열로 담습니다.
# 수락(accept)하면 해당 task_no 항목이 삭제되고(비어 있으면 행 삭제),
# 거절(reject)하면 상태가 "reject"로 바뀐 뒤 보존됩니다(사용자 요청).

TASK_REQUEST_PARAM = "task_request"


def _load_task_requests(db: Any) -> list[list[str]]:
    """task_request 파라미터 값을 요청 항목 목록으로 정리합니다.

    값이 비어 있거나 JSON이 아니거나 항목 형식이 맞지 않으면 건너뜁니다.
    """
    raw = _get_param_value(db, TASK_REQUEST_PARAM)
    if not raw.strip():
        return []
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    entries: list[list[str]] = []
    for entry in parsed:
        if isinstance(entry, list) and len(entry) == 3:
            entries.append([str(entry[0]), str(entry[1]), str(entry[2])])
    return entries


def _save_task_requests(db: Any, entries: list[list[str]]) -> None:
    """요청 항목 목록을 저장합니다. 목록이 비어 있으면 행을 삭제합니다."""
    if entries:
        _save_param_value(
            db, TASK_REQUEST_PARAM, json.dumps(entries, ensure_ascii=False)
        )
        return
    with closing(db.get_db(DB_TASK)) as connection:
        connection.execute(
            f'DELETE FROM "{TB_PARAMS}" WHERE "name" = ?', (TASK_REQUEST_PARAM,)
        )
        connection.commit()


def _find_task_request(
    entries: list[list[str]], uid: str, task_no: str
) -> list[str] | None:
    """내(id) 과제번호(task_no)의 수락 대기("request") 요청 항목을 찾습니다."""
    for entry in entries:
        if entry[0] == uid and entry[1] == task_no and entry[2] == "request":
            return entry
    return None


def _drop_task_requests(db: Any, task_no: str) -> int:
    """parameters(task_request)에서 해당 과제번호의 요청 항목을 모두 삭제합니다.

    카드 삭제/빼기로 과제가 "진행중인업무" 목록에서 빠지면, 남는 요청 항목
    ("request" 배정중/"reject" 거절)이 요청 대상의 수락 대기 목록에 유령
    요청으로 남습니다 — 함께 정리합니다(사용자 지시: 담당자 배정이 배정중
    상태에서 아이템을 삭제하면 요청 부분도 삭제). 삭제된 항목 수를 반환합니다.
    """
    entries = _load_task_requests(db)
    remaining = [entry for entry in entries if entry[1] != task_no]
    removed = len(entries) - len(remaining)
    if removed:
        _save_task_requests(db, remaining)
    return removed


@router.get("/api/task_dept/member_workload")
async def member_workload(request: Request, task_no: str = ""):
    """[담당자 배정] 모달: 카드 과제의 분임조(sdwt) 인원별 개인과제 집계.

    카드에 연결된 개인과제(task_no)의 분임조에 소속된 인원(본인 포함)별로
    task_indi 통계를 셉니다(사용자 요청 컬럼):
    - total: 총 과제수 (담당 owner 기준)
    - dept_tasks: 부서업무 (담당 + dept_flag=Y)
    - doing / comp: 진행수 / 완료수 (담당 + 상태)
    - ready_notset: 시작전·미설정 (담당 + ready/notset — STATUS_BUCKETS)
    - hold_drop: 취소·보류 (담당 + hold/drop — STATUS_BUCKETS)
    - collab: 협업수 (공동작업자로 포함된 전체 과제 — owner 무관)
    """
    user = _current_user(request)
    db = request.app.state.db
    tb_indi, _ = _resolve_table("task_indi")
    # 집계 대상 분임조: 카드 과제의 sdwt(비어 있으면 로그인 사용자 분임조)
    sdwt = str(user.get("sdwt", "") or "")
    task_no = task_no.strip()
    if task_no:
        with closing(db.get_db(DB_TASK)) as connection:
            row = connection.execute(
                f'SELECT "sdwt" FROM "{tb_indi}" WHERE "task_no" = ?', (task_no,)
            ).fetchone()
        if row is not None:
            sdwt = str(row[0] or "").strip() or sdwt
    # 분임원 목록: 같은 부서+분임조 사용자(본인 포함)
    user_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})
    members: list[dict[str, str]] = []
    for record in user_rows.to_dict(orient="records"):
        uid = str(record.get("id", ""))
        if not uid:
            continue
        if (
            str(record.get("dept", "")) == user["dept"]
            and str(record.get("sdwt", "") or "") == sdwt
        ):
            members.append({"id": uid, "name": str(record.get("name", ""))})
    member_ids = {member["id"] for member in members}
    # 개인과제 통계: 담당(owner) 기준 집계 + 협업(co-worker) 기준 집계
    stats: dict[str, dict[str, int]] = {}

    def bucket_for(uid: str) -> dict[str, int]:
        return stats.setdefault(
            uid,
            {
                "total": 0,
                "dept_tasks": 0,
                "doing": 0,
                "comp": 0,
                "ready_notset": 0,
                "hold_drop": 0,
                "collab": 0,
            },
        )

    indi_rows = db.get_row_data(DB_TASK, TB_TASK_INDI, {"all": "all"})
    for record in indi_rows.to_dict(orient="records"):
        owner = str(record.get("owner", "") or "")
        if owner:
            bucket = bucket_for(owner)
            bucket["total"] += 1
            if str(record.get("dept_flag", "") or "") == "Y":
                bucket["dept_tasks"] += 1
            status_bucket = STATUS_BUCKETS.get(str(record.get("status", "") or ""), "")
            if status_bucket:
                bucket[status_bucket] += 1
        for coworker in _coworker_ids(record.get("co-worker")):
            if coworker in member_ids:
                bucket_for(coworker)["collab"] += 1
    items: list[dict[str, Any]] = []
    for member in members:
        workload = stats.get(member["id"]) or {
            "total": 0,
            "dept_tasks": 0,
            "doing": 0,
            "comp": 0,
            "ready_notset": 0,
            "hold_drop": 0,
            "collab": 0,
        }
        items.append({"id": member["id"], "name": member["name"], **workload})
    return {"items": items, "sdwt": sdwt}


@router.post("/api/task_dept/request_task")
async def request_task(request: Request, payload: dict = Body(...)):
    """카드 [담당자 배정]→[선택]: 카드 개인과제를 분임원에게 요청합니다.

    parameters(name=task_request)에 [분임원 id, 과제번호, "request"] 항목을
    저장합니다. 같은 과제번호의 기존 요청 항목은 새 요청으로 대체합니다.
    권한은 카드 저장(create_card_task)과 동일한 부서 과제 주인/관리자 기준입니다.
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_dept, _ = _resolve_table("task_dept")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    try:
        row_id = int(payload.get("row_id") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="row_id가 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    owner = str(payload.get("owner") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="카드에 연결된 개인과제가 없습니다.")
    if not owner:
        raise HTTPException(status_code=400, detail="요청할 분임원을 선택하세요.")
    dept_row = _get_row(db, tb_dept, row_id)
    if dept_row is None:
        raise HTTPException(status_code=404, detail="부서 과제를 찾을 수 없습니다.")
    if not _can_manage(dept_row, user):
        raise HTTPException(status_code=403, detail="과제를 요청할 권한이 없습니다.")
    entries = [entry for entry in _load_task_requests(db) if entry[1] != task_no]
    entries.append([owner, task_no, "request"])
    _save_task_requests(db, entries)
    return {"ok": True, "task_no": task_no, "owner": owner}


@router.get("/api/task_indi/task_requests")
async def task_requests(request: Request):
    """개인 화면 배너: 나에게 온 수락 대기 요청(task_request) 과제 행 목록.

    parameters(task_request)에서 내 id + 상태 "request" 항목을 찾고, 각 항목의
    과제번호(task_no)에 해당하는 개인과제 행 전체를 반환합니다.
    (배너 개수 =len(items), 제목 리스트 모달과 수정 모달용 행 데이터)
    """
    user = _current_user(request)
    db = request.app.state.db
    tb_indi, _ = _resolve_table("task_indi")
    uid = user["id"]
    mine = [
        entry[1]
        for entry in _load_task_requests(db)
        if entry[0] == uid and entry[2] == "request"
    ]
    items: list[dict[str, Any]] = []
    if mine:
        with closing(db.get_db(DB_TASK)) as connection:
            for task_no in mine:
                row = connection.execute(
                    f'SELECT * FROM "{tb_indi}" WHERE "task_no" = ?', (task_no,)
                ).fetchone()
                if row is not None:
                    items.append(dict(row))
    return {"items": items}


@router.post("/api/task_indi/accept_request")
async def accept_request(request: Request, payload: dict = Body(...)):
    """받은 과제 요청 수락(저장): 나의 과제로 등록합니다.

    조건: 내 id + task_no + 상태 "request" 요청 항목이 있어야 합니다
    (요청 내역 자체가 권한입니다). 절차:
    1) 폼 값(수정한 경우)을 개인과제 행에 저장합니다(task_no 변경은 불가).
    2) owner=나, dept_sign=Y(승인함), dept_flag=Y(부서과제 연결)로 바꿉니다.
    3) parameters(task_request)에서 해당 task_no 항목을 삭제합니다.
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    tb_indi, indi_columns = _resolve_table("task_indi")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    uid = user["id"]
    entries = _load_task_requests(db)
    if _find_task_request(entries, uid, task_no) is None:
        raise HTTPException(status_code=403, detail="수락할 요청 내역이 없습니다.")
    raw_values = payload.get("values")
    values = _clean_values(
        raw_values if isinstance(raw_values, dict) else {}, indi_columns, user
    )
    values.pop("task_no", None)  # 과제 번호는 변경하지 않습니다.
    values["owner"] = uid
    values["dept_sign"] = "Y"
    values["dept_flag"] = "Y"
    values["updated_at"] = _now()
    with closing(db.get_db(DB_TASK)) as connection:
        assignments = ", ".join(f'"{column}" = ?' for column in values)
        cursor = connection.execute(
            f'UPDATE "{tb_indi}" SET {assignments} WHERE "task_no" = ?',
            (*values.values(), task_no),
        )
        connection.commit()
        updated = cursor.rowcount
    if updated == 0:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    entries = [
        entry
        for entry in entries
        if not (entry[0] == uid and entry[1] == task_no)
    ]
    _save_task_requests(db, entries)
    return {"ok": True, "task_no": task_no, "owner": uid, "dept_sign": "Y"}


@router.post("/api/task_indi/reject_request")
async def reject_request(request: Request, payload: dict = Body(...)):
    """받은 과제 요청 거절: 요청 항목의 상태를 "reject"로 바꿔 저장합니다.

    과제 행은 손대지 않습니다(거절 = 수락 대기 목록에서만 제거, 항목은 보존).
    조건: 내 id + task_no + 상태 "request" 요청 항목이 있어야 합니다.
    """
    user = _current_user(request)
    require_csrf(request)
    db = request.app.state.db
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    task_no = str(payload.get("task_no") or "").strip()
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    uid = user["id"]
    entries = _load_task_requests(db)
    entry = _find_task_request(entries, uid, task_no)
    if entry is None:
        raise HTTPException(status_code=403, detail="거절할 요청 내역이 없습니다.")
    entry[2] = "reject"
    _save_task_requests(db, entries)
    return {"ok": True, "task_no": task_no, "status": "reject"}


def _card_task_nos(task_items_raw: Any) -> list[str]:
    """task_items(카드 JSON)에서 연결된 개인 과제번호(task_no)를 추출합니다.

    카드 형식(현재): 순수 문자열 배열 [task_no, ...] — "진행중인업무" 컬럼에
    표시할 카드 목록(과제제목/담당자는 task_indi에서 조회).
    구 형식({text, taskNo, kind} 객체 배열): 객체에서 taskNo를 추출합니다
    (다음 카드 저장 때 현재 형식으로 다시 저장됩니다).
    비 JSON·오염 데이터는 카드 없음으로 간주합니다.
    """
    raw = str(task_items_raw or "").strip()
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    nos: list[str] = []
    for entry in parsed:
        if isinstance(entry, str):
            task_no = entry.strip()
        elif isinstance(entry, dict):
            task_no = str(entry.get("taskNo") or "").strip()
        else:
            continue
        if task_no and task_no not in nos:
            nos.append(task_no)
    return nos


def _sync_eff_to_card_tasks(
    db: Any, dept_row: dict[str, Any], eff_values: dict[str, str]
) -> int:
    """부서 과제 대/중/소분류 변경을 연결된 개인 과제(task_indi)에 동기화합니다.

    부서 행과 같은 그룹(group_no) 전체 행의 task_items(카드)를 읽어 카드에
    연결된 개인 과제번호(taskNo)를 모으고, 카드와 연결된 모든 task_indi
    과제(상태 무관 — 전체)의 해당 분류 컬럼을 새 값으로 갱신합니다
    (사용자 요청: 최초 "진행중만"에서 전체로 확장).
    eff_values에 없는 컬럼은 건드리지 않습니다(부분 갱신 —
    효과 셀렉터는 대분류/중분류/소분류 변경 시 필요한 키만 보냅니다).
    갱신된 과제 수를 반환합니다.
    """
    tb_indi, indi_columns = _resolve_table("task_indi")
    if not all(column in indi_columns for column in eff_values):
        return 0
    # 카드(task_items)는 그룹 대표 행에 저장되지만, 그룹 전체 행을 훑어
    # 대표 행 식별과 무관하게 연결 과제번호를 모읍니다(수정된 행 자체도 포함).
    raw_items = [dept_row.get("task_items")]
    group_no = str(dept_row.get("group_no") or "").strip()
    if group_no:
        with closing(db.get_db(DB_TASK)) as connection:
            rows = connection.execute(
                f'SELECT "task_items" FROM "{TB_TASK_DEPT}" WHERE "group_no" = ?',
                (group_no,),
            ).fetchall()
        raw_items.extend(row["task_items"] for row in rows)
    task_nos: list[str] = []
    for raw in raw_items:
        for task_no in _card_task_nos(raw):
            if task_no not in task_nos:
                task_nos.append(task_no)
    if not task_nos:
        return 0
    assignments = ", ".join(f'"{column}" = ?' for column in eff_values)
    params = list(eff_values.values())
    updated = 0
    with closing(db.get_db(DB_TASK)) as connection:
        for task_no in task_nos:
            # 상태 조건 없음: 카드와 연결된 전체 과제(상태 무관)를 갱신합니다.
            cursor = connection.execute(
                f'UPDATE "{tb_indi}" SET {assignments} '
                'WHERE "task_no" = ?',
                (*params, task_no),
            )
            updated += cursor.rowcount
        connection.commit()
    return updated


# ---------- 간트 차트 생성기 저장 API ----------

# 한글 라벨 -> 상태 코드 역색인 맵(파생 상태 라벨을 코드로 맞추기 위함)
_STATUS_BY_LABEL = {label: code for code, label in STATUS.items() if code}


def _map_status_code(value: Any) -> str:
    """상태 값(코드 또는 한글 라벨)을 코드로 맞춥니다.

    간트 차트 생성기 상태 셀렉터는 코드("doing")나 한글 라벨("진행중")
    값이 올 수 있습니다. 알 수 없는 값은 빈 문자열로 저장합니다.
    """
    text = str(value or "").strip()
    if text in STATUS:
        return text
    return _STATUS_BY_LABEL.get(text, "")


def _clean_sub_name(value: Any) -> str:
    """서브아이템 제목을 정리합니다: 앞뒤 공백 제거, 줄바꿈 제거."""
    return re.sub(r"[\r\n]+", "", str(value or "")).strip()


def _new_sub_no() -> str:
    """task_sub 고유 번호(no)에 넣을 전역 고유값을 만듭니다."""
    stamp = datetime.now().strftime("%y%m%d%H%M%S")
    return f"{stamp}{uuid.uuid4().hex[:8]}"


@router.post("/api/task_indi/save_gantt/{row_id}")
async def save_gantt(row_id: int, request: Request, payload: dict = Body(...)):
    """간트 차트 생성기 저장: 서브아이템(task_sub) 정비 + 과제(task_indi) 갱신.

    절차:
    1) 점검: 모든 서브아이템에 제목이 있어야 합니다(하나라도 비면 전체 거부).
    2) 데이터 정비: 이 task_no의 기존 서브아이템 행을 삭제하고 새로 만듭니다.
       - task_no: 메인 과제번호 / item_no: 서브아이템 순번
       - item_name: 제목(공백 제거, 줄바꿈 제거) / item_status: 상태
       - item_progress: 완료(comp)된 서브아이템의 백분율
       - target_sDate/target_eDate: 계획 시작/종료일
       - result_sDate/result_eDate: 실행 시작/종료일
    3) task_indi 갱신: status, progress(item_progress와 같은 값), 날짜 4종,
       sub_item_count(서브아이템 갯수 — 취소(drop)는 없는 것으로 제외).
    """
    user = _current_user(request)
    require_csrf(request)
    tb_name, _ = _resolve_table("task_indi")
    db = request.app.state.db

    existing = _get_row(db, tb_name, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    if not _can_manage(existing, user):
        raise HTTPException(status_code=403, detail="수정할 권한이 없습니다.")

    task_no = str(existing.get("task_no", "") or "")
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없는 과제입니다.")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="요청 본문이 올바르지 않습니다.")
    raw_items = payload.get("items") or []
    if not isinstance(raw_items, list):
        raise HTTPException(status_code=400, detail="서브아이템 목록이 올바르지 않습니다.")

    # 1) 점검: 서브아이템 제목(공백/줄바꿈 제거 후 빈 항목이 있으면 전체 거부)
    items: list[dict[str, str]] = []
    for index, raw in enumerate(raw_items):
        if not isinstance(raw, dict):
            raise HTTPException(
                status_code=400,
                detail=f"{index + 1}번째 서브아이템 정보가 올바르지 않습니다.",
            )
        name = _clean_sub_name(raw.get("item_name"))
        if not name:
            raise HTTPException(
                status_code=400,
                detail=f"{index + 1}번째 서브아이템의 제목이 비어 있습니다.",
            )
        items.append(
            {
                "item_no": str(index + 1),
                "item_name": name,
                "item_status": _map_status_code(raw.get("item_status")),
                "target_sDate": str(raw.get("target_sDate", "") or "").strip(),
                "target_eDate": str(raw.get("target_eDate", "") or "").strip(),
                "result_sDate": str(raw.get("result_sDate", "") or "").strip(),
                "result_eDate": str(raw.get("result_eDate", "") or "").strip(),
            }
        )

    # 2) 아이템 카운트·완료 백분율: 취소(drop) 상태의 서브아이템은 없는
    #    것처럼 취급합니다 — 카운트(sub_item_count)와 진행률 분모에서 제외합니다.
    #    (진행률 = 완료(comp)된 아이템 / 세는 아이템, 세는 아이템이 없으면 0)
    counted = [item for item in items if item["item_status"] != "drop"]
    total = len(counted)
    done = sum(1 for item in counted if item["item_status"] == "comp")
    progress = str(round(done * 100 / total)) if total else "0"

    # 3) 데이터 정비 + 저장(하나의 트랜잭션: 중간 실패 시 전부 되돌립니다)
    with closing(db.get_db(DB_TASK)) as connection:
        try:
            connection.execute(
                f'DELETE FROM "{TB_TASK_SUB}" WHERE "task_no" = ?', (task_no,)
            )
            for item in items:
                connection.execute(
                    f'INSERT INTO "{TB_TASK_SUB}" '
                    '("no", "task_no", "item_no", "item_name", "item_status", '
                    '"item_progress", "target_sDate", "target_eDate", '
                    '"result_sDate", "result_eDate") '
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        _new_sub_no(),
                        task_no,
                        item["item_no"],
                        item["item_name"],
                        item["item_status"],
                        progress,
                        item["target_sDate"],
                        item["target_eDate"],
                        item["result_sDate"],
                        item["result_eDate"],
                    ),
                )
            connection.execute(
                f'UPDATE "{tb_name}" SET "status" = ?, "progress" = ?, '
                '"target_sDate" = ?, "target_eDate" = ?, "result_sDate" = ?, '
                '"result_eDate" = ?, "sub_item_count" = ?, "updated_at" = ? '
                "WHERE row_id = ?",
                (
                    _map_status_code(payload.get("status")),
                    progress,
                    str(payload.get("target_sDate", "") or "").strip(),
                    str(payload.get("target_eDate", "") or "").strip(),
                    str(payload.get("result_sDate", "") or "").strip(),
                    str(payload.get("result_eDate", "") or "").strip(),
                    str(total),
                    _now(),
                    row_id,
                ),
            )
            connection.commit()
        except Exception:
            connection.rollback()
            raise
    return {"ok": True, "sub_item_count": total, "progress": progress}


@router.get("/api/task_indi/sub_items/{row_id}")
async def get_sub_items(row_id: int, request: Request):
    """과제별 서브아이템 목록을 반환합니다(간트 차트 생성기 복원용).

    task_sub에서 이 과제의 task_no로 조회하고 item_no 순서로 정렬합니다.
    (저장 시 삭제 후 재생성하므로 현재 목록과 순서가 그대로 반영됩니다)
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table("task_indi")
    db = request.app.state.db

    existing = _get_row(db, tb_name, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    if not _can_manage(existing, user):
        raise HTTPException(status_code=403, detail="조회할 권한이 없습니다.")

    task_no = str(existing.get("task_no", "") or "")
    if not task_no:
        return {"items": []}

    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT "item_no", "item_name", "item_status", '
            '"target_sDate", "target_eDate", "result_sDate", "result_eDate" '
            f'FROM "{TB_TASK_SUB}" WHERE "task_no" = ? '
            'ORDER BY CAST("item_no" AS INTEGER), "row_id"',
            (task_no,),
        ).fetchall()
    items = [
        {
            "item_no": str(row["item_no"] or ""),
            "item_name": str(row["item_name"] or ""),
            "item_status": str(row["item_status"] or ""),
            "target_sDate": str(row["target_sDate"] or ""),
            "target_eDate": str(row["target_eDate"] or ""),
            "result_sDate": str(row["result_sDate"] or ""),
            "result_eDate": str(row["result_eDate"] or ""),
        }
        for row in rows
    ]
    return {"items": items}


@router.get("/api/task_indi/kanban_rows")
async def kanban_table_rows(request: Request):
    """task_no 목록에 대한 칸반 테이블 행을 반환합니다(과제+서브아이템 한 번에).

    칸반 테이블 생성기(task_kanban_table.js)가 task_no 목록으로 요청합니다.
    조회 범위는 과제 목록 API와 동일한 규칙(관리자 모드=전체,
    구성원·개인 모드=담당/협력)을 따르며, 존재하지 않거나 범위 밖의
    task_no는 not_found 목록으로 돌려줍니다.
    각 과제에는 해당 task_no의 서브아이템(task_sub)이 item_no 순서로 포함됩니다.
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table("task_indi")
    db = request.app.state.db

    # task_no 목록: 반복 쿼리 파라미터(task_no=a&task_no=b)와
    # 쉼표 구분 단일 파라미터(task_no=a,b) 모두 받습니다.
    task_nos: list[str] = []
    for raw in request.query_params.getlist("task_no"):
        for part in str(raw).split(","):
            value = part.strip()
            if value and value not in task_nos:
                task_nos.append(value)
    if not task_nos:
        raise HTTPException(status_code=400, detail="task_no를 1개 이상 제공하세요.")
    if len(task_nos) > 200:
        raise HTTPException(
            status_code=400, detail="한 번에 최대 200개 과제까지 조회할 수 있습니다."
        )

    placeholders = ", ".join("?" for _ in task_nos)
    params = tuple(task_nos)
    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT "row_id", "task_no", "subject", "status", "owner", "co-worker", '
            '"target_sDate", "target_eDate", "result_sDate", "result_eDate" '
            f'FROM "{tb_name}" WHERE "task_no" IN ({placeholders})',
            params,
        ).fetchall()
        sub_rows = connection.execute(
            f'SELECT "task_no", "item_no", "item_name", "item_status", '
            '"target_sDate", "target_eDate", "result_sDate", "result_eDate" '
            f'FROM "{TB_TASK_SUB}" WHERE "task_no" IN ({placeholders}) '
            'ORDER BY CAST("item_no" AS INTEGER), "row_id"',
            params,
        ).fetchall()

    # 서브아이템을 task_no별로 묶습니다(행 구성 시 사용).
    subs_by_task: dict[str, list[dict[str, Any]]] = {}
    for row in sub_rows:
        subs_by_task.setdefault(str(row["task_no"] or ""), []).append(
            {
                "item_no": str(row["item_no"] or ""),
                "item_name": str(row["item_name"] or ""),
                "item_status": str(row["item_status"] or ""),
                "target_sDate": str(row["target_sDate"] or ""),
                "target_eDate": str(row["target_eDate"] or ""),
                "result_sDate": str(row["result_sDate"] or ""),
                "result_eDate": str(row["result_eDate"] or ""),
            }
        )

    # 조회 범위는 보기 모드를 반영합니다(개인 모드: 관리자도 담당/협력만).
    admin = _is_admin_view(request, user)
    uid = str(user["id"])
    found: dict[str, dict[str, Any]] = {}
    for row in rows:
        task_no = str(row["task_no"] or "")
        # 범위 검사: 구성원은 담당/협력 과제만 봅니다(목록 API와 같은 규칙).
        if not admin and str(row["owner"] or "") != uid \
                and uid not in _coworker_ids(row["co-worker"]):
            continue
        found[task_no] = {
            "row_id": int(row["row_id"]),
            "task_no": task_no,
            "subject": str(row["subject"] or ""),
            "status": str(row["status"] or ""),
            "target_sDate": str(row["target_sDate"] or ""),
            "target_eDate": str(row["target_eDate"] or ""),
            "result_sDate": str(row["result_sDate"] or ""),
            "result_eDate": str(row["result_eDate"] or ""),
            "sub_items": subs_by_task.get(task_no, []),
        }

    # 요청 목록 순서를 보존합니다: 찾지 못한/범위 밖의 task_no는 not_found로.
    items = [found[task_no] for task_no in task_nos if task_no in found]
    not_found = [task_no for task_no in task_nos if task_no not in found]
    return {"items": items, "not_found": not_found}


@router.post("/api/{table}/delete")
async def delete_tasks(table: str, request: Request, payload: dict = Body(...)):
    """과제를 여러 건 삭제합니다. 본인 과제 또는 관리자만 삭제할 수 있습니다."""
    user = _current_user(request)
    require_csrf(request)
    tb_name, _ = _resolve_table(table)

    raw_ids = payload.get("row_ids") if isinstance(payload, dict) else None
    if not isinstance(raw_ids, list) or not raw_ids:
        raise HTTPException(status_code=400, detail="삭제할 행이 없습니다.")
    try:
        row_ids = [int(item) for item in raw_ids]
    except (TypeError, ValueError) as error:
        raise HTTPException(
            status_code=400, detail="삭제할 행 번호가 올바르지 않습니다."
        ) from error

    db = request.app.state.db
    # 각 행의 소유권을 먼저 확인합니다. 권한 없는 과제가 하나라도 있으면 거부합니다.
    for row_id in row_ids:
        row = _get_row(db, tb_name, row_id)
        if row is None:
            continue
        if not _can_manage(row, user):
            raise HTTPException(
                status_code=403, detail="삭제할 권한이 없는 과제가 포함되어 있습니다."
            )
    deleted = _delete_rows(db, tb_name, row_ids)
    return {"ok": True, "deleted": deleted}
