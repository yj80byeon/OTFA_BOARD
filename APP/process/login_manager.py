"""사용자 계정을 만들고 비밀번호를 확인하는 기능입니다."""

import hashlib
import hmac
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Any

from APP.process.db_config import DB_USER, TB_USER_LIST, TB_USER_SESS
from APP.process.db_manager import DBM
from APP.process.mail_manager import MAIL


class LoginManager:
    """로그인과 사용자 계정 관련 작업을 처리합니다."""

    EMAIL_CODE_LIFETIME = timedelta(minutes=10)
    EMAIL_CODE_RESEND_DELAY = timedelta(seconds=60)
    EMAIL_CODE_MAX_ATTEMPTS = 5

    def __init__(self, db: DBM, logger: Any, mail_manager: MAIL | None = None):
        self.db = db
        self.log = logger
        self.mail = mail_manager or MAIL(logger)
        self.name = "LOGIN"

    @staticmethod
    def hash_password(password: str) -> str:
        # 같은 비밀번호라도 매번 다른 해시가 되도록 임의의 salt를 만듭니다.
        salt = secrets.token_bytes(16)
        password_bytes = password.encode("utf-8")

        # PBKDF2는 비밀번호를 여러 번 계산해 무차별 대입 공격을 어렵게 합니다.
        digest = hashlib.pbkdf2_hmac(
            "sha256", password_bytes, salt, 310_000
        )

        # DB에는 원래 비밀번호 대신 알고리즘, salt, 해시만 저장합니다.
        algorithm_name = "pbkdf2_sha256"
        salt_text = salt.hex()
        digest_text = digest.hex()
        stored_value = f"{algorithm_name}${salt_text}${digest_text}"
        return stored_value

    @staticmethod
    def verify_password(password: str, stored_hash: str) -> bool:
        try:
            # 저장할 때 합쳐 둔 알고리즘 이름, salt, 해시를 다시 나눕니다.
            algorithm, salt_hex, digest_hex = stored_hash.split("$", 2)
            if algorithm != "pbkdf2_sha256":
                return False

            # 입력한 비밀번호와 저장된 salt로 해시를 다시 계산합니다.
            expected = bytes.fromhex(digest_hex)
            password_bytes = password.encode("utf-8")
            salt = bytes.fromhex(salt_hex)
            actual = hashlib.pbkdf2_hmac(
                "sha256", password_bytes, salt, 310_000
            )
        except (ValueError, TypeError):
            return False

        # 일반 문자열 비교보다 시간 차이가 적은 안전한 비교 함수입니다.
        return hmac.compare_digest(actual, expected)

    @staticmethod
    def validate_password(password: str) -> None:
        """비밀번호가 영문·숫자로 구성된 6자리 이상인지 확인합니다."""
        if len(password) < 6:
            raise ValueError("비밀번호는 영문,숫자를 사용하여 6자리 이상으로 구성하세요.")
        if len(password) > 1024:
            raise ValueError("비밀번호가 너무 깁니다.")
        if re.fullmatch(r"[A-Za-z0-9]+", password) is None:
            raise ValueError("비밀번호는 영문,숫자를 사용하여 6자리 이상으로 구성하세요.")

    def user_count(self) -> int:
        return self.db.get_all_count(DB_USER, TB_USER_LIST)

    def set_verified_email(self, user_id: str, email: str) -> None:
        """관리자가 확인한 이메일 주소를 계정에 연결합니다."""
        user_id = user_id.strip()
        email = email.strip().lower()
        if email and (
            len(email) > 254
            or re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) is None
        ):
            raise ValueError("올바른 이메일 주소를 입력해 주세요.")
        if email:
            existing_emails = self.db.get_row_data(
                DB_USER, TB_USER_LIST, {"email": email}
            )
            for existing in existing_emails.to_dict(orient="records"):
                if existing.get("id") != user_id:
                    raise ValueError("이미 등록된 이메일 주소입니다.")
        changed_rows = self.db.update_row_data(
            DB_USER,
            TB_USER_LIST,
            {"id": user_id},
            {
                "email": email,
                "email_verified": "Y" if email else "",
                "token": "",
                "token_purpose": "",
                "token_expiry": "",
                "token_created_at": "",
                "token_attempts": "0",
            },
        )
        if not changed_rows:
            raise ValueError("사용자를 찾을 수 없습니다.")

    def create_user(
        self,
        user_id: str,
        password: str,
        name: str,
        dept: str = "",
        level: str = "general",
        email: str = "",
        email_verified: bool = True,
    ) -> dict[str, str]:
        """입력값을 검사하고 새 사용자를 DB에 저장합니다."""
        self.validate_password(password)
        user_id = user_id.strip()
        name = name.strip()
        email = email.strip().lower()
        if not user_id or len(user_id) > 80:
            raise ValueError("아이디는 1~80자로 입력해 주세요.")
        if not name or len(name) > 100:
            raise ValueError("이름은 1~100자로 입력해 주세요.")
        if len(dept) > 100:
            raise ValueError("부서명은 100자 이내로 입력해 주세요.")
        if email and (
            len(email) > 254
            or re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) is None
        ):
            raise ValueError("올바른 이메일 주소를 입력해 주세요.")
        if level not in {"super", "admin", "general"}:
            raise ValueError("올바르지 않은 권한입니다.")
        if email:
            existing_emails = self.db.get_row_data(
                DB_USER, TB_USER_LIST, {"email": email}
            )
            if not existing_emails.empty:
                raise ValueError("이미 등록된 이메일 주소입니다.")
        user = {
            "id": user_id,
            "password_hash": self.hash_password(password),
            "name": name,
            "dept": dept.strip(),
            "email": email,
            "email_verified": (
                "Y" if email and email_verified else ("N" if email else "")
            ),
            "level": level,
            "token": "",
            "token_purpose": "",
            "token_expiry": "",
            "token_created_at": "",
            "token_attempts": "0",
            "cre_date": datetime.now().strftime("%Y-%m-%d"),
        }
        try:
            # user.id에는 고유 인덱스가 있어 같은 아이디를 두 번 쓸 수 없습니다.
            self.db.insert_row_data(DB_USER, TB_USER_LIST, user)
        except sqlite3.IntegrityError as error:
            raise ValueError("이미 사용 중인 아이디입니다.") from error
        self.log.msg(f"User created: {user_id}", self.name)

        # 응답에는 해시된 비밀번호조차 포함하지 않습니다.
        public_user = {}
        for key, value in user.items():
            if key not in {
                "password_hash",
                "token",
                "token_purpose",
                "token_expiry",
                "token_created_at",
                "token_attempts",
            }:
                public_user[key] = value
        return public_user

    def authenticate(self, user_id: str, password: str) -> dict[str, str] | None:
        """아이디와 비밀번호가 맞으면 화면에 필요한 사용자 정보만 반환합니다."""
        try:
            self.validate_password(password)
        except ValueError:
            return None
        user_id = user_id.strip()
        rows = self.db.get_row_data(DB_USER, TB_USER_LIST, {"id": user_id})
        if rows.empty:
            return None

        # DB 검색 결과 중 첫 번째 행이 해당 아이디의 사용자입니다.
        user = rows.iloc[0].to_dict()
        if not self.verify_password(password, user.get("password_hash", "")):
            return None
        if user.get("email_verified") == "N":
            return None
        if not self.clear_verification_token(user_id):
            return None

        safe_user = {}
        safe_user["id"] = str(user["id"])
        safe_user["name"] = str(user["name"])
        safe_user["dept"] = str(user["dept"])
        safe_user["level"] = str(user["level"])
        return safe_user

    def clear_verification_token(self, user_id: str) -> bool:
        """인증 완료 후 계정에 남아 있는 이메일 코드와 상태를 비웁니다."""
        changed_rows = self.db.update_row_data(
            DB_USER,
            TB_USER_LIST,
            {"id": user_id.strip()},
            {
                "token": "",
                "token_purpose": "",
                "token_expiry": "",
                "token_created_at": "",
                "token_attempts": "0",
            },
        )
        return bool(changed_rows)

    def send_email_code(self, email: str, code: str) -> bool:
        return self.mail.send_email_code(email, code)

    def send_account_credentials(
        self, email: str, user_id: str, name: str, initial_password: str
    ) -> bool:
        return self.mail.send_account_credentials(
            email, user_id, name, initial_password
        )

    def issue_email_code(self, user_id: str, email: str, purpose: str) -> bool:
        """이메일 주소를 확인하고 발송 성공 시 10자리 코드를 저장합니다."""
        if purpose not in {"signup", "password_reset"}:
            raise ValueError("올바르지 않은 인증 코드 용도입니다.")
        user_id = user_id.strip()
        email = email.strip().lower()
        rows = self.db.get_row_data(DB_USER, TB_USER_LIST, {"id": user_id})
        if rows.empty:
            return False
        user = rows.iloc[0].to_dict()
        if user.get("email", "").lower() != email or not email:
            return False
        if purpose == "password_reset" and user.get("email_verified") != "Y":
            return False

        now = datetime.now()
        previous_sent = user.get("token_created_at", "")
        if previous_sent:
            try:
                previous_time = datetime.fromisoformat(previous_sent)
            except ValueError:
                previous_time = None
            if (
                previous_time is not None
                and now - previous_time < self.EMAIL_CODE_RESEND_DELAY
            ):
                return False

        code = f"{secrets.randbelow(10**10):010d}"
        if not self.send_email_code(email, code):
            return False

        changed_rows = self.db.update_row_data(
            DB_USER,
            TB_USER_LIST,
            {"id": user_id},
            {
                "token": code,
                "token_purpose": purpose,
                "token_expiry": (now + self.EMAIL_CODE_LIFETIME).isoformat(
                    timespec="seconds"
                ),
                "token_created_at": now.isoformat(timespec="seconds"),
                "token_attempts": "0",
            },
        )
        if not changed_rows:
            raise RuntimeError("인증 코드를 저장하지 못했습니다.")
        return True

    def _valid_token_user(
        self, user_id: str, email: str, code: str, purpose: str
    ) -> dict[str, Any] | None:
        rows = self.db.get_row_data(DB_USER, TB_USER_LIST, {"id": user_id.strip()})
        if rows.empty:
            return None
        user = rows.iloc[0].to_dict()
        if (
            user.get("email", "").lower() != email.strip().lower()
            or user.get("token_purpose") != purpose
            or not code.isdigit()
            or len(code) != 10
        ):
            return None
        try:
            expires_at = datetime.fromisoformat(user.get("token_expiry", ""))
        except ValueError:
            return None
        if datetime.now() >= expires_at:
            self.db.update_row_data(
                DB_USER,
                TB_USER_LIST,
                {"id": user_id.strip(), "token": user.get("token", "")},
                {"token": "", "token_purpose": "", "token_expiry": ""},
            )
            return None

        attempts = int(user.get("token_attempts", "0") or "0")
        if attempts >= self.EMAIL_CODE_MAX_ATTEMPTS:
            return None
        if not hmac.compare_digest(str(user.get("token", "")), code):
            attempts += 1
            values = {"token_attempts": str(attempts)}
            if attempts >= self.EMAIL_CODE_MAX_ATTEMPTS:
                values.update({"token": "", "token_purpose": "", "token_expiry": ""})
            self.db.update_row_data(
                DB_USER, TB_USER_LIST, {"id": user_id.strip()}, values
            )
            return None
        return user

    def verify_email_code(self, user_id: str, email: str, code: str) -> bool:
        """가입 이메일 코드를 확인하고 이메일을 인증합니다."""
        user = self._valid_token_user(user_id, email, code, "signup")
        if user is None:
            return False
        other_accounts = self.db.get_row_data(
            DB_USER, TB_USER_LIST, {"email": email.strip().lower()}
        )
        for account in other_accounts.to_dict(orient="records"):
            if account.get("id") != user_id.strip():
                return False
        return bool(
            self.db.update_row_data(
                DB_USER,
                TB_USER_LIST,
                {
                    "id": user_id.strip(),
                    "token": code,
                    "token_purpose": "signup",
                    "token_expiry": user["token_expiry"],
                },
                {
                    "email_verified": "Y",
                    "token": "",
                    "token_purpose": "",
                    "token_expiry": "",
                    "token_attempts": "0",
                },
            )
        )

    def reset_password(
        self, user_id: str, email: str, code: str, new_password: str
    ) -> bool:
        """유효한 이메일 코드를 한 번만 사용해 비밀번호를 바꿉니다."""
        self.validate_password(new_password)
        user = self._valid_token_user(user_id, email, code, "password_reset")
        if user is None:
            return False
        changed_rows = self.db.update_row_data(
            DB_USER,
            TB_USER_LIST,
            {
                "id": user_id.strip(),
                "token": code,
                "token_purpose": "password_reset",
                "token_expiry": user["token_expiry"],
            },
            {
                "password_hash": self.hash_password(new_password),
                "token": "",
                "token_purpose": "",
                "token_expiry": "",
                "token_attempts": "0",
            },
        )
        if changed_rows:
            self.db.update_row_data(
                DB_USER, TB_USER_SESS, {"user_id": user_id.strip()}, {"login": "N"}
            )
        return bool(changed_rows)

    def ensure_bootstrap_admin(self) -> None:
        """환경 변수로 초기 관리자를 설정한 경우 첫 계정으로 생성합니다."""
        user_id = os.getenv("ADMIN_USERNAME", "").strip()
        password = os.getenv("ADMIN_PASSWORD", "")
        if not user_id or not password or self.user_count():
            return

        # 자동 등록은 사용자 테이블이 비어 있을 때 한 번만 실행됩니다.
        self.create_user(
            user_id=user_id,
            password=password,
            name=os.getenv("ADMIN_NAME", "Administrator").strip() or "Administrator",
            level="super",
        )