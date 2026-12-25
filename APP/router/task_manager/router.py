"""과제 관리(TB_TASK_DEPT / TB_TASK_INDI) 화면과 API를 처리합니다.

- 부서 과제(task_dept)와 개인 과제(task_indi) 두 테이블을 표 형식으로 관리합니다.
- 목록 조회는 db_manager를 사용하고, row_id 단위 조회/수정/삭제는
  db_manager가 내부 행 번호(row_id) 조건을 컬럼 목록으로 검사하기 때문에
  라우터에서 안전한 매개변수 SQL로 직접 처리합니다.
"""

import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Request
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
    """최고 관리자 또는 관리자 권한이 있는지 확인합니다."""
    return user["level"] in {"super", "admin"}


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
    구성원별 업무량 패널 제공 여부는 서버가 역할에 따라 결정합니다.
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
    개인 과제 목록 API와 동일한 규칙(관리자=전체, 구성원=담당/협력)을
    화면에서 적용합니다.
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

    개인 과제(task_indi)는 기본으로 일반 사용자가 본인 소유 과제만,
    관리자는 전체를 봅니다. 부서 과제는 로그인 사용자면 전체를 봅니다.

    요약 썸네일 필터용 쿼리 파라미터(개인 과제 전용):
    - scope=mine:   과제주인=나
    - scope=collab: 공동 작업자에 나 포함
    - bucket=doing|ready_notset|hold_drop|comp: 상태 그룹으로 추가 제한
      (bucket은 scope와 함께 쓰이며, scope가 없으면 기본 조회 범위에서 제한)
    - admin_view=1: 관리자 전용. 체크 시 기본 조회 범위를 전체 과제로 broaden.
      기본(체크 해제)/일반 사용자는 과제주인=나 또는 공동 작업자에 나 포함인
      과제만 봅니다. scope 파라미터가 있으면 scope가 우선합니다.
    필터/페이징은 화면(클라이언트)에서 처리하고 조건에 맞는 행을 내려줍니다.
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table(table)
    db = request.app.state.db
    scope = request.query_params.get("scope", "").strip()
    bucket = request.query_params.get("bucket", "").strip()
    admin_view = request.query_params.get("admin_view", "").strip().lower() in {
        "1", "true", "y", "yes",
    }
    bucket_statuses = BUCKET_STATUSES.get(bucket)

    if tb_name == TB_TASK_INDI:
        if scope == "mine":
            rows = db.get_row_data(DB_TASK, tb_name, {"owner": user["id"]})
        elif scope == "collab":
            rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})
            rows = rows[
                rows["co-worker"].map(lambda value: user["id"] in _coworker_ids(value))
            ]
        elif admin_view and _is_admin(user):
            # 관리자 보기 체크: 전체 과제 목록을 조회 대상으로 합니다.
            rows = db.get_row_data(DB_TASK, tb_name, {"all": "all"})
        else:
            # 기본(관리자 보기 체크 해제)/일반 사용자:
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
    return {"items": items, "total": len(items)}


@router.get("/api/task_indi/summary")
async def task_indi_summary(request: Request):
    """개인 과제 관리 제목줄 오른쪽 요약 썸네일 개수를 반환합니다.

    내 업무(mine)/협업(collab) 두 범위를 각각 한 번에 내려줍니다(썸네일
    범위 버튼 클릭 시 재조회 없이 쓰도록). 각 범위 안의 키:
    - total: 그 범위 과제 전체 개수
      (mine=과제주인=나, collab=공동 작업자에 나 포함)
    - doing: 그 범위 중 상태가 진행중(doing)인 개수
    - ready_notset: 시작전(ready)/미설정(notset)인 개수
    - hold_drop: 보류(hold)/취소(drop)인 개수
    - comp: 그 범위 중 상태가 완료(comp)인 개수

    협업 개수는 목록 API가 일반 사용자에게 본인 과제만 내려주는 것과
    달리, 전체 과제에서 공동 작업자 필드를 검사해 서버가 셉니다.
    """
    user = _current_user(request)
    db = request.app.state.db
    uid = user["id"]

    def empty_group() -> dict[str, int]:
        return {"total": 0, "doing": 0, "ready_notset": 0, "hold_drop": 0, "comp": 0}

    rows = db.get_row_data(DB_TASK, TB_TASK_INDI, {"all": "all"})
    summary = {"mine": empty_group(), "collab": empty_group()}
    for record in rows.to_dict(orient="records"):
        status = str(record.get("status", "") or "")
        bucket = STATUS_BUCKETS.get(status, "")
        coworkers = _coworker_ids(record.get("co-worker"))
        if str(record.get("owner", "") or "") == uid:
            summary["mine"]["total"] += 1
            if bucket:
                summary["mine"][bucket] += 1
        if uid in coworkers:
            summary["collab"]["total"] += 1
            if bucket:
                summary["collab"][bucket] += 1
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

    대상 범위: 관리자는 전체 과제, 구성원은 담당자(owner) 또는
    공동작업자(co-worker)로 포함된 과제(개인 과제 화면의 기본 범위와 동일).
    member 파라미터로 특정 구성원(담당 과제만) 범위로 좁힐 수 있으며,
    남의 범위는 관리자만, 본인 범위는 누구나 볼 수 있습니다(구성원 상세 화면용).

    반환 키:
    - today/year/years/role: 기준일, 선택 연도, 선택 가능한 연도, 역할
    - member_id/member_name: member 파라미터로 좁힌 경우 대상 구성원
    - kpis: 상태별 개수, 완료율, 위험 개수, 서브아이템 완료율
    - status_dist/category_dist/monthly_comp: 차트용 집계
    - risks: 위험 신호가 걸린 과제 목록(신호 우선순위 순)
    - members: 관리자 전용 구성원별 업무량(과제 0건 사용자도 포함)
    - upcoming: 오늘 이후 시작하는 과제/서브아이템(가까운 순, 최대 UPCOMING_LIMIT개)
    """
    user = _current_user(request)
    db = request.app.state.db
    uid = user["id"]
    admin = _is_admin(user)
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
async def eff_level_options(request: Request):
    """효과파악 대/중/소분류 후보를 반환해 입력창 자동완성에 사용합니다."""
    _current_user(request)
    db = request.app.state.db
    rows = db.get_row_data(DB_TASK, TB_EFF_LEVEL, {"all": "all"})
    options: list[dict[str, str]] = []
    for record in rows.to_dict(orient="records"):
        # 값의 앞뒤 공백을 제거해 반환합니다: 시드 정의에 공백이 섞인 값이
        # 있어 과제 저장값(서버에서 strip됨)과 정확히 일치하지 않아
        # 수정 모달에서 체크가 보이지 않는 문제를 방지합니다.
        options.append(
            {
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
    """파라미터 값을 저장합니다. 검증 규칙이 등록된 이름은 형식을 확인합니다."""
    _current_user(request)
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
        if not values.get("dept_owner"):
            values["dept_owner"] = user["id"]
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
    return {"ok": True, "row_id": row_id}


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
    조회 범위는 과제 목록 API와 동일한 규칙(관리자=전체, 구성원=담당/협력)을
    따르며, 존재하지 않거나 범위 밖의 task_no는 not_found 목록으로 돌려줍니다.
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

    admin = _is_admin(user)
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
