"""프로젝트 폴더에서 python run.py로 서버를 시작합니다."""

# 실제 실행 코드는 APP/scheduler.py의 main 함수에 있습니다.
from APP.scheduler import main


if __name__ == "__main__":
    # 이 파일을 직접 실행했을 때만 서버를 켭니다.
    main()
