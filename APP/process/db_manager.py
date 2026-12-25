"""SQLite 파일에 데이터를 저장하고 읽는 기능을 모아 둡니다."""

import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any

import pandas as pd

from config import Config
from APP.process.db_config import DATABASES, DB_SCH


class DBM:
    """DBM = Database Manager, 즉 데이터베이스 관리자입니다."""

    def __init__(self, logger: Any):
        self.log = logger
        self.name = "DBM"

    def _database_path(self, db_name: str) -> Path:
        # 설정에 등록되지 않은 DB 이름은 사용하지 못하게 막습니다.
        if db_name not in DATABASES:
            raise ValueError(f"Unknown database: {db_name}")
        return Config.DIR_DB / f"{db_name}.db"

    def _table_columns(self, db_name: str, tb_name: str) -> list[str]:
        # DB와 테이블 이름은 db_config.py에 등록된 것만 허용합니다.
        database = DATABASES.get(db_name)
        if database is None or tb_name not in database["TB_NAME"]:
            raise ValueError(f"Unknown table: {db_name}.{tb_name}")
        return database["COLS"][tb_name]

    def _validate_columns(
        self, db_name: str, tb_name: str, columns: dict[str, Any]
    ) -> None:
        # SQL에 들어갈 컬럼 이름도 미리 확인합니다.
        allowed = set(self._table_columns(db_name, tb_name))
        invalid = []
        for column_name in columns:
            if column_name not in allowed:
                invalid.append(column_name)
        if invalid:
            raise ValueError(f"Unknown column(s) for {tb_name}: {', '.join(sorted(invalid))}")

    def get_db(self, db_name: str = DB_SCH) -> sqlite3.Connection:
        """SQLite 연결을 열어 돌려줍니다. 사용한 뒤에는 반드시 닫아야 합니다."""
        path = self._database_path(db_name)
        # DB 폴더가 아직 없으면 먼저 만듭니다.
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path, timeout=30)
        connection.row_factory = sqlite3.Row
        # 테이블 사이의 외래 키 규칙을 SQLite에서 검사하도록 설정합니다.
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def close_db(self, connection: sqlite3.Connection) -> None:
        """열어 둔 SQLite 연결을 닫습니다."""
        connection.close()

    def initial_DBS(self) -> None:
        """설정 파일에 적힌 DB와 테이블을 앱 시작 시 준비합니다."""
        Config.DIR_DB.mkdir(parents=True, exist_ok=True)
        for database in DATABASES.values():
            # closing을 사용하면 중간에 오류가 나도 연결을 닫습니다.
            with closing(self.get_db(database["DB_NAME"])) as connection:
                for table in database["TB_NAME"]:
                    columns = database["COLS"][table]
                    # 각 컬럼은 문자열(TEXT)로 저장하고, 값이 없으면 빈 문자열을 씁니다.
                    column_definitions = []
                    for column in columns:
                        definition = f'"{column}" TEXT NOT NULL DEFAULT \'\''
                        column_definitions.append(definition)
                    column_sql = ",\n".join(column_definitions)

                    # CREATE TABLE IF NOT EXISTS는 테이블이 없을 때만 새로 만듭니다.
                    connection.execute(
                        f'CREATE TABLE IF NOT EXISTS "{table}" '
                        f"(row_id INTEGER PRIMARY KEY AUTOINCREMENT, {column_sql})"
                    )

                    # 이미 있던 테이블에 새 컬럼이 추가된 경우 누락된 컬럼만 보충합니다.
                    existing = set()
                    table_info = connection.execute(
                        f'PRAGMA table_info("{table}")'
                    ).fetchall()
                    for row in table_info:
                        existing.add(row["name"])
                    for column in columns:
                        if column not in existing:
                        # DEFAULT '' 덕분에 기존 행도 빈 값으로 채워집니다.
                            connection.execute(
                                f'ALTER TABLE "{table}" ADD COLUMN "{column}" '
                                "TEXT NOT NULL DEFAULT ''"
                            )

                    # 스키마 변경으로 컬럼 목록에서 빠진 컬럼을 참조하는 오래된
                    # 고유 인덱스를 정리합니다. (이 관리자가 만드는 인덱스는
                    # uq_{테이블}_{컬럼} 이름 규칙을 따르므로 이름으로 판별합니다.)
                    for index_row in connection.execute(
                        "SELECT name FROM sqlite_master "
                        "WHERE type = 'index' AND tbl_name = ?",
                        (table,),
                    ).fetchall():
                        index_name = str(index_row["name"])
                        index_prefix = f"uq_{table}_"
                        if not index_name.startswith(index_prefix):
                            continue
                        indexed_column = index_name[len(index_prefix):]
                        if indexed_column not in columns:
                            connection.execute(
                                f'DROP INDEX IF EXISTS "{index_name}"'
                            )

                    # 중복되면 안 되는 값에는 SQLite 고유 인덱스를 만듭니다.
                    for unique_column in database["UNIQUE"][table]:
                        connection.execute(
                            f'CREATE UNIQUE INDEX IF NOT EXISTS '
                            f'"uq_{table}_{unique_column}" ON "{table}" '
                            f'("{unique_column}")'
                        )
                connection.commit()

    @staticmethod
    def _where_clause(
        conditions: dict[str, Any] | None,
    ) -> tuple[str, tuple[Any, ...]]:
        """조건 사전을 SQL WHERE 문장과 값 목록으로 바꿉니다."""
        if not conditions or conditions == {"all": "all"}:
            # 조건이 없으면 모든 행을 조회하는 것으로 취급합니다.
            return "", ()
        if "all" in conditions:
            raise ValueError("'all' must be the only condition")

        # 예: {"owner": "alice", "inUse": "Y"} -> "owner" = ? AND "inUse" = ?
        condition_parts = []
        for column_name in conditions:
            condition_parts.append(f'"{column_name}" = ?')
        where = " AND ".join(condition_parts)

        # SQL 값은 문자열에 직접 붙이지 않고 별도 매개변수로 전달합니다.
        values = tuple(conditions.values())
        return f" WHERE {where}", values

    def get_all_count(self, db_name: str, tb_name: str) -> int:
        """테이블에 저장된 전체 행 개수를 반환합니다."""
        self._table_columns(db_name, tb_name)
        with closing(self.get_db(db_name)) as connection:
            row = connection.execute(f'SELECT COUNT(*) FROM "{tb_name}"').fetchone()
            return int(row[0])

    def get_row_count(
        self, db_name: str, tb_name: str, conditions: dict[str, Any] | None = None
    ) -> int:
        """조건에 맞는 행의 개수를 반환합니다."""
        self._table_columns(db_name, tb_name)
        if conditions and conditions != {"all": "all"}:
            self._validate_columns(db_name, tb_name, conditions)
        where, params = self._where_clause(conditions)
        with closing(self.get_db(db_name)) as connection:
            row = connection.execute(
                f'SELECT COUNT(*) FROM "{tb_name}"{where}', params
            ).fetchone()
            return int(row[0])

    def get_row_data(
        self, db_name: str, tb_name: str, conditions: dict[str, Any] | None = None
    ) -> pd.DataFrame:
        """조건에 맞는 행을 pandas DataFrame으로 반환합니다."""
        self._table_columns(db_name, tb_name)
        if conditions and conditions != {"all": "all"}:
            self._validate_columns(db_name, tb_name, conditions)
        where, params = self._where_clause(conditions)
        with closing(self.get_db(db_name)) as connection:
            rows = connection.execute(
                f'SELECT * FROM "{tb_name}"{where}', params
            ).fetchall()

        # sqlite3.Row는 사전처럼 읽을 수 있으므로 일반 사전으로 변환합니다.
        row_data = []
        for row in rows:
            row_data.append(dict(row))
        return pd.DataFrame(row_data)

    def insert_row_data(
        self, db_name: str, tb_name: str, values: dict[str, Any]
    ) -> int:
        """새 행을 저장하고 SQLite가 만든 내부 행 번호를 반환합니다."""
        if not values:
            raise ValueError("At least one value is required")
        self._validate_columns(db_name, tb_name, values)
        columns = list(values)
        placeholders = []
        column_names = []
        for column in columns:
            placeholders.append("?")
            column_names.append(f'"{column}"')
        placeholder_sql = ", ".join(placeholders)
        column_sql = ", ".join(column_names)
        with closing(self.get_db(db_name)) as connection:
            values_to_insert = []
            for column in columns:
                values_to_insert.append(values[column])
            cursor = connection.execute(
                f'INSERT INTO "{tb_name}" ({column_sql}) VALUES ({placeholder_sql})',
                tuple(values_to_insert),
            )
            connection.commit()
            return int(cursor.lastrowid)

    def update_row_data(
        self,
        db_name: str,
        tb_name: str,
        conditions: dict[str, Any],
        values: dict[str, Any],
    ) -> int:
        """조건에 맞는 행의 값을 바꾸고 바뀐 행의 수를 반환합니다."""
        if not conditions or conditions == {"all": "all"}:
            raise ValueError("Update requires a specific condition")
        if not values:
            raise ValueError("At least one value is required")
        self._validate_columns(db_name, tb_name, conditions)
        self._validate_columns(db_name, tb_name, values)
        assignment_parts = []
        for column in values:
            assignment_parts.append(f'"{column}" = ?')
        assignments = ", ".join(assignment_parts)
        where, condition_params = self._where_clause(conditions)
        values_to_update = []
        for value in values.values():
            values_to_update.append(value)
        query_params = tuple(values_to_update) + condition_params

        with closing(self.get_db(db_name)) as connection:
            cursor = connection.execute(
                f'UPDATE "{tb_name}" SET {assignments}{where}',
                query_params,
            )
            connection.commit()
            return cursor.rowcount

    def delete_row_data(
        self, db_name: str, tb_name: str, conditions: dict[str, Any]
    ) -> int:
        """조건에 맞는 행을 삭제하고 삭제된 행의 수를 반환합니다."""
        if not conditions or conditions == {"all": "all"}:
            raise ValueError("Delete requires a specific condition")
        self._validate_columns(db_name, tb_name, conditions)
        where, params = self._where_clause(conditions)
        with closing(self.get_db(db_name)) as connection:
            cursor = connection.execute(f'DELETE FROM "{tb_name}"{where}', params)
            connection.commit()
            return cursor.rowcount
