"""SQLite 데이터베이스와 테이블의 이름, 컬럼을 정리한 파일입니다."""

# 예약 작업을 저장하는 scheduler.db의 테이블과 컬럼입니다.
DB_SCH = "scheduler"
TB_JOB_LIST = "job_list"
TB_JOB_HISTORY = "job_history"
COL_JOB_LIST = [
    "job_id",           # 작업을 구분하는 고유 ID
    "inUse",            # 예약 사용 여부: Y 또는 N
    "title",            # 화면에 표시할 작업 이름
    "job_file",         # USER_FILE 안에서 실행할 Python 파일명
    "owner",            # 작업을 만든 사용자 아이디
    "last_time",        # 마지막 실행 시각
    "next_time",        # 다음 실행 시각
    "type",             # 예약 종류: 매일 지정 시각 또는 반복 간격
    "cron_hour",        # 매일 실행할 시
    "cron_minute",      # 매일 실행할 분
    "interval_hour",    # 반복 간격의 시간
    "interval_minute",  # 반복 간격의 분
    "history",          # 최근 실행 기록을 JSON 문자열로 저장
    "created_at",       # 작업을 만든 시각
    "updated_at",       # 작업을 마지막으로 수정한 시각
]
COL_JOB_HISTORY = [
    "run_id",      # 한 번의 실행 기록을 구분하는 고유 ID
    "job_id",      # 실행한 예약 작업의 ID
    "title",       # 실행 당시의 작업 제목
    "owner",       # 작업을 만든 사용자 아이디
    "started_at",  # 스크립트를 시작한 시각
    "finished_at", # 스크립트가 끝난 시각
    "status",      # success, failed, timed out 중 실행 결과
    "output",      # 실행 시 출력된 마지막 부분
]

# 사용자 정보와 로그인 세션을 저장하는 user.db의 테이블과 컬럼입니다.
DB_USER = "user"
TB_USER_LIST = "user_list"
TB_USER_SESS = "user_session"
COL_USER_LIST = [
    "name",          # 사용자 이름
    "id",            # 로그인에 사용할 아이디
    "dept",          # 소속 부서
    "email",         # 인증 및 비밀번호 재설정에 사용할 이메일
    "email_verified",# 이메일 인증 여부
    "level",         # 최고 관리자, 관리자, 일반 사용자 구분
    "password_hash", # 원본 비밀번호가 아닌 해시값
    "token",         # 이메일 인증 및 비밀번호 재설정 코드
    "token_purpose", # 코드 용도
    "token_expiry",  # 코드 만료 시각
    "token_created_at", # 코드 발송 시각
    "token_attempts",# 코드 입력 실패 횟수
    "cre_date",      # 계정을 만든 날짜
]
COL_USER_SESS = [
    "session_id",  # 브라우저 세션을 구분하는 값
    "user_id",     # 로그인한 사용자 아이디
    "login",       # 로그인 상태: Y 또는 N
    "start",       # 로그인 시작 시각
    "last_seen",   # 마지막 요청 시각
]

# DBM은 이 설정을 읽어 데이터베이스와 테이블을 자동으로 만듭니다.
DB1 = {
    "DB_NAME": DB_SCH,
    "TB_NAME": [TB_JOB_LIST, TB_JOB_HISTORY],
    "COLS": {
        TB_JOB_LIST: COL_JOB_LIST,
        TB_JOB_HISTORY: COL_JOB_HISTORY,
    },
    "UNIQUE": {
        TB_JOB_LIST: ["job_id"],
        TB_JOB_HISTORY: ["run_id"],
    },
}
DB2 = {
    "DB_NAME": DB_USER,
    "TB_NAME": [TB_USER_LIST, TB_USER_SESS],
    "COLS": {TB_USER_LIST: COL_USER_LIST, TB_USER_SESS: COL_USER_SESS},
    "UNIQUE": {TB_USER_LIST: ["id"], TB_USER_SESS: ["session_id"]},
}
INIT_DBS = [DB1, DB2]

# DB 이름으로 설정을 바로 찾을 수 있게 사전을 만듭니다.
DATABASES = {}
for database in INIT_DBS:
    database_name = database["DB_NAME"]
    DATABASES[database_name] = database
