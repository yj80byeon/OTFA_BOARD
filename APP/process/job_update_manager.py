"""작업 목록이 바뀌었을 때 연결된 브라우저에 알립니다."""

import asyncio
from typing import Any

from fastapi import WebSocket


class JobUpdateManager:
    """웹소켓 연결별 알림 큐를 관리합니다."""

    def __init__(self):
        self._subscribers: dict[
            WebSocket,
            tuple[str, str, asyncio.Queue[dict[str, Any]]],
        ] = {}

    def subscribe(
        self, websocket: WebSocket, user: dict[str, str]
    ) -> asyncio.Queue[dict[str, Any]]:
        """웹소켓과 사용 권한을 등록하고 접속 시 목록 동기화를 요청합니다."""
        message_queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=1)
        subscriber = (user["id"], user["level"], message_queue)
        self._subscribers[websocket] = subscriber
        message_queue.put_nowait({"type": "jobs_refresh"})
        return message_queue

    def unsubscribe(self, websocket: WebSocket) -> None:
        """연결이 끝난 웹소켓을 구독 목록에서 제거합니다."""
        self._subscribers.pop(websocket, None)

    def notify_job_changed(
        self, job_id: str, owner_id: str, deleted: bool = False
    ) -> None:
        """작업을 볼 권한이 있는 구독자에게 해당 작업의 ID만 보냅니다."""
        action = "deleted" if deleted else "updated"
        for user_id, level, message_queue in list(self._subscribers.values()):
            is_admin = level in {"super", "admin"}
            is_owner = user_id == owner_id
            if is_admin or is_owner:
                self._put_job_change(message_queue, job_id, action)

    @staticmethod
    def _put_job_change(
        message_queue: asyncio.Queue[dict[str, Any]],
        job_id: str,
        action: str,
    ) -> None:
        """느린 브라우저에서도 여러 작업의 최신 변경 내역을 보존합니다."""
        changes = {}
        if message_queue.full():
            try:
                previous_message = message_queue.get_nowait()
            except asyncio.QueueEmpty:
                previous_message = {}

            if previous_message.get("type") == "jobs_refresh":
                # 전체 목록을 다시 받는 알림 하나로 대기 중 변경을 모두 반영할 수 있습니다.
                message_queue.put_nowait(previous_message)
                return

            previous_changes = previous_message.get("changes", {})
            if isinstance(previous_changes, dict):
                changes.update(previous_changes)

        changes[job_id] = action
        message_queue.put_nowait(
            {"type": "jobs_changed", "changes": changes}
        )
