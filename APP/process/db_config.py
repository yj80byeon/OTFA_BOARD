"""SQLite 데이터베이스와 테이블의 이름, 컬럼을 정리한 파일입니다."""
from datetime import datetime

# 라인정보를 저장하는 dept.db의 테이블과 컬럼
DB_DEPT = "dept"
TB_DEPT_LIST = "dept_list"
COL_DEPT_LIST = [
    "dept",            # 부서이름
    "line",            # 라인이름
    "sdwt",            # 분임조이름
]
A_DEPT = ["ETCH", "ETCH", "ETCH", "ETCH"]
A_LINE = ["S3", "S3", "S5", "S5"]
A_SDWT = ["ASTRO_S3", "TELENT_S3", "ASTRO_S5", "TELENT_S5"]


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
    "line",          # 소속 라인
    "sdwt",          # 소속 분임조
]
COL_USER_SESS = [
    "session_id",  # 브라우저 세션을 구분하는 값
    "user_id",     # 로그인한 사용자 아이디
    "login",       # 로그인 상태: Y 또는 N
    "start",       # 로그인 시작 시각
    "last_seen",   # 마지막 요청 시각
]

# 개인별 과제를 입력 관리하는 task_manage.db의 테이블과 컬럼입니다. 
DB_TASK = "task_manage"
TB_TASK_DEPT = "task_dept"
TB_TASK_INDI = "task_indi"
TB_TASK_SUB = "task_sub"
TB_EFF_LEVEL = "eff_level"
TB_PARAMS    = "parameters"
COL_TASK_DEPT = [
    "line",          # 소속 라인
    "sdwt",          # 소속 분임조
    "year",          # 계획연도 2026
    "cre_date",      # 생성일자 2026-05-15    
    "eff_level1",    # 효과파악 대분류
    "eff_level2",    # 효과파악 중분류
    "eff_level3",    # 효과파악 소분류    
    "dept_task_no",  # 부서과제 번호
    "group_no",      # 과제 그룹 번호: 원본 과제=자기 과제번호 (구 중복 행=부모 상속)
    "prc_group",     # 관련 프로세스 그룹
    "subject",       # 과제 제목
    "description",   # 과제 설명
    "task_items",    # 아이템 항목 : Indi task_no 연동
    "dept_owner",    # 과제주인
    "co-worker",     # 공동 작업자
    "priority",      # 과제 우선순위: 상/중/하
    "weight",        # 과제 가중치
    "bm_value",      # BM 값
    "bm_unit",       # BM 단위
    "bm_date",       # BM 기준일
    "target_value1",  # 목표 값
    "target_value2",  # 목표 값 : 도전
    "target_date" ,   # 목표 완료일,
    "t1",      # 1 월 목표값
    "t2",      # 2 월 목표값
    "t3",      # 3 월 목표값
    "t4",      # 4 월 목표값
    "t5",      # 5 월 목표값
    "t6",      # 6 월 목표값         
    "t7",      # 7 월 목표값 
    "t8",      # 8 월 목표값
    "t9",      # 9 월 목표값
    "t10",     # 10월 목표값
    "t11",     # 11월 목표값
    "t12",     # 12월 목표값
    "v1",      # 1 월 목표값
    "v2",      # 2 월 목표값
    "v3",      # 3 월 목표값
    "v4",      # 4 월 목표값
    "v5",      # 5 월 목표값
    "v6",      # 6 월 목표값
    "v7",      # 7 월 목표값
    "v8",      # 8 월 목표값
    "v9",      # 9 월 목표값
    "v10",     # 10 월목표값
    "v11",     # 11 월목표값
    "v12",     # 12 월목표값
    "status",        # 과제 상태: 시작전/진행중/완료/보류/취소    
    "progress",      # 과제 총 진행상황 %
    "created_at",    # 과제 생성 시각
    "updated_at",    # 과제 수정 시각
    "year_result",   # 년간 최종 결과
    "sort_order",    # 보기모드 분류 블록 수동 정렬 순서(그룹 내 행 동일 값, ''=미설정→자동정렬)
]
COL_TASK_INDI = [
    "line",          # 소속 라인
    "sdwt",          # 소속 분임조
    "year",          # 계획연도 2026
    "cre_date",      # 생성일자 2026-05-15
    "task_no",       # 과제 번호
    "owner",         # 과제주인
    "co-worker",     # 공동 작업자
    "subject",       # 과제 제목
    "description",   # 과제 설명
    "error_define",  # 오류 정의
    "howto",         # 오류 해결 방법
    "eff_level1",    # 효과파악 대분류
    "eff_level2",    # 효과파악 중분류
    "eff_level3",    # 효과파악 소분류
    "priority",      # 과제 우선순위: 상/중/하
    "status",        # 과제 상태: 시작전/진행중/완료/보류/취소
    "use_tool",      # 사용 도구
    "sub_item_count",# 서브 아이템 개수
    "progress",      # 과제 총 진행상황 %
    "created_at",    # 과제 생성 시각
    "updated_at",    # 과제 수정 시각
    "target_sDate",  # 목표 시작일
    "target_eDate",  # 목표 종료일
    "result_sDate",  # 결과 시작일
    "result_eDate",  # 결과 종료일
    "dept_flag",     # 부서과제 연결 플래그
    "dept_sign",     # 부서과제 서명 : S=요청옴, Y=승인함 R=거부함   <- 부서과제 플래그가 Y로 바뀌면 dept_flag=Y변경, 플래그가 N으로 바뀌면 dept_flag=N
]
COL_TASK_SUB = [
    "no",            # 항목 고유 번호
    "task_no",       # 메인 과제번호
    "item_no",       # 항목 번호
    "item_name",     # 항목 이름
    "item_status",   # 항목 상태
    "item_progress", # 항목 진행상황
    "target_sDate",  # 목표 시작일
    "target_eDate",  # 목표 종료일
    "result_sDate",  # 결과 시작일
    "result_eDate",  # 결과 종료일
    "memo"           # 메모
]

COL_EFF_LEVEL = [
    "line",          # 설정 라인
    "sdwt",          # 설정 분임조
    "eff_level1",    # 효과파악 대분류
    "eff_level2",    # 효과파악 중분류
    "eff_level3",    # 효과파악 소분류      
]
COL_PARAM = [
    "name",         # 파라미터 이름
    "value",        # 파라미터 값  
]
A_PARAMS = [
    {
        "name"  : "target_year",
        "value" : datetime.now().year
    }
]
B_LINE = ['S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5', 'S5']
B_SDWT = ['ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5', 'ASTRO_S5']
B_LEVEL1 = ['생산', '생산', '생산', '생산', '생산', '생산', '품질', '품질', '품질', '품질', '품질', '혁신', '혁신', '혁신', '혁신', '혁신']
B_LEVEL2 = ['종합효율', '종합효율', '종합효율', '종합효율', '환경안전', '셋업/철거', 'WF Loss', '품질사고', '품질이슈(Human)', '고질인터락', 'DX', '원가', 'NPW총량', '개선', '제약', '학습/세미나'] 
B_LEVEL3 = ['종합효율', '성능효율', 'PM-MTTP', 'PM-NSP', '환경안전', '셋업/철거', 'WF Loss', '품질사고', '품질이슈(Human)', '고질인터락', 'DX', '원가', 'NPW총량', '개선', '제약', '학습/세미나']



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
DB3 = {
    "DB_NAME": DB_TASK,
    "TB_NAME": [TB_TASK_DEPT, TB_TASK_INDI, TB_EFF_LEVEL, TB_TASK_SUB, TB_PARAMS],
    "COLS": {TB_TASK_DEPT: COL_TASK_DEPT, TB_TASK_INDI: COL_TASK_INDI, TB_EFF_LEVEL: COL_EFF_LEVEL, TB_TASK_SUB: COL_TASK_SUB, TB_PARAMS: COL_PARAM},
    "UNIQUE": {TB_TASK_DEPT: ["dept_task_no"], TB_TASK_INDI: ["task_no"], TB_TASK_SUB:["no"], TB_EFF_LEVEL: ["row_id"], TB_PARAMS: ["name"]}
}
DB4 = {
    "DB_NAME": DB_DEPT,
    "TB_NAME": [TB_DEPT_LIST],
    "COLS": {TB_DEPT_LIST: COL_DEPT_LIST},
    "UNIQUE": {TB_DEPT_LIST: ["sdwt"]},
}


INIT_DBS = [DB1, DB2, DB3, DB4]

# DB 이름으로 설정을 바로 찾을 수 있게 사전을 만듭니다.
DATABASES = {}
for database in INIT_DBS:
    database_name = database["DB_NAME"]
    DATABASES[database_name] = database
