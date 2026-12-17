"""대시보드에 필요한 사용자, 페이지, 작업 실행 통계를 계산합니다."""

from datetime import date, datetime, timedelta
from typing import Any

from config import Config
from APP.process.db_config import (
    DB_SCH,
    DB_USER,
    TB_JOB_HISTORY,
    TB_USER_LIST,
)
from APP.process.db_manager import DBM


class DashboardManager:
    """로그 파일과 DB를 읽어 화면에서 쓰기 쉬운 통계 사전을 만듭니다."""

    SESSION_ACTIONS = {
        "login",
        "logout",
        "로그인",
        "로그아웃",
        "접속",
        "access",
    }

    def __init__(self, db: DBM):
        self.db = db

    @staticmethod
    def _selected_date(date_text: str | None) -> date:
        """날짜 입력을 확인합니다. 미래 날짜나 잘못된 형식은 허용하지 않습니다."""
        if not date_text:
            return date.today()

        try:
            selected = date.fromisoformat(date_text)
        except ValueError as error:
            raise ValueError("날짜는 YYYY-MM-DD 형식으로 입력해 주세요.") from error

        if selected.isoformat() != date_text:
            raise ValueError("날짜는 YYYY-MM-DD 형식으로 입력해 주세요.")
        if selected > date.today():
            raise ValueError("미래 날짜의 통계는 조회할 수 없습니다.")
        return selected

    @staticmethod
    def _parse_session_line(line: str) -> dict[str, Any] | None:
        """한 줄의 세션 로그를 시간, 사용자, 동작, 페이지로 나눕니다."""
        parts = []
        for part in line.split("|"):
            parts.append(part.strip())

        # 정상적인 로그는 시간 | 사용자 | 동작 | 페이지 형태입니다.
        if len(parts) < 4:
            return None

        try:
            event_time = datetime.fromisoformat(parts[0])
        except ValueError:
            # 제목 행이나 손상된 로그 행은 통계에 포함하지 않습니다.
            return None

        user_id = parts[1]
        if not user_id or user_id.upper() in {"USER_ID", "APP_ID"}:
            return None

        third_value = parts[2]
        fourth_value = parts[3]

        # 예전 로그는 페이지와 동작의 순서가 반대였으므로 둘 다 처리합니다.
        if third_value.lower() in DashboardManager.SESSION_ACTIONS:
            action = third_value
            page = fourth_value
        elif fourth_value.lower() in DashboardManager.SESSION_ACTIONS:
            action = fourth_value
            page = third_value
        else:
            action = third_value
            page = fourth_value

        event = {
            "time": event_time,
            "user_id": user_id,
            "action": action,
            "page": page,
        }
        return event

    def _read_session_events(
        self, first_day: date, last_day: date
    ) -> list[dict[str, Any]]:
        """지정한 날짜 범위의 세션 로그 파일을 읽어 이벤트 목록을 만듭니다."""
        events = []
        log_directory = Config.DIR_LOG_SES
        current_day = first_day

        while current_day <= last_day:
            filename = current_day.strftime(Config.NAME_FORMAT) + ".txt"
            log_path = log_directory / filename

            if log_path.exists():
                file_text = log_path.read_text(encoding="utf-8", errors="replace")
                lines = file_text.splitlines()

                for line in lines:
                    event = self._parse_session_line(line)
                    if event is not None:
                        events.append(event)

            current_day += timedelta(days=1)

        return events

    def _daily_access_stats(
        self, events: list[dict[str, Any]], first_day: date, last_day: date
    ) -> list[dict[str, Any]]:
        """하루마다 접속한 고유 사용자 수와 기록된 활동 수를 계산합니다."""
        unique_users_by_day = {}
        activity_count_by_day = {}
        current_day = first_day

        # 기록이 하나도 없는 날짜도 그래프에 0으로 표시되도록 미리 채웁니다.
        while current_day <= last_day:
            day_key = current_day.isoformat()
            unique_users_by_day[day_key] = set()
            activity_count_by_day[day_key] = 0
            current_day += timedelta(days=1)

        for event in events:
            event_day = event["time"].date()
            day_key = event_day.isoformat()
            if day_key not in unique_users_by_day:
                continue

            if event["action"].lower() in self.SESSION_ACTIONS or event["page"]:
                unique_users_by_day[day_key].add(event["user_id"])
                activity_count_by_day[day_key] += 1

        daily_rows = []
        current_day = first_day
        while current_day <= last_day:
            day_key = current_day.isoformat()
            row = {
                "date": day_key,
                "unique_users": len(unique_users_by_day[day_key]),
                "activities": activity_count_by_day[day_key],
            }
            daily_rows.append(row)
            current_day += timedelta(days=1)

        return daily_rows

    @staticmethod
    def _daily_page_access_stats(
        events: list[dict[str, Any]], first_day: date, last_day: date
    ) -> list[dict[str, Any]]:
        """기간 내 날짜와 페이지별 고유 사용자 수 및 방문 횟수를 계산합니다."""
        page_users_by_day: dict[str, dict[str, set[str]]] = {}
        page_visits_by_day: dict[str, dict[str, int]] = {}
        page_names: set[str] = set()

        for event in events:
            event_day = event["time"].date()
            if event_day < first_day or event_day > last_day:
                continue

            page_name = event["page"]
            if not page_name:
                continue

            day_key = event_day.isoformat()
            page_names.add(page_name)
            page_users_by_day.setdefault(day_key, {}).setdefault(
                page_name, set()
            ).add(event["user_id"])
            day_visits = page_visits_by_day.setdefault(day_key, {})
            day_visits[page_name] = day_visits.get(page_name, 0) + 1

        ordered_page_names = sorted(page_names)
        daily_rows = []
        current_day = first_day
        while current_day <= last_day:
            day_key = current_day.isoformat()
            day_users = page_users_by_day.get(day_key, {})
            day_visits = page_visits_by_day.get(day_key, {})
            daily_rows.append(
                {
                    "date": day_key,
                    "pages": [
                        {
                            "page": page_name,
                            "unique_users": len(day_users.get(page_name, set())),
                            "visits": day_visits.get(page_name, 0),
                        }
                        for page_name in ordered_page_names
                    ],
                }
            )
            current_day += timedelta(days=1)

        return daily_rows

    @staticmethod
    def _page_access_stats(
        events: list[dict[str, Any]], selected_day: date
    ) -> list[dict[str, Any]]:
        """선택한 날짜에 페이지별로 방문한 사용자 수와 방문 횟수를 셉니다."""
        daily_row = DashboardManager._daily_page_access_stats(
            events, selected_day, selected_day
        )[0]
        page_rows = daily_row["pages"]
        page_rows.sort(
            key=lambda row: (row["unique_users"], row["visits"], row["page"]),
            reverse=True,
        )
        return page_rows

    def _user_distribution(self) -> dict[str, Any]:
        """현재 등록된 계정을 부서와 권한별로 나눠 셉니다."""
        user_rows = self.db.get_row_data(
            DB_USER, TB_USER_LIST, {"all": "all"}
        ).to_dict(orient="records")

        department_counts = {}
        level_counts = {
            "super": 0,
            "admin": 0,
            "general": 0,
            "other": 0,
        }

        for user in user_rows:
            department = str(user.get("dept", "") or "").strip()
            if not department:
                department = "(미지정)"

            if department not in department_counts:
                department_counts[department] = 0
            department_counts[department] += 1

            level = str(user.get("level", "") or "")
            if level not in level_counts:
                level = "other"
            level_counts[level] += 1

        department_rows = []
        for department, user_count in department_counts.items():
            department_rows.append(
                {"department": department, "users": user_count}
            )
        department_rows.sort(
            key=lambda row: (-row["users"], row["department"])
        )

        level_labels = {
            "super": "최고 관리자",
            "admin": "관리자",
            "general": "일반 사용자",
            "other": "기타",
        }
        level_rows = []
        for level_name, user_count in level_counts.items():
            level_rows.append(
                {
                    "level": level_name,
                    "label": level_labels[level_name],
                    "users": user_count,
                }
            )

        return {
            "total_users": len(user_rows),
            "departments": department_rows,
            "levels": level_rows,
        }

    def _hourly_job_stats(
        self, first_day: date, selected_day: date
    ) -> tuple[list[dict[str, int]], list[dict[str, Any]], list[dict[str, Any]]]:
        """기간별 날짜·시간 통계와 기준 날짜의 작업별 실행 횟수를 계산합니다."""
        history_rows = self.db.get_row_data(
            DB_SCH, TB_JOB_HISTORY, {"all": "all"}
        ).to_dict(orient="records")
        user_rows = self.db.get_row_data(
            DB_USER, TB_USER_LIST, {"all": "all"}
        ).to_dict(orient="records")
        user_names = {
            str(user.get("id", "") or ""): str(user.get("name", "") or "").strip()
            for user in user_rows
        }

        counts_by_date = {}
        current_day = first_day
        while current_day <= selected_day:
            counts_by_date[current_day] = [0] * 24
            current_day += timedelta(days=1)
        job_counts = {}
        for history in history_rows:
            try:
                start_time = datetime.fromisoformat(str(history["started_at"]))
            except (KeyError, ValueError):
                # 이전 데이터나 형식이 맞지 않는 데이터는 건너뜁니다.
                continue

            run_day = start_time.date()
            if run_day not in counts_by_date:
                continue

            counts_by_date[run_day][start_time.hour] += 1
            if run_day != selected_day:
                continue

            title = str(history.get("title", "") or "이름 없는 작업")
            owner_id = str(history.get("owner", "") or "")
            owner_name = user_names.get(owner_id, "") or owner_id
            job_key = (title, owner_id)

            if job_key not in job_counts:
                job_counts[job_key] = {
                    "owner": owner_name,
                    "runs": 0,
                    "successes": 0,
                    "failures": 0,
                }

            job_counts[job_key]["runs"] += 1
            if history.get("status") == "success":
                job_counts[job_key]["successes"] += 1
            else:
                job_counts[job_key]["failures"] += 1

        hourly_rows = []
        for hour in range(24):
            hourly_rows.append(
                {"hour": hour, "runs": counts_by_date[selected_day][hour]}
            )

        heatmap_rows = [
            {"date": day.isoformat(), "hours": counts_by_date[day]}
            for day in counts_by_date
        ]
        job_rows = []
        for (title, owner_id), counts in job_counts.items():
            row = {"title": title, "owner": counts["owner"]}
            row.update(counts)
            job_rows.append(row)
        job_rows.sort(
            key=lambda row: (-row["runs"], row["title"], row["owner"])
        )

        return hourly_rows, job_rows, heatmap_rows

    def get_summary(
        self, date_text: str | None = None, days: int = 7
    ) -> dict[str, Any]:
        """대시보드의 모든 차트/표에 사용할 통계 데이터를 반환합니다."""
        if days not in {7, 14, 30}:
            raise ValueError("조회 기간은 7일, 14일, 30일 중에서 선택해 주세요.")

        selected_day = self._selected_date(date_text)
        first_day = selected_day - timedelta(days=days - 1)

        # 일별 접속 차트와 선택 날짜의 페이지 통계에 같은 로그 목록을 사용합니다.
        session_events = self._read_session_events(first_day, selected_day)
        daily_access = self._daily_access_stats(
            session_events, first_day, selected_day
        )
        daily_page_access = self._daily_page_access_stats(
            session_events, first_day, selected_day
        )
        page_access = self._page_access_stats(session_events, selected_day)

        # 사용자 분포는 로그가 아니라 현재 사용자 DB를 기준으로 계산합니다.
        user_distribution = self._user_distribution()

        # 작업 실행은 실행 이력 테이블을 기준으로 계산합니다.
        hourly_runs, job_runs, hourly_heatmap = self._hourly_job_stats(
            first_day, selected_day
        )
        runs_today = 0
        for hour_row in hourly_runs:
            runs_today += hour_row["runs"]

        summary = {
            "selected_date": selected_day.isoformat(),
            "days": days,
            "daily_access": daily_access,
            "daily_page_access": daily_page_access,
            "page_access": page_access,
            "hourly_runs": hourly_runs,
            "hourly_heatmap": hourly_heatmap,
            "job_runs": job_runs,
            "runs_today": runs_today,
        }
        summary.update(user_distribution)
        return summary
