// 로그인 페이지에서 계정 생성 또는 로그인을 처리합니다.
(() => {
  const form = document.querySelector('#login-form');
  const errorMessage = document.querySelector('#login-error');
  const firstSetupIsNeeded = document.body.dataset.needsSetup === 'true';
  const rememberDays = Number.parseInt(
    document.body.dataset.idRememberDays || '0',
    10,
  );
  const rememberedIdKey = 'scheduler.remembered_user_id';
  const userIdInput = form.elements.user_id;

  if (!firstSetupIsNeeded && rememberDays > 0) {
    try {
      const savedValue = window.localStorage.getItem(rememberedIdKey);
      if (savedValue) {
        const saved = JSON.parse(savedValue);
        if (
          typeof saved.userId === 'string' &&
          saved.userId &&
          Number.isFinite(saved.expiresAt) &&
          saved.expiresAt > Date.now()
        ) {
          userIdInput.value = saved.userId;
        } else {
          window.localStorage.removeItem(rememberedIdKey);
        }
      }
    } catch (error) {
      console.warn('저장된 아이디를 불러오지 못했습니다.', error);
    }
  }

  function rememberUserId(userId) {
    try {
      if (rememberDays <= 0) {
        window.localStorage.removeItem(rememberedIdKey);
        return;
      }
      window.localStorage.setItem(
        rememberedIdKey,
        JSON.stringify({
          userId,
          expiresAt: Date.now() + rememberDays * 24 * 60 * 60 * 1000,
        }),
      );
    } catch (error) {
      console.warn('아이디를 기억하지 못했습니다.', error);
    }
  }

  form.addEventListener('submit', async function submitLoginForm(event) {
    // 브라우저의 기본 폼 전송 대신 JSON API를 호출합니다.
    event.preventDefault();
    errorMessage.textContent = '';

    // 입력칸의 이름과 값을 하나씩 모아 전송할 사전을 만듭니다.
    const formData = new FormData(form);
    const requestData = {};
    for (const [fieldName, fieldValue] of formData.entries()) {
      requestData[fieldName] = fieldValue;
    }

    let endpoint = '/login/api/login';
    if (firstSetupIsNeeded) {
      endpoint = '/login/api/setup';
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestData),
      });

      const result = await response.json();
      if (!response.ok) {
        const message = result.detail || '로그인할 수 없습니다.';
        throw new Error(message);
      }

      rememberUserId(requestData.user_id);
      // 로그인이 끝나면 Home(부서과제 관리) 화면으로 이동합니다.
      window.location.assign('/task_manager/dept');
    } catch (error) {
      errorMessage.textContent = error.message || '요청에 실패했습니다.';
    }
  });
})();
