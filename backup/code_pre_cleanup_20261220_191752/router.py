"""과제 관리(TB_TASK_DEPT / TB_TASK_INDI) 화면과 API를 처리합니다.

- 부서 과제(task_dept)와 개인 과제(task_indi) 두 테이블을 표 형식으로 관리합니다.
- 목록 조회는 db_manager를 사용하고, row_id 단위 조회/수정/삭제는
  db_manager가 내부 행 번호(row_id) 조건을 컬럼 목록으로 검사하기 때문에
  라우터에서 안전한 매개변수 SQL로 직접 처리합니다.
"""

import json
import re
import sqlite3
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
    COL_SUB_TASK,
)
from APP.process.session_manager import require_csrf
from APP.router.task_manager.param import (
    PRIORITY,
    STATUS,
    UNIT,
    USE_TOOL,
    prefix,
)

# 이 파일에 있는 URL은 모두 /task_manager로 시작합니다.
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

    허용되지 않은 키는 무시하고, 값은None이면 빈 문자열로 바꿉니다.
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


@router.get("/api/eff_levels")
async def eff_level_options(request: Request):
    """효과파악 대/중/소분류 후보를 반환해 입력창 자동완성에 사용합니다."""
    _current_user(request)
    db = request.app.state.db
    rows = db.get_row_data(DB_TASK, TB_EFF_LEVEL, {"all": "all"})
    options: list[dict[str, str]] = []
    for record in rows.to_dict(orient="records"):
        options.append(
            {
                "eff_level1": str(record.get("eff_level1", "")),
                "eff_level2": str(record.get("eff_level2", "")),
                "eff_level3": str(record.get("eff_level3", "")),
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
    - options: 우선순위/과제상태/사용도구/단위 코드 옵션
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
            "unit": _option_list(UNIT),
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
            # 저장된 행이 없으면 이번 해로 새 행을 추가합니다.
            connection.execute(
                f'INSERT INTO "{TB_PARAMS}" ("name", "value") VALUES (?, ?)',
                ("target_year", current_year),
            )
        elif not str(row["value"] or "").strip():
            # 행은 있는데 값이 비어 있으면 이번 해로 채웁니다.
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


@router.get("/api/{table}/steps")
async def get_steps(table: str, request: Request, task_no: str = ""):
    """과제번호에 해당하는 단계별 계획(sub_task)을 조회합니다.

    저장 시 컬럼별로 json 문자열 리스트로 직렬화했던 값을 다시
    [{"title","due","complete","goal","actual"}, ...] 행 목록으로 조립합니다.
    저장된 계획이 없으면 빈 steps 목록을 반환합니다.
    """
    _current_user(request)
    _resolve_table(table)
    empty = {"task_no": task_no, "unit": "", "steps": []}
    if not task_no:
        return empty

    db = request.app.state.db
    with closing(db.get_db(DB_TASK)) as connection:
        row = connection.execute(
            f'SELECT * FROM "{TB_TASK_SUB}" WHERE task_no = ?', (task_no,)
        ).fetchone()
    if row is None:
        return empty
    row = dict(row)

    def col(key: str) -> list[str]:
        # 컬럼 하나: json 문자열 리스트를 복원하고, 형식이 다르면 원본 하나 취급
        raw = str(row.get(key, "") or "")
        if not raw:
            return []
        try:
            value = json.loads(raw)
        except json.JSONDecodeError:
            return [raw]
        if isinstance(value, list):
            return [str(item) for item in value]
        return [str(value)]

    titles = col("titles")
    target_dates = col("target_dates")
    result_dates = col("result_dates")
    target_values = col("target_values")
    result_values = col("result_values")
    count = max(
        len(titles), len(target_dates), len(result_dates),
        len(target_values), len(result_values),
    )
    steps = [
        {
            "title": titles[i] if i < len(titles) else "",
            "due": target_dates[i] if i < len(target_dates) else "",
            "complete": result_dates[i] if i < len(result_dates) else "",
            "goal": target_values[i] if i < len(target_values) else "",
            "actual": result_values[i] if i < len(result_values) else "",
        }
        for i in range(count)
    ]
    return {"task_no": task_no, "unit": str(row.get("unit", "")), "steps": steps}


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
    # 생성일자와 계획연도를 비워 두면 오늘 값으로 채웁니다.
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


@router.post("/api/{table}/save_steps")
async def save_steps(table: str, request: Request, payload: dict = Body(...)):
    """단계별 계획 리스트를 sub_task 테이블에 과제번호 단위로 저장합니다.

    - 본문: {"task_no": "...", "unit": "...",
      "steps": [{"title":..., "due":..., "complete":..., "goal":..., "actual":...}, ...]}
    - 컬럼 순서대로 각 단계의 값을 리스트화하여 문자열 컬럼에 저장합니다:
      titles(단계제목) / target_dates(납기) / result_dates(완료일) /
      target_values(목표) / result_values(실적) + task_no, unit.
    - 저장 형식: 리스트 전체를 json 문자열로 직렬화합니다.
      DB 컬럼은 TEXT형이며 json.loads로 복원 가능한 문자열이어야 합니다.
    - 같은 과제번호의 기존 단계 계획은 삭제하고 새 목록으로 교체 저장합니다.
    """
    _current_user(request)
    require_csrf(request)
    _resolve_table(table)
    task_no = str(payload.get("task_no", ""))
    if not task_no:
        raise HTTPException(status_code=400, detail="과제 번호가 없습니다.")
    steps = payload.get("steps", [])
    if not isinstance(steps, list):
        raise HTTPException(
            status_code=400, detail="단계별 계획 목록 형식이 올바르지 않습니다."
        )

    def col(key: str) -> str:
        # 컬럼 하나: 각 단계의 key 값을 순서대로 모은 뒤 json 문자열로 직렬화
        return json.dumps(
            [str(step.get(key, "")) for step in steps if isinstance(step, dict)],
            ensure_ascii=False,
        )

    row = {
        "task_no": task_no,
        "unit": str(payload.get("unit", "")),
        "titles": col("title"),
        "target_dates": col("due"),
        "result_dates": col("complete"),
        "target_values": col("goal"),
        "result_values": col("actual"),
    }
    db = request.app.state.db
    with closing(db.get_db(DB_TASK)) as connection:
        # 교체 저장: 같은 과제번호의 기존 단계 계획을 지우고 새 목록 저장
        connection.execute(
            f'DELETE FROM "{TB_TASK_SUB}" WHERE task_no = ?', (task_no,)
        )
        connection.execute(
            f'INSERT INTO "{TB_TASK_SUB}" '
            f'({", ".join(COL_SUB_TASK)}) '
            f'VALUES ({", ".join("?" for _ in COL_SUB_TASK)})',
            tuple(row[name] for name in COL_SUB_TASK),
        )
        connection.commit()
    return {"ok": True, "task_no": task_no, "count": len(steps)}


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
