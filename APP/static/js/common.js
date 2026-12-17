// 모든 화면에서 함께 사용하는 요청, 안내 메시지, 로그아웃 기능입니다.
(() => {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  let csrfToken = '';

  // 서버가 HTML에 넣어 준 토큰을 읽습니다.
  if (csrfMeta) {
    csrfToken = csrfMeta.content || '';
  }

  async function requestJson(url, options = {}) {
    // fetch()에 전달할 요청 헤더를 만듭니다.
    const headers = new Headers(options.headers || {});
    const method = options.method || 'GET';

    // JSON 본문을 보내는 경우 서버에 JSON이라고 알려 줍니다.
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    // 데이터를 바꾸는 요청에는 CSRF 토큰을 붙입니다.
    if (method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
      headers.set('X-CSRF-Token', csrfToken);
    }

    const requestOptions = {
      method,
      headers,
      credentials: 'same-origin',
    };

    // body가 없을 수도 있으므로 값이 있을 때만 요청 설정에 추가합니다.
    if (options.body) {
      requestOptions.body = options.body;
    }

    // 브라우저가 서버에 요청하고 응답이 올 때까지 기다립니다.
    const response = await fetch(url, requestOptions);
    let responseBody = {};

    // JSON 응답을 읽습니다. 응답 본문이 비어 있거나 JSON이 아니면 빈 사전을 씁니다.
    try {
      responseBody = await response.json();
    } catch (error) {
      responseBody = {};
    }

    // HTTP 상태 코드가 실패라면 서버가 보낸 오류 내용을 화면에 전달합니다.
    if (!response.ok) {
      const errorMessage =
        responseBody.detail || `요청에 실패했습니다 (${response.status}).`;
      const error = new Error(errorMessage);
      error.status = response.status;
      throw error;
    }

    return responseBody;
  }

  // 다른 화면 파일에서도 사용할 수 있도록 window에 공개합니다.
  window.requestJson = requestJson;

  function showToast(message, isError = false) {
    const toast = document.querySelector('#toast');
    if (!toast) {
      return;
    }

    toast.textContent = message;
    toast.classList.toggle('toast-error', isError);
    toast.classList.add('toast-visible');

    // 이전 타이머가 남아 있으면 지우고, 3.2초 뒤 안내 문구를 숨깁니다.
    window.clearTimeout(window.toastTimeout);
    window.toastTimeout = window.setTimeout(function hideToast() {
      toast.classList.remove('toast-visible');
    }, 3200);
  }

  window.showToast = showToast;

  const appShell = document.querySelector('.app-shell');
  const sidebarToggle = document.querySelector('#sidebar-toggle');
  if (appShell && sidebarToggle) {
    const sidebarStateKey = 'app-sidebar-collapsed';
    const root = document.documentElement;

    function updateSidebarState(isCollapsed) {
      root.classList.toggle('sidebar-collapsed', isCollapsed);
      sidebarToggle.classList.toggle('mini', isCollapsed);
      const label = isCollapsed ? '사이드바 넓게 펼치기' : '사이드바 좁게 접기';
      sidebarToggle.setAttribute('aria-expanded', String(!isCollapsed));
      sidebarToggle.setAttribute('aria-label', label);
      sidebarToggle.title = label;
    }

    const isCollapsed = root.classList.contains('sidebar-collapsed');
    if (root.dataset.sidebarStateReadError === 'true') {
      delete root.dataset.sidebarStateReadError;
      window.showToast('사이드바 표시 상태를 불러오지 못했습니다.', true);
    }
    updateSidebarState(isCollapsed);

    sidebarToggle.addEventListener('click', function toggleSidebar() {
      const nextState = !root.classList.contains('sidebar-collapsed');
      updateSidebarState(nextState);
      try {
        window.sessionStorage.setItem(sidebarStateKey, String(nextState));
      } catch (error) {
        window.showToast('사이드바 표시 상태를 저장하지 못했습니다.', true);
      }
    });
  }

  // 로그아웃 버튼이 있는 화면에서만 클릭 동작을 등록합니다.
  const logoutButton = document.querySelector('#logout-button');
  if (logoutButton) {
    logoutButton.addEventListener('click', async function logout() {
      try {
        await window.requestJson('/login/api/logout', { method: 'POST' });
        window.location.assign('/login/');
      } catch (error) {
        window.showToast(error.message, true);
      }
    });
  }
})();
