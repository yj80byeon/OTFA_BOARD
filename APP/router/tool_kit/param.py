"""Tool Kit(기준정보 관리) 라우터의 URL 접두사와 요청 모델입니다."""

from pydantic import BaseModel

# 이 폴더의 URL 앞에 /tool_kit를 공통으로 붙입니다.
prefix = "/tool_kit"


class DeptInput(BaseModel):
    """부서/라인/분임조 행 추가·수정 요청에서 받을 항목입니다."""

    dept: str
    line: str
    sdwt: str


class EffLevelInput(BaseModel):
    """효과파악 분류 행 추가·수정 요청에서 받을 항목입니다."""

    line: str
    sdwt: str
    eff_level1: str
    eff_level2: str
    eff_level3: str