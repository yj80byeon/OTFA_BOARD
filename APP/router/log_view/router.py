"""로그 조회 화면과 로그 조회 API를 처리합니다."""

import re

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from config import Config
from APP.router.log_view.param import prefix

router = APIRouter(prefix=prefix, tags=["logs"])


def _admin_user(request: Request) -> dict[str, str]:
    """로그인과 관리자 권한이 모두 있는지 확인합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return user


@router.get("/log_view")
async def logs_page(request: Request):
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    request.app.state.logger.session_msg(user["id"], "접속", "page4.html")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="log_view/page4.html",
        context={"request": request, "user": user},
    )


@router.get("/api/logs")
async def read_logs(request: Request, category: str = "app", date: str = ""):
    """선택한 날짜의 앱 로그 또는 세션 로그 일부를 반환합니다."""
    _admin_user(request)
    if category not in {"app", "session"}:
        raise HTTPException(status_code=400, detail="올바르지 않은 로그 종류입니다.")
    directory = Config.DIR_LOG_APP if category == "app" else Config.DIR_LOG_SES
    directory.mkdir(parents=True, exist_ok=True)
    filenames = []
    for path in directory.glob("*.txt"):
        is_date_filename = re.fullmatch(r"\d{4}-\d{2}-\d{2}\.txt", path.name)
        if is_date_filename:
            filenames.append(path.name)
    filenames.sort()

    if date:
        selected = f"{date}.txt"
    elif filenames:
        selected = filenames[-1]
    else:
        selected = ""
    if selected and selected not in filenames:
        raise HTTPException(status_code=404, detail="로그 파일을 찾을 수 없습니다.")
    contents: list[str] = []
    if selected:
        path = (directory / selected).resolve()
        if path.parent != directory.resolve():
            raise HTTPException(status_code=400, detail="로그 경로가 올바르지 않습니다.")
        file_text = path.read_text(encoding="utf-8", errors="replace")
        all_lines = file_text.splitlines()
        contents = all_lines[-300:]
    return {"files": filenames, "selected": selected, "lines": contents}
