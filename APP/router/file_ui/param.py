"""파일 관리 라우터의 URL 접두사입니다."""
from pydantic import BaseModel, Field
prefix = "/files"

class ScriptInput(BaseModel):
    """Python 작업 파일 검증 및 저장 요청입니다."""

    filename: str = Field(min_length=1, max_length=128)
    code: str = Field(max_length=1_000_000)

