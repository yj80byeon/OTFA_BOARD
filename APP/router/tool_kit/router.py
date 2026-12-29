"""기준정보 관리(Tool Kit) 화면과 API를 처리합니다.

- dept.db의 dept_list 테이블(부서/라인/분임조)을 조회/추가/수정/삭제합니다.
- task_manage.db의 eff_level 테이블(효과파악 분류)을 조회/추가/수정/삭제합니다.
- 목록 조회와 추가는 db_manager를 사용하고, row_id 단위 수정/삭제는
  db_manager가 내부 행 번호(row_id) 조건을 컬럼 목록으로 검사하기 때문에
  라우터에서 안전한 매개변수 SQL로 직접 처리합니다.
"""

import sqlite3
from contextlib import closing
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import RedirectResponse

from APP.process.db_config import (
    COL_DEPT_LIST,
    COL_EFF_LEVEL,
    DB_DEPT,
    DB_TASK,
    TB_DEPT_LIST,
    TB_EFF_LEVEL,
)
from APP.process.session_manager import require_csrf
from APP.router.tool_kit.param import DeptInput, EffLevelInput, prefix

router = APIRouter(prefix=prefix, tags=["tool-kit"])


def _admin_user(request: Request) -> dict[str, str]:
    """로그인과 관리자 권한이 모두 있는지 확인합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return user


def _get_row(
    db: Any, db_name: str, tb_name: str, row_id: int
) -> dict[str, Any] | None:
    """row_id로 한 행을 조회합니다. 없으면 None을 반환합니다."""
    with closing(db.get_db(db_name)) as connection:
        row = connection.execute(
            f'SELECT * FROM "{tb_name}" WHERE row_id = ?', (row_id,)
        ).fetchone()
    return dict(row) if row is not None else None


def _update_row(
    db: Any, db_name: str, tb_name: str, row_id: int, values: dict[str, Any]
) -> None:
    """row_id에 해당하는 행의 컬럼 값을 갱신합니다."""
    if not values:
        return
    assignments = ", ".join(f'"{column}" = ?' for column in values)
    with closing(db.get_db(db_name)) as connection:
        connection.execute(
            f'UPDATE "{tb_name}" SET {assignments} WHERE row_id = ?',
            (*values.values(), row_id),
        )
        connection.commit()


def _delete_row(db: Any, db_name: str, tb_name: str, row_id: int) -> int:
    """row_id에 해당하는 행을 삭제하고 삭제된 행 수를 반환합니다."""
    with closing(db.get_db(db_name)) as connection:
        cursor = connection.execute(
            f'DELETE FROM "{tb_name}" WHERE row_id = ?', (row_id,)
        )
        connection.commit()
        return cursor.rowcount


def _list_records(
    db: Any, db_name: str, tb_name: str, columns: list[str], sort_keys: list[str]
) -> list[dict[str, Any]]:
    """테이블 전체 행을 읽어 row_id와 값을 정리하고 정렬해 반환합니다."""
    rows = db.get_row_data(db_name, tb_name, {"all": "all"})
    records: list[dict[str, Any]] = []
    if not rows.empty:
        for record in rows.to_dict(orient="records"):
            record["row_id"] = int(record["row_id"])
            for column in columns:
                record[column] = str(record.get(column, "") or "").strip()
            records.append(record)
    records.sort(key=lambda row: tuple(row.get(key, "") for key in sort_keys))
    return records


# ---------- 화면 ----------


@router.get("/tool_kit")
async def tool_kit_page(request: Request):
    """기준정보 관리 화면을 관리자에게 보여줍니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    request.app.state.logger.session_msg(user["id"], "접속", "tool_kit.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="tool_kit/tool_kit.html",
        context={"request": request, "user": user},
    )


# ---------- 부서/라인/분임조 (dept.db / dept_list) ----------


@router.get("/api/dept_list")
async def list_dept_rows(request: Request):
    """dept_list 전체 행을 라인/분임조 순으로 반환합니다."""
    _admin_user(request)
    db = request.app.state.db
    records = _list_records(db, DB_DEPT, TB_DEPT_LIST, COL_DEPT_LIST, ["line", "sdwt"])
    return {"rows": records}


@router.post("/api/dept_list")
async def add_dept_row(payload: DeptInput, request: Request):
    """새 부서/라인/분임조 행을 추가합니다. 분임조 이름은 중복될 수 없습니다."""
    _admin_user(request)
    require_csrf(request)
    values = {column: getattr(payload, column).strip() for column in COL_DEPT_LIST}
    if not all(values.values()):
        raise HTTPException(
            status_code=400, detail="부서, 라인, 분임조를 모두 입력해 주세요."
        )
    db = request.app.state.db
    try:
        row_id = db.insert_row_data(DB_DEPT, TB_DEPT_LIST, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(
            status_code=409, detail="이미 존재하는 분임조 이름입니다."
        ) from error
    return {"ok": True, "row_id": row_id}


@router.put("/api/dept_list/{row_id}")
async def update_dept_row(row_id: int, payload: DeptInput, request: Request):
    """기존 부서/라인/분임조 행을 수정합니다."""
    _admin_user(request)
    require_csrf(request)
    db = request.app.state.db
    if _get_row(db, DB_DEPT, TB_DEPT_LIST, row_id) is None:
        raise HTTPException(status_code=404, detail="행 찾을 수 없습니다.")
    values = {column: getattr(payload, column).strip() for column in COL_DEPT_LIST}
    if not all(values.values()):
        raise HTTPException(
            status_code=400, detail="부서, 라인, 분임조를 모두 입력해 주세요."
        )
    try:
        _update_row(db, DB_DEPT, TB_DEPT_LIST, row_id, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(
            status_code=409, detail="이미 존재하는 분임조 이름입니다."
        ) from error
    return {"ok": True, "row_id": row_id}


@router.delete("/api/dept_list/{row_id}")
async def delete_dept_row(row_id: int, request: Request):
    """부서/라인/분임조 행을 삭제합니다."""
    _admin_user(request)
    require_csrf(request)
    db = request.app.state.db
    if _get_row(db, DB_DEPT, TB_DEPT_LIST, row_id) is None:
        raise HTTPException(status_code=404, detail="행 찾을 수 없습니다.")
    _delete_row(db, DB_DEPT, TB_DEPT_LIST, row_id)
    return {"ok": True}


# ---------- 효과파악 분류 (task_manage.db / eff_level) ----------


@router.get("/api/eff_level")
async def list_eff_level_rows(
    request: Request,
    line: str = Query("", description="설정 라인 필터(비면 전체)"),
    sdwt: str = Query("", description="설정 분임조 필터(비면 전체)"),
):
    """eff_level 전체 행을 라인/분임조 > 대/중/소분류 순으로 반환합니다.

    line/sdwt 쿼리 파라미터를 주면 해당 라인/분임조의 행만 반환합니다.
    (효과파악 분류는 라인/분임조별로 따로 설정되므로, 조회하는 쪽에서
    소속 라인/분임조 값으로 좁혀 쓸 수 있습니다.)
    """
    _admin_user(request)
    db = request.app.state.db
    records = _list_records(
        db, DB_TASK, TB_EFF_LEVEL, COL_EFF_LEVEL,
        ["line", "sdwt", "eff_level1", "eff_level2", "eff_level3"],
    )
    line = line.strip()
    sdwt = sdwt.strip()
    if line:
        records = [row for row in records if row.get("line") == line]
    if sdwt:
        records = [row for row in records if row.get("sdwt") == sdwt]
    return {"rows": records}


@router.post("/api/eff_level")
async def add_eff_level_row(payload: EffLevelInput, request: Request):
    """새 효과파악 분류 행을 추가합니다."""
    _admin_user(request)
    require_csrf(request)
    values = {column: getattr(payload, column).strip() for column in COL_EFF_LEVEL}
    if not all(values.values()):
        raise HTTPException(
            status_code=400,
            detail="라인, 분임조, 대/중/소분류를 모두 입력해 주세요.",
        )
    db = request.app.state.db
    try:
        row_id = db.insert_row_data(DB_TASK, TB_EFF_LEVEL, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(status_code=409, detail="행 저장에 실패했습니다.") from error
    return {"ok": True, "row_id": row_id}


@router.put("/api/eff_level/{row_id}")
async def update_eff_level_row(row_id: int, payload: EffLevelInput, request: Request):
    """기존 효과파악 분류 행을 수정합니다."""
    _admin_user(request)
    require_csrf(request)
    db = request.app.state.db
    if _get_row(db, DB_TASK, TB_EFF_LEVEL, row_id) is None:
        raise HTTPException(status_code=404, detail="행 찾을 수 없습니다.")
    values = {column: getattr(payload, column).strip() for column in COL_EFF_LEVEL}
    if not all(values.values()):
        raise HTTPException(
            status_code=400,
            detail="라인, 분임조, 대/중/소분류를 모두 입력해 주세요.",
        )
    try:
        _update_row(db, DB_TASK, TB_EFF_LEVEL, row_id, values)
    except sqlite3.IntegrityError as error:
        raise HTTPException(status_code=409, detail="행 저장에 실패했습니다.") from error
    return {"ok": True, "row_id": row_id}


@router.delete("/api/eff_level/{row_id}")
async def delete_eff_level_row(row_id: int, request: Request):
    """효과파악 분류 행을 삭제합니다."""
    _admin_user(request)
    require_csrf(request)
    db = request.app.state.db
    if _get_row(db, DB_TASK, TB_EFF_LEVEL, row_id) is None:
        raise HTTPException(status_code=404, detail="행 찾을 수 없습니다.")
    _delete_row(db, DB_TASK, TB_EFF_LEVEL, row_id)
    return {"ok": True}