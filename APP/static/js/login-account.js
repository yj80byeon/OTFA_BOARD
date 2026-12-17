// 로그인 전 계정 찾기, 가입, 이메일 인증, 비밀번호 재설정을 처리합니다.
(() => {
  const message = document.querySelector('#account-message');

  async function submitJson(endpoint, form, successMessage) {
    message.textContent = '';
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.detail || '요청을 처리할 수 없습니다.');
      }
      result.message = result.message || successMessage;
      return result;
    } catch (error) {
      throw new Error(error.message || '요청에 실패했습니다.');
    }
  }

  const forgotIdForm = document.querySelector('#forgot-id-form');
  if (forgotIdForm) {
    forgotIdForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await submitJson('/login/api/forgot-id', forgotIdForm, '');
        const ids = result.user_ids;
        message.textContent = ids.length
          ? `확인된 아이디: ${ids.join(', ')}`
          : '입력한 이름과 부서에 해당하는 계정을 찾을 수 없습니다.';
      } catch (error) {
        message.textContent = error.message;
      }
    });
  }

  const resetRequestForm = document.querySelector('#reset-request-form');
  if (resetRequestForm) {
    resetRequestForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await submitJson(
          '/login/api/password-reset/request',
          resetRequestForm,
          '입력한 이메일 계정으로 인증 코드를 발송했습니다.',
        );
        message.textContent = result.message;
        resetCompleteForm.hidden = false;
        resetCompleteForm.querySelector('[name="code"]').focus();
      } catch (error) {
        message.textContent = error.message;
      }
    });
  }

  const resetCompleteForm = document.querySelector('#reset-complete-form');
  if (resetCompleteForm) {
    resetCompleteForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const requestData = Object.fromEntries(
        new FormData(resetCompleteForm).entries(),
      );
      Object.assign(
        requestData,
        Object.fromEntries(new FormData(resetRequestForm).entries()),
      );
      message.textContent = '';
      try {
        const response = await fetch('/login/api/password-reset/complete', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestData),
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.detail || '요청을 처리할 수 없습니다.');
        }
        message.textContent = result.message;
        resetCompleteForm.reset();
      } catch (error) {
        message.textContent = error.message || '요청에 실패했습니다.';
      }
    });
  }

  const signupForm = document.querySelector('#signup-form');
  if (signupForm) {
    signupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await submitJson(
          '/login/api/register',
          signupForm,
          '가입이 완료되었습니다. 아이디와 비밀번호로 로그인해 주세요.',
        );
        message.textContent = result.message;
        signupForm.reset();
      } catch (error) {
        message.textContent = error.message;
      }
    });
  }

  const verifyEmailForm = document.querySelector('#verify-email-form');
  if (verifyEmailForm) {
    const resendButton = document.querySelector('#resend-email-code');
    resendButton.addEventListener('click', async () => {
      try {
        const requestData = Object.fromEntries(
          new FormData(verifyEmailForm).entries(),
        );
        requestData.code = '';
        const response = await fetch('/login/api/email/verification/request', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestData),
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.detail || '요청을 처리할 수 없습니다.');
        }
        message.textContent = result.message;
      } catch (error) {
        message.textContent = error.message || '요청에 실패했습니다.';
      }
    });
    verifyEmailForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await submitJson(
          '/login/api/email/verify',
          verifyEmailForm,
          '이메일 인증이 완료되었습니다. 로그인해 주세요.',
        );
        message.textContent = result.message;
        verifyEmailForm.reset();
      } catch (error) {
        message.textContent = error.message;
      }
    });
  }
})();
