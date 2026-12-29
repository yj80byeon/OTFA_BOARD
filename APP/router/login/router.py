"""로그인, 첫 관리자 설정, 로그아웃 API를 처리합니다."""

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
# from pydantic import BaseModel

from config import Config
from APP.process.db_config import DB_USER, TB_USER_LIST
from APP.router.login.param import *
from APP.process.session_manager import require_csrf

router = APIRouter(prefix=prefix, tags=["login"])

@router.get("/")
async def login_page(request: Request):
    """비로그인 사용자에게 로그인 또는 첫 관리자 화면을 보여줍니다."""
    if request.app.state.sessions.current_user(request):
        return RedirectResponse("/task_manager/dept", status_code=303)
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="login/login.html",
        context={
            "request": request,
            "needs_setup": request.app.state.login_manager.user_count() == 0,
            "id_remember_days": Config.LOGIN_ID_REMEMBER_DAYS,
        },
    )


@router.get("/forgot-id")
async def forgot_id_page(request: Request):
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="login/account.html",
        context={"request": request, "mode": "forgot_id"},
    )


@router.get("/forgot-password")
async def forgot_password_page(request: Request):
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="login/account.html",
        context={"request": request, "mode": "forgot_password"},
    )


@router.get("/signup")
async def signup_page(request: Request):
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="login/account.html",
        context={"request": request, "mode": "signup"},
    )


@router.get("/verify-email")
async def verify_email_page(request: Request):
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="login/account.html",
        context={"request": request, "mode": "verify_email"},
    )


@router.get("/api/session")
async def session_info(request: Request):
    """현재 로그인 상태와 화면 요청에 필요한 CSRF 토큰을 반환합니다."""
    user = request.app.state.sessions.current_user(request)
    return {
        "authenticated": user is not None,
        "user": user,
        "csrf_token": request.session.get("csrf_token", ""),
        "needs_setup": request.app.state.login_manager.user_count() == 0,
    }


@router.post("/api/login")
async def login(payload: Credentials, request: Request):
    """아이디와 비밀번호가 맞으면 로그인 세션을 시작합니다."""
    user = request.app.state.login_manager.authenticate(
        payload.user_id, payload.password
    )
    if user is None:
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호를 확인해 주세요.")
    csrf_token = request.app.state.sessions.start(request, user)
    return {"ok": True, "user": user, "csrf_token": csrf_token}


@router.post("/api/setup")
async def setup(payload: InitialAdmin, request: Request):
    """사용자 DB가 비어 있을 때만 첫 최고 관리자 계정을 생성합니다."""
    manager = request.app.state.login_manager
    if manager.user_count() != 0:
        raise HTTPException(status_code=409, detail="초기 관리자 설정은 이미 완료되었습니다.")
    try:
        user = manager.create_user(
            user_id=payload.user_id,
            password=payload.password,
            name=payload.name,
            dept=payload.dept,
            email=payload.email,
            level="super",
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    # 세션에는 필요한 사용자 정보만 넣고 비밀번호 관련 값은 제외합니다.
    authenticated_user = {}
    authenticated_user["id"] = str(user["id"])
    authenticated_user["name"] = str(user["name"])
    authenticated_user["dept"] = str(user["dept"])
    authenticated_user["level"] = str(user["level"])
    csrf_token = request.app.state.sessions.start(request, authenticated_user)
    return {"ok": True, "user": authenticated_user, "csrf_token": csrf_token}


@router.post("/api/forgot-id")
async def lookup_user_id(payload: ForgotIDRequest, request: Request):
    """이름과 부서가 모두 일치하는 아이디를 반환합니다."""
    rows = request.app.state.db.get_row_data(
        DB_USER, TB_USER_LIST, {"name": payload.name.strip(), "dept": payload.dept.strip()}
    )
    ids = []
    for row in rows.to_dict(orient="records"):
        ids.append(str(row["id"]))
    return {"ok": True, "user_ids": ids}


@router.post("/api/register")
async def register(payload: Registration, request: Request):
    """새 일반 계정을 만들고 이메일 인증 코드를 발급합니다."""
    manager = request.app.state.login_manager
    if manager.user_count() == 0:
        raise HTTPException(status_code=409, detail="먼저 최고 관리자 계정을 설정해 주세요.")
    if not payload.email.strip():
        raise HTTPException(status_code=400, detail="이메일 주소를 입력해 주세요.")
    try:
        manager.create_user(
            user_id=payload.user_id,
            password=payload.password,
            name=payload.name,
            dept=payload.dept,
            email=payload.email,
            email_verified=True,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return {
        "ok": True,
        "message": "가입이 완료되었습니다. 아이디와 비밀번호로 로그인해 주세요.",
    }


@router.post("/api/password-reset/request")
async def request_password_reset(payload: EmailCodeRequest, request: Request):
    """등록된 이메일 주소에 비밀번호 재설정 코드를 요청합니다."""
    request.app.state.login_manager.issue_email_code(
        payload.user_id, payload.email, "password_reset"
    )
    # 계정 존재 여부를 외부에 구분해서 알리지 않습니다.
    return {"ok": True, "message": "계정 정보가 맞으면 인증 코드를 발송했습니다."}


@router.post("/api/email/verify")
async def verify_signup_email(payload: EmailCodeRequest, request: Request):
    """가입 시 발급한 이메일 인증 코드를 확인합니다."""
    verified = request.app.state.login_manager.verify_email_code(
        payload.user_id, payload.email, payload.code
    )
    if not verified:
        raise HTTPException(status_code=400, detail="인증 코드가 올바르지 않거나 만료되었습니다.")
    return {"ok": True, "message": "이메일 인증이 완료되었습니다. 로그인해 주세요."}


@router.post("/api/email/verification/request")
async def request_signup_email_code(payload: EmailCodeRequest, request: Request):
    """미인증 가입 계정에 이메일 인증 코드를 다시 요청합니다."""
    request.app.state.login_manager.issue_email_code(
        payload.user_id, payload.email, "signup"
    )
    return {"ok": True, "message": "계정 정보가 맞으면 인증 코드를 발송했습니다."}


@router.post("/api/password-reset/complete")
async def complete_password_reset(payload: PasswordReset, request: Request):
    """이메일 인증 코드를 확인하고 새 비밀번호로 변경합니다."""
    try:
        changed = request.app.state.login_manager.reset_password(
            payload.user_id,
            payload.email,
            payload.code,
            payload.new_password,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    if not changed:
        raise HTTPException(status_code=400, detail="인증 코드가 올바르지 않거나 만료되었습니다.")
    return {"ok": True, "message": "비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요."}


@router.post("/api/logout")
async def logout(request: Request):
    """CSRF 토큰을 확인한 다음 현재 로그인 세션을 종료합니다."""
    require_csrf(request)
    request.app.state.sessions.end(request)
    return {"ok": True}


@router.post("/api/view-mode")
async def set_view_mode(payload: ViewModeRequest, request: Request):
    """관리자 이상 권한자의 개인/관리자 보기 모드를 세션에 저장합니다.

    상단바 스위치(개인/관리자)가 호출합니다. 모드값은 세션 쿠키에 담기고
    각 화면/목록 API가 참고합니다(기본=개인). 메뉴는 템플릿이, 조회 범위는
    API가 모드에 따라 결정하며 수정/삭제 권한은 계정 레벨을 유지합니다.
    """
    require_csrf(request)
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    mode = str(payload.mode or "").strip().lower()
    if mode not in {"personal", "admin"}:
        raise HTTPException(status_code=400, detail="올바르지 않은 보기 모드입니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 이상 권한만 보기 모드를 전환할 수 있습니다.")
    request.session["tm_view_mode"] = mode
    return {"ok": True, "mode": mode}