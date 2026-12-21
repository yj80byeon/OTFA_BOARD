"""사용자 관리 화면과 사용자 관리 API를 처리합니다."""

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from APP.process.db_config import DB_USER, TB_USER_LIST, TB_USER_SESS
from APP.router.user_manage.param import *
from APP.process.session_manager import require_csrf

router = APIRouter(prefix=prefix, tags=["administration"])

def _admin_user(request: Request) -> dict[str, str]:
    """로그인과 관리자 권한이 모두 있는지 확인합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return user


@router.get("/user_list")
async def users_page(request: Request):
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    request.app.state.logger.session_msg(user["id"], "접속", "user_list.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="user_manage/user_list.html",
        context={"request": request, "user": user},
    )


@router.get("/api/users")
async def list_users(request: Request):
    """비밀번호 정보를 제외한 사용자 목록을 관리자에게 보여줍니다."""
    _admin_user(request)
    rows = request.app.state.db.get_row_data(DB_USER, TB_USER_LIST, {"all": "all"})

    # 인증 코드와 해시 등 로그인 관련 민감 정보는 관리자 화면에도 보내지 않습니다.
    users = rows.drop(
        columns=[
            "password_hash",
            "token",
            "token_purpose",
            "token_expiry",
            "token_created_at",
            "token_attempts",
        ],
        errors="ignore",
    )
    users = users.fillna("")
    user_records = users.to_dict(orient="records")
    return {"users": user_records}


@router.post("/api/users")
async def create_user(payload: UserInput, request: Request):
    """관리자가 사용자 계정을 하나 추가합니다."""
    actor = _admin_user(request)
    require_csrf(request)
    if actor["level"] != "super" and payload.level != "general":
        raise HTTPException(status_code=403, detail="관리자는 일반 사용자만 추가할 수 있습니다.")
    if not payload.email.strip():
        raise HTTPException(status_code=400, detail="이메일 주소를 입력해 주세요.")
    try:
        manager = request.app.state.login_manager
        user = manager.create_user(
            user_id=payload.user_id,
            password=payload.password,
            name=payload.name,
            dept=payload.dept,
            email=payload.email,
            level=payload.level,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    if not manager.send_account_credentials(
        user["email"], user["id"], user["name"], payload.password
    ):
        raise HTTPException(
            status_code=502,
            detail="계정은 생성됐지만 가입 정보 이메일 전송에 실패했습니다.",
        )
    return {"ok": True, "user": user}


@router.patch("/api/users/{user_id}")
async def update_user_level(
    user_id: str, payload: UserLevel, request: Request
):
    """최고 관리자가 기존 사용자의 권한을 바꿉니다."""
    actor = _admin_user(request)
    require_csrf(request)
    if payload.level not in {"super", "admin", "general"}:
        raise HTTPException(status_code=400, detail="올바르지 않은 권한입니다.")
    if actor["level"] != "super":
        raise HTTPException(status_code=403, detail="최고 관리자만 권한을 변경할 수 있습니다.")
    if payload.level != "super":
        target = request.app.state.db.get_row_data(
            DB_USER, TB_USER_LIST, {"id": user_id}
        )
        if target.empty:
            raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
        if target.iloc[0]["level"] == "super" and request.app.state.db.get_row_count(
            DB_USER, TB_USER_LIST, {"level": "super"}
        ) <= 1:
            raise HTTPException(
                status_code=400, detail="최고 관리자 계정은 최소 한 개가 필요합니다."
            )
    changed_rows = request.app.state.db.update_row_data(
        DB_USER,
        TB_USER_LIST,
        {"id": user_id},
        {"level": payload.level},
    )
    if not changed_rows:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    return {"ok": True}


@router.patch("/api/users/{user_id}/email")
async def update_user_email(user_id: str, payload: UserEmail, request: Request):
    """관리자가 기존 사용자 이메일을 등록하거나 변경합니다."""
    _admin_user(request)
    require_csrf(request)
    if request.app.state.db.get_row_data(
        DB_USER, TB_USER_LIST, {"id": user_id}
    ).empty:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    try:
        request.app.state.login_manager.set_verified_email(user_id, payload.email)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return {"ok": True}


@router.delete("/api/users/{user_id}")
async def delete_user(user_id: str, request: Request):
    """최고 관리자가 사용자와 그 사용자의 로그인 세션을 비활성화합니다."""
    actor = _admin_user(request)
    require_csrf(request)
    if actor["level"] != "super":
        raise HTTPException(status_code=403, detail="최고 관리자만 사용자를 삭제할 수 있습니다.")
    if user_id == actor["id"]:
        raise HTTPException(status_code=400, detail="현재 로그인한 계정은 삭제할 수 없습니다.")
    db = request.app.state.db
    target_rows = db.get_row_data(DB_USER, TB_USER_LIST, {"id": user_id})
    if target_rows.empty:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다.")
    target = target_rows.iloc[0]
    if target["level"] == "super" and db.get_row_count(
        DB_USER, TB_USER_LIST, {"level": "super"}
    ) <= 1:
        raise HTTPException(status_code=400, detail="최고 관리자 계정은 최소 한 개가 필요합니다.")
    db.delete_row_data(DB_USER, TB_USER_LIST, {"id": user_id})
    db.update_row_data(
        DB_USER, TB_USER_SESS, {"user_id": user_id}, {"login": "N"}
    )
    return {"ok": True}
