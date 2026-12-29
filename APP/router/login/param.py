#**
#** Login Router를 위한 Parameter 저장 
#**
from pydantic import BaseModel
from config import *

# 이 폴더의 URL 앞에 /login을 공통으로 붙입니다.
prefix = "/login"


class Credentials(BaseModel):
    """로그인할 때 브라우저에서 보내는 아이디와 비밀번호입니다."""

    user_id: str
    password: str


class ForgotIDRequest(BaseModel):
    """아이디를 찾을 때 등록 정보와 대조할 항목입니다."""

    name: str
    dept: str = ""


class Registration(Credentials):
    """새 일반 사용자 계정과 인증에 사용할 이메일입니다."""

    name: str
    dept: str = ""
    email: str


class EmailCodeRequest(BaseModel):
    """이메일 인증 코드 발송 또는 확인에 사용할 정보입니다."""

    user_id: str
    email: str
    code: str = ""


class PasswordReset(EmailCodeRequest):
    """인증 코드와 함께 제출할 새 비밀번호입니다."""

    new_password: str


class InitialAdmin(Credentials):
    """첫 관리자 설정에 필요한 추가 사용자 정보입니다."""

    name: str
    dept: str = ""
    email: str = ""


class ViewModeRequest(BaseModel):
    """상단바 개인/관리자 보기 모드 전환 요청입니다."""

    mode: str

