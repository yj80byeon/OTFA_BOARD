#**
#** Scheduler UI Router를 위한 Parameter 저장 
#**
from pydantic import BaseModel
from config import *

# 이 폴더의 URL 앞에 /schedule을 공통으로 붙입니다.
prefix = "/schedule"

class JobInput(BaseModel):
    """작업 추가/수정 요청에서 받을 JSON 항목을 정의합니다."""

    # 사용자가 화면에 입력하는 작업 이름과 실행할 파일 이름입니다.
    title: str
    job_file: str

    # cron은 매일 지정 시각, interval은 일정한 시간 간격을 뜻합니다.
    type: str
    cron_hour: int | None = None
    cron_minute: int | None = None
    interval_hour: int = 0
    interval_minute: int = 0

    # True면 예약을 켜고, False면 저장만 하고 예약을 멈춥니다.
    inUse: bool = True