#**
#** User Manage Router를 위한 Parameter 저장 
#**
from pydantic import BaseModel
from config import *

# 이 폴더의 URL 앞에 /user를 공통으로 붙입니다.
prefix = "/user"


class UserInput(BaseModel):
    """새 사용자 계정을 만들 때 받을 항목입니다."""

    user_id: str
    password: str
    name: str
    dept: str = ""
    email: str
    level: str = "general"


class UserLevel(BaseModel):
    """사용자의 권한을 바꾸는 요청에 사용할 항목입니다."""

    level: str


class UserEmail(BaseModel):
    """관리자가 계정에 연결할 이메일 주소입니다."""

    email: str = ""