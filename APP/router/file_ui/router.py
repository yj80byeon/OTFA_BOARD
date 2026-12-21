"""USER_FILE의 Python 작업 파일 관리 화면과 API를 처리합니다."""

import os
import tempfile
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse


from config import Config
from APP.process.session_manager import require_csrf
from APP.router.file_ui.param import *

router = APIRouter(prefix=prefix, tags=["file-management"])



def _admin_user(request: Request) -> dict[str, str]:
    """파일 관리 권한이 있는 로그인 사용자를 반환합니다."""
    user = request.app.state.sessions.current_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요합니다.")
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    return user


def _validate_filename(filename: str) -> None:
    """USER_FILE 바로 아래에 저장할 안전한 Python 파일 이름인지 확인합니다."""
    invalid_characters = set('<>:"|?*')
    stem = filename[:-3] if filename.endswith(".py") else ""
    reserved_names = {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{number}" for number in range(1, 10)),
        *(f"LPT{number}" for number in range(1, 10)),
    }
    if (
        not stem
        or len(filename) > 128
        or filename != filename.strip()
        or "/" in filename
        or "\\" in filename
        or any(ord(character) < 32 or character in invalid_characters for character in filename)
        or stem.endswith((".", " "))
        or stem.split(".", 1)[0].upper() in reserved_names
    ):
        raise HTTPException(
            status_code=400,
            detail="파일 이름은 경로 구분자 없이 올바른 .py 이름으로 입력해 주세요.",
        )


def _validate_python_source(filename: str, code: str) -> None:
    """코드를 실행하지 않고 Python 문법만 컴파일 단계에서 검사합니다."""
    _validate_filename(filename)
    try:
        compile(code, filename, "exec")
    except SyntaxError as error:
        location = filename
        if error.lineno is not None:
            location = f"{location}:{error.lineno}"
            if error.offset is not None:
                location = f"{location}:{error.offset}"
        raise HTTPException(
            status_code=400,
            detail=f"{location}: {error.msg}",
        ) from error
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=f"{filename}: {error}",
        ) from error


def _save_new_script(filename: str, code: str) -> Path:
    """문법 검사를 통과한 새 Python 파일을 기존 파일을 덮어쓰지 않고 저장합니다."""
    _validate_python_source(filename, code)
    root = Config.DIR_USER_FILE.resolve()
    root.mkdir(parents=True, exist_ok=True)
    path = root / filename
    if path.parent.resolve() != root:
        raise HTTPException(status_code=400, detail="파일 경로가 올바르지 않습니다.")
    if path.exists() or path.is_symlink():
        raise HTTPException(status_code=409, detail="같은 이름의 파일이 이미 있습니다.")
    try:
        with path.open("x", encoding="utf-8", newline="\n") as script_file:
            script_file.write(code)
    except FileExistsError as error:
        raise HTTPException(
            status_code=409,
            detail="같은 이름의 파일이 이미 있습니다.",
        ) from error
    return path


def _update_script_file(current_filename: str, filename: str, code: str) -> Path:
    """기존 스크립트를 수정하거나 이름을 바꾸며 다른 파일은 덮어쓰지 않습니다."""
    _validate_filename(current_filename)
    _validate_python_source(filename, code)
    root = Config.DIR_USER_FILE.resolve()
    current_path = root / current_filename
    if current_path.is_symlink():
        raise HTTPException(status_code=400, detail="심볼릭 링크는 편집할 수 없습니다.")
    try:
        current_path = current_path.resolve(strict=True)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.") from error
    if current_path.parent != root or not current_path.is_file():
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")

    target_path = root / filename
    if target_path.parent.resolve() != root:
        raise HTTPException(status_code=400, detail="파일 경로가 올바르지 않습니다.")
    renaming = filename != current_filename
    if renaming and (target_path.exists() or target_path.is_symlink()):
        raise HTTPException(status_code=409, detail="같은 이름의 파일이 이미 있습니다.")

    descriptor, temporary_name = tempfile.mkstemp(
        dir=root,
        prefix=".script-",
        suffix=".tmp",
    )
    temporary_path = Path(temporary_name)
    target_reserved = False
    try:
        with os.fdopen(
            descriptor,
            mode="w",
            encoding="utf-8",
            newline="\n",
        ) as temporary_file:
            temporary_file.write(code)

        if not renaming:
            os.replace(temporary_path, current_path)
            return current_path

        try:
            with target_path.open("x", encoding="utf-8", newline="\n"):
                pass
        except FileExistsError as error:
            raise HTTPException(
                status_code=409,
                detail="같은 이름의 파일이 이미 있습니다.",
            ) from error
        target_reserved = True
        os.replace(temporary_path, target_path)
        target_reserved = False
        current_path.unlink()
        return target_path
    finally:
        if target_reserved and target_path.exists():
            target_path.unlink()
        if temporary_path.exists():
            temporary_path.unlink()


@router.get("")
@router.get("/")
async def file_manager_home(request: Request):
    """파일 관리 주소의 기본 경로를 파일 관리 화면으로 보냅니다."""
    if request.app.state.sessions.current_user(request) is None:
        return RedirectResponse("/login/", status_code=303)
    return RedirectResponse("/files/file_manage", status_code=303)


@router.get("/file_manage")
async def files_page(request: Request):
    user = request.app.state.sessions.current_user(request)
    if user is None:
        return RedirectResponse("/login/", status_code=303)
    if user["level"] not in {"super", "admin"}:
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다.")
    request.app.state.logger.session_msg(user["id"], "접속", "파일관리")
    return request.app.state.templates.TemplateResponse(
        request=request,
        name="file_ui/file_manage.html",
        context={"request": request, "user": user},
    )


@router.get("/api/scripts")
async def list_user_scripts(request: Request):
    """관리자에게 USER_FILE의 실행 가능한 Python 파일 목록을 반환합니다."""
    _admin_user(request)
    return {"scripts": request.app.state.scheduler.available_scripts()}


@router.get("/api/scripts/{filename}")
async def read_user_script(filename: str, request: Request):
    """선택한 USER_FILE Python 파일을 UTF-8 텍스트로 반환합니다."""
    _admin_user(request)
    _validate_filename(filename)
    try:
        path = request.app.state.scheduler.resolve_script(filename)
        code = path.read_text(encoding="utf-8")
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.") from error
    except UnicodeDecodeError as error:
        raise HTTPException(
            status_code=400,
            detail="파일이 UTF-8 텍스트가 아닙니다.",
        ) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return {"filename": filename, "code": code}


@router.post("/api/scripts/validate")
async def validate_user_script(payload: ScriptInput, request: Request):
    """제출된 코드의 Python 문법만 검사하며 실행하지 않습니다."""
    _admin_user(request)
    require_csrf(request)
    _validate_python_source(payload.filename, payload.code)
    return {"valid": True}


@router.post("/api/scripts")
async def create_user_script(payload: ScriptInput, request: Request):
    """새 작업 파일을 문법 검사한 뒤 USER_FILE에 저장합니다."""
    _admin_user(request)
    require_csrf(request)
    path = _save_new_script(payload.filename, payload.code)
    return {"ok": True, "filename": path.name}


@router.put("/api/scripts/{current_filename}")
async def update_user_script(
    current_filename: str, payload: ScriptInput, request: Request
):
    """기존 작업 파일의 코드를 저장하고 필요하면 파일 이름도 변경합니다."""
    _admin_user(request)
    require_csrf(request)
    path = _update_script_file(current_filename, payload.filename, payload.code)
    return {"ok": True, "filename": path.name}
