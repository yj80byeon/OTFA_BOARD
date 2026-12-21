"""과제 관리 라우터의 URL 접두사입니다.

이 폴더의 모든 URL은 /task_manager 로 시작합니다.
"""

prefix = "/task_manager"


PRIORITY = {
    "": "",
    "high" : "상", 
    "mid"  : "중", 
    "low"  : "하"
}

STATUS = {
    "": "",
    "ready": "시작전",
    "doing": "진행중",
    "comp": "완료",
    "hold": "보류",
    "drop": "취소"
}
USE_TOOL = {
    "python" : "파이썬",
    "spotfire" : "스팟파이어",
    "etc" : "기타"
}

UNIT = {
    "0": "-",
    "1": "%",
    "2": "ea",
    "3": "원/월",
    "4": "원/년"
}