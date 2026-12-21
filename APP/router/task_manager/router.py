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
    """관리자이거나 과제 주인이면 수정/삭제할 수 있습니다."""
    return _is_admin(user) or str(row.get("owner", "")) == user["id"]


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


def _ensure_task_no(values: dict[str, str]) -> None:
    """과제 번호(task_no)는 비어 있을 수 없습니다. (UNIQUE 제약)"""
    if not values.get("task_no"):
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


# ---------- 목록 조회 API ----------

@router.get("/api/{table}/list")
async def list_tasks(table: str, request: Request):
    """과제 목록을 반환합니다.

    개인 과제(task_indi)는 일반 사용자가 본인 소유 과제만 보고,
    관리자는 전체를 봅니다. 부서 과제는 로그인 사용자면 전체를 봅니다.
    필터/페이징은 화면(클라이언트)에서 처리하고 전체 행을 내려줍니다.
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table(table)
    db = request.app.state.db

    if tb_name == TB_TASK_INDI and not _is_admin(user):
        conditions: dict[str, Any] = {"owner": user["id"]}
    else:
        conditions = {"all": "all"}

    rows = db.get_row_data(DB_TASK, tb_name, conditions)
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

    협업 개수는 목록 API가 일반 사용자에게 본인 과제만 내려주는 것과
    달리, 전체 과제에서 공동 작업자 필드를 검사해 서버가 셉니다.
    """
    user = _current_user(request)
    db = request.app.state.db
    uid = user["id"]

    # 상태 코드를 썸네일 칸으로 묶습니다. (완료(comp)는 칸이 없어 집계하지 않음)
    STATUS_BUCKETS = {
        "doing": "doing",
        "ready": "ready_notset",
        "notset": "ready_notset",
        "hold": "hold_drop",
        "drop": "hold_drop",
    }

    def empty_group() -> dict[str, int]:
        return {"total": 0, "doing": 0, "ready_notset": 0, "hold_drop": 0}

    rows = db.get_row_data(DB_TASK, TB_TASK_INDI, {"all": "all"})
    summary = {"mine": empty_group(), "collab": empty_group()}
    for record in rows.to_dict(orient="records"):
        status = str(record.get("status", "") or "")
        bucket = STATUS_BUCKETS.get(status, "")
        coworkers = {
            part.strip()
            for part in str(record.get("co-worker", "") or "").split(",")
            if part.strip()
        }
        if str(record.get("owner", "") or "") == uid:
            summary["mine"]["total"] += 1
            if bucket:
                summary["mine"][bucket] += 1
        if uid in coworkers:
            summary["collab"]["total"] += 1
            if bucket:
                summary["collab"][bucket] += 1
    return summary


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

    return {
        "lines": lines,
        "sdwts": sdwts,
        "sdwt_by_line": sdwt_by_line,
        "defaults": {"line": user["line"], "sdwt": user["sdwt"]},
        "coworkers": coworkers,
        "names": names,
        "options": {
            "priority": _option_list(PRIORITY),
            "status": _option_list(STATUS),
            "use_tool": _option_list(USE_TOOL),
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
async def next_task_no(table: str, request: Request, year: str = ""):
    """과제번호를 계획년도+생성일자+과제담당자id+일련번호3자리로 계산합니다.

    같은 접두사(일련번호 제외)의 과제번호가 이미 있으면 가장 큰 일련번호+1을
    사용해 연속된 번호가 되도록 합니다.
    """
    user = _current_user(request)
    tb_name, _ = _resolve_table(table)
    db = request.app.state.db

    today = datetime.now()
    cre_date = today.strftime("%Y%m%d")
    plan_year = year.strip() or str(today.year)
    task_prefix = f"{plan_year}{cre_date}{user['id']}"

    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT task_no FROM "{tb_name}" WHERE task_no LIKE ?',
            (task_prefix + "%",),
        ).fetchall()

    max_serial = 0
    for row in rows:
        tail = str(row[0] or "")[len(task_prefix):]
        if len(tail) == 3 and tail.isdigit():
            max_serial = max(max_serial, int(tail))

    return {
        "prefix": task_prefix,
        "task_no": f"{task_prefix}{max_serial + 1:03d}",
    }


# ---------- 추가 / 수정 / 삭제 API ----------

@router.post("/api/{table}/add")
async def add_task(table: str, request: Request, payload: dict = Body(...)):
    """새 과제를 등록합니다. 과제 번호는 중복될 수 없습니다."""
    user = _current_user(request)
    require_csrf(request)
    tb_name, columns = _resolve_table(table)
    values = _clean_values(payload, columns, user)
    _ensure_task_no(values)

    now = _now()
    values["created_at"] = now
    values["updated_at"] = now
    if not values.get("cre_date"):
        values["cre_date"] = now[:10]
    if not values.get("year"):
        values["year"] = now[:4]

    db = request.app.state.db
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

    existing = _get_row(db, tb_name, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="과제를 찾을 수 없습니다.")
    if not _can_manage(existing, user):
        raise HTTPException(status_code=403, detail="수정할 권한이 없습니다.")

    values = _clean_values(payload, columns, user)
    _ensure_task_no(values)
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
