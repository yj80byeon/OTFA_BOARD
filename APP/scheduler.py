"""Uvicorn으로 FastAPI 웹 서버를 실행하는 시작 파일입니다."""

import uvicorn

from config import Config


def main() -> None:
    # Config에서 호스트와 포트를 읽어 서버를 시작합니다.
    # 개발 중 자동 재시작이 필요하면 reload=True로 바꿀 수 있습니다.
    uvicorn.run(
        "APP.app:app",
        host=Config.APP_HOST,
        port=Config.APP_PORT,
        reload=False,
    )


if __name__ == "__main__":
    main()
