"""초기화된 DB에 db_config에 정의된 기본(시드) 데이터를 채웁니다.

앱 시작 시 initial_DBS() 직후에 호출합니다. 이미 있는 데이터는 보존하고,
시드 항목 중 없는 행만 추가하는 멱등(idempotent) 방식으로 동작합니다.
"""

from contextlib import closing

from APP.process.db_config import (
    DB_DEPT,
    DB_TASK,
    TB_DEPT_LIST,
    TB_EFF_LEVEL,
    TB_PARAMS,
    A_DEPT,
    A_LINE,
    A_SDWT,
    A_LEVEL1,
    A_LEVEL2,
    A_LEVEL3,
    A_PARAMS,
)


def seed_default_data(db) -> None:
    """부서 목록(dept_list), 효과파악 분류(eff_level), 파라미터(parameters)
    기본 데이터를 채웁니다."""
    _clean_eff_level_whitespace(db)
    _seed_dept_list(db)
    _seed_eff_level(db)
    _seed_params(db)


def _clean_eff_level_whitespace(db) -> None:
    """효과파악 분류값의 앞뒤 공백을 정리합니다.

    과거 시드 정의(A_LEVEL3)에 공백이 섞인 값(" 업무자동", "개조개선 ",
    "WF-LOSS ")이 있어 그대로 저장되었고, 과제 저장값(서버에서 strip됨)과
    공백 차이로 선택이 불일치했습니다(수정 모달에서 체크가 보이지 않음).
    기존 행의 값을 모두 strip하고, strip 때문에 새로 중복된 행은 제거합니다.
    (멱등: 공백이 없으면 아무것도 하지 않습니다)
    """
    with closing(db.get_db(DB_TASK)) as connection:
        rows = connection.execute(
            f'SELECT "row_id", "eff_level1", "eff_level2", "eff_level3" '
            f'FROM "{TB_EFF_LEVEL}"'
        ).fetchall()
        seen: set[tuple[str, str, str]] = set()
        for row in rows:
            cleaned = tuple(
                str(row[column] or "").strip()
                for column in ("eff_level1", "eff_level2", "eff_level3")
            )
            if cleaned in seen:
                # strip 후 중복된 행: 제거합니다.
                connection.execute(
                    f'DELETE FROM "{TB_EFF_LEVEL}" WHERE "row_id" = ?',
                    (row["row_id"],),
                )
                continue
            seen.add(cleaned)
            if cleaned != (
                str(row["eff_level1"] or ""),
                str(row["eff_level2"] or ""),
                str(row["eff_level3"] or ""),
            ):
                connection.execute(
                    f'UPDATE "{TB_EFF_LEVEL}" '
                    'SET "eff_level1" = ?, "eff_level2" = ?, "eff_level3" = ? '
                    'WHERE "row_id" = ?',
                    (*cleaned, row["row_id"]),
                )
        connection.commit()


def _seed_dept_list(db) -> None:
    # A_DEPT/A_LINE/A_SDWT 조합 중 sdwt가 없는 조합만 추가합니다.
    with closing(db.get_db(DB_DEPT)) as connection:
        existing = {
            str(row[0])
            for row in connection.execute(
                f'SELECT "sdwt" FROM "{TB_DEPT_LIST}"'
            ).fetchall()
        }
        for dept, line, sdwt in zip(A_DEPT, A_LINE, A_SDWT):
            if sdwt in existing:
                continue
            connection.execute(
                f'INSERT INTO "{TB_DEPT_LIST}" ("dept", "line", "sdwt") '
                "VALUES (?, ?, ?)",
                (dept, line, sdwt),
            )
        connection.commit()


def _seed_eff_level(db) -> None:
    # A_LEVEL1/2/3 조합 중 같은 대/중/소분류가 없는 조합만 추가합니다.
    with closing(db.get_db(DB_TASK)) as connection:
        existing = {
            (str(row[0]), str(row[1]), str(row[2]))
            for row in connection.execute(
                f'SELECT "eff_level1", "eff_level2", "eff_level3" '
                f'FROM "{TB_EFF_LEVEL}"'
            ).fetchall()
        }
        for level1, level2, level3 in zip(A_LEVEL1, A_LEVEL2, A_LEVEL3):
            if (level1, level2, level3) in existing:
                continue
            connection.execute(
                f'INSERT INTO "{TB_EFF_LEVEL}" '
                '("eff_level1", "eff_level2", "eff_level3") '
                "VALUES (?, ?, ?)",
                (level1, level2, level3),
            )
        connection.commit()


def _seed_params(db) -> None:
    # A_PARAMS에 정의된 파라미터 중 parameters 테이블에 없는 이름만 추가합니다.
    # (이름이 이미 있으면 사용자가 저장한 값을 보존합니다 — 멱등)
    with closing(db.get_db(DB_TASK)) as connection:
        existing = {
            str(row[0])
            for row in connection.execute(
                f'SELECT "name" FROM "{TB_PARAMS}"'
            ).fetchall()
        }
        for param in A_PARAMS:
            name = str(param.get("name", ""))
            if not name or name in existing:
                continue
            connection.execute(
                f'INSERT INTO "{TB_PARAMS}" ("name", "value") '
                "VALUES (?, ?)",
                (name, str(param.get("value", ""))),
            )
        connection.commit()