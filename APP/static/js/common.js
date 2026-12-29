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

  // ---------- 사이드바 대분류(메뉴 그룹) 전환 선택 ----------
  // 대분류 제목을 누르면: 열려 있던 다른 대분류는 접고, 이 대분류만 슬라이딩으로
  // 펼치면서 해당 대분류의 첫 페이지로 이동합니다. 제목 자체는 첫 페이지 링크이므로
  // JavaScript가 없으면 그대로 페이지가 이동합니다.
  // 열림 상태는 현재 페이지 활성 메뉴가 결정합니다 — base.html이 첫 페인트 전에
  // 루트 속성(data-sidebar-open-groups)에 채우고, 별도 저장소는 쓰지 않습니다.
  const sidebarGroups = document.querySelectorAll('.sidebar-group');
  if (sidebarGroups.length) {
    const groupRoot = document.documentElement;
    const slideMs = 300; // CSS 슬라이딩 전환(.28s)과 맞춘 대기 시간
    let navTimer = 0;

    // 동작 줄이기를 설정한 사용자에게는 애니메이션 없이 바로 이동합니다.
    const reduceMotion =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 현재 열린 그룹 목록(루트 속성을 기준으로 읽습니다)
    function openGroupList() {
      return (groupRoot.getAttribute('data-sidebar-open-groups') || '')
        .split(/\s+/)
        .filter(Boolean);
    }

    function setOpenGroupList(openGroups) {
      if (openGroups.length) {
        groupRoot.setAttribute('data-sidebar-open-groups', openGroups.join(' '));
      } else {
        groupRoot.removeAttribute('data-sidebar-open-groups');
      }
    }

    // 열림 상태를 제목 링크의 aria-expanded에 반영합니다.
    function syncGroupAria() {
      const open = openGroupList();
      for (const group of sidebarGroups) {
        const toggle = group.querySelector('.sidebar-group-toggle');
        if (toggle) {
          toggle.setAttribute(
            'aria-expanded',
            String(open.includes(group.dataset.group)),
          );
        }
      }
    }
    syncGroupAria();

    for (const group of sidebarGroups) {
      const toggle = group.querySelector('.sidebar-group-toggle');
      if (!toggle) {
        continue;
      }
      const key = group.dataset.group;
      toggle.addEventListener('click', function selectGroup(event) {
        // 수정 키 클릭은 브라우저 기본 동작(새 탭 등)에 양보합니다.
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();

        const firstLink = group.querySelector('.sidebar-group-list a');
        const firstHref = firstLink ? firstLink.getAttribute('href') : '';
        const wasOpen = openGroupList().includes(key);
        const onFirstPage =
          Boolean(firstHref) && window.location.pathname === firstHref;

        if (!wasOpen) {
          // 다른 대분류는 접고 이 대분류만 펼칩니다(슬라이딩).
          setOpenGroupList([key]);
          syncGroupAria();
          if (!onFirstPage && firstHref) {
            // 슬라이딩이 끝난 뒤 첫 페이지로 이동합니다.
            window.clearTimeout(navTimer);
            navTimer = window.setTimeout(function goFirstPage() {
              window.location.assign(firstHref);
            }, reduceMotion ? 0 : slideMs);
          }
        } else if (!onFirstPage && firstHref) {
          // 이미 열려 있는 대분류: 첫 페이지로 바로 이동합니다.
          window.location.assign(firstHref);
        }
        // 이미 열려 있고 이미 첫 페이지면 할 일이 없습니다.
      });
    }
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

  // 개인/관리자 보기 모드 스위치(관리자 이상에게만 상단바에 렌더 — #vm-switch).
  // 세그먼트 클릭 → 세션에 모드 저장 → 페이지 리로드: 메뉴·조회 리스트가
  // 함께 바뀝니다(기본=개인). 현재 모드와 같은 세그먼트는 무시합니다.
  const vmSwitch = document.getElementById('vm-switch');
  if (vmSwitch) {
    vmSwitch.addEventListener('click', async function onVmSwitchClick(event) {
      const button = event.target.closest('.vm-opt');
      if (!button || button.disabled) {
        return;
      }
      const mode = button.dataset.vmMode || '';
      if (mode !== 'personal' && mode !== 'admin') {
        return;
      }
      if (mode === (document.body.dataset.viewMode || 'personal')) {
        return; // 이미 활성인 모드: 변경할 게 없습니다.
      }
      // 요청 중 중복 클릭을 막기 위해 모든 세그먼트를 임시 비활성화합니다.
      const options = vmSwitch.querySelectorAll('.vm-opt');
      options.forEach(function disableOption(option) {
        option.disabled = true;
      });
      try {
        await window.requestJson('/login/api/view-mode', {
          method: 'POST',
          body: JSON.stringify({ mode: mode }),
        });
      } catch (error) {
        window.showToast(error.message, true);
        options.forEach(function enableOption(option) {
          option.disabled = false;
        });
        return;
      }
      // 개인 모드로 전환할 때 관리자 전용 페이지(파일/로그/대시보드/기준정보/
      // 사용자)에 있다면 메뉴가 숨겨지므로 항상 보이는 부서과제 화면으로 갑니다.
      const adminOnlyPrefixes = ['/files/', '/log/', '/dashboard/', '/tool_kit/', '/user/'];
      const path = window.location.pathname;
      const leavingAdminPage =
        mode === 'personal' &&
        adminOnlyPrefixes.some(function isAdminPrefix(prefix) {
          return path.startsWith(prefix);
        });
      if (leavingAdminPage) {
        window.location.assign('/task_manager/dept');
        return;
      }
      window.location.reload();
    });
  }
})();
