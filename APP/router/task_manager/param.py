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
    "notset": "미설정",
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

UNITS = {
    "0": "-",
    "1" : "원", 
    "2"  : "개", 
    "3"  : "%"
}