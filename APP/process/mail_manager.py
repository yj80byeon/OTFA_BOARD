"""이메일 발송 요청과 메일 본문 구성을 담당합니다."""

from typing import Any


class MAIL:
    """앱에서 사용하는 계정 안내 및 인증 이메일을 관리합니다."""

    def __init__(self, logger: Any):
        self.log = logger
        self.name = "MAIL"

    def send_mail(self, email: str, subject: str, body: str) -> bool:
        """메일 서비스 연결 지점입니다. 현재는 발송 성공을 가정합니다."""
        self.log.msg("Mail delivery is simulated; no message was sent.", self.name)
        return True

    def send_email_code(self, email: str, code: str) -> bool:
        """이메일 인증 코드를 발송하도록 요청합니다."""
        return self.send_mail(
            email,
            "Python 스케줄러 이메일 인증 코드",
            f"인증 코드: {code}\n\n인증 코드는 제한 시간 안에 입력해 주세요.",
        )

    def send_account_credentials(
        self, email: str, user_id: str, name: str, initial_password: str
    ) -> bool:
        """계정 아이디와 임시 비밀번호를 발송하도록 요청합니다."""
        body = (
            f"{name}님, 계정 가입이 완료되었습니다.\n\n"
            f"아이디: {user_id}\n"
            f"초기 비밀번호: {initial_password}\n\n"
            "위 비밀번호는 관리자가 설정한 임시 비밀번호입니다. "
            "접속 후 비밀번호 변경을 권장합니다."
        )
        return self.send_mail(email, "Python 스케줄러 계정 가입 정보", body)
