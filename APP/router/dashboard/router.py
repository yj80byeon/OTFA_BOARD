"""사용자 접속과 작업 실행 통계를 보여주는 대시보드 라우터입니다."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from APP.router.dashboard.param import *

router = APIRouter(prefix=prefix, tags=["dashboard"])

def _admin_user(request: Request) -> dict[str, str]:
    """대시보드는 관리자만 볼 수 있으므로 로그인과 권한을 확인합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return user


@router.get("")
@router.get("/")
async def dashboard_home(request: Request):
    """대시보드 주소에 접속하면 실제 대시보드 화면으로 이동합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return RedirectResponse("/dashboard/dashboard", status_code=303)


@router.get("/dashboard")
async def dashboard_page(request: Request):
    """대시보드 HTML 화면을 관리자에게 보여줍니다."""
    user = _admin_user(request)
    request.app.state.logger.session_msg(user["id"], "접속", "dashboard.html")

    return request.app.state.templates.TemplateResponse(
        request=request,
        name="dashboard/dashboard.html",
        context={
            "request": request,
            "user": user,
        },
    )


@router.get("/api/summary")
async def dashboard_summary(
    request: Request,
    date: str | None = None,
    days: int = 7,
) -> dict[str, Any]:
    """화면에서 사용할 통계를 JSON 형태로 반환합니다."""
    _admin_user(request)

    try:
        summary = request.app.state.dashboard_manager.get_summary(
            date_text=date,
            days=days,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    return summary
