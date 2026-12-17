// 로그인 및 계정 도움말 화면 사이에서 폼 영역만 슬라이드 전환합니다.
(() => {
  const panel = document.querySelector('[data-slide-panel]');
  if (!panel) {
    return;
  }

  const transitionKey = 'scheduler.login_transition';
  let enteringDirection = '';
  try {
    enteringDirection = window.sessionStorage.getItem(transitionKey) || '';
    window.sessionStorage.removeItem(transitionKey);
  } catch (error) {
    console.warn('화면 전환 정보를 읽지 못했습니다.', error);
  }

  if (enteringDirection === 'forward' || enteringDirection === 'backward') {
    panel.classList.add(`is-entering-${enteringDirection}`);
  }

  document.querySelectorAll('a[href^="/login/"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        link.target === '_blank' ||
        panel.dataset.leaving === 'true'
      ) {
        return;
      }

      const destination = new URL(link.href, window.location.href);
      if (
        destination.origin !== window.location.origin ||
        !destination.pathname.startsWith('/login/') ||
        destination.pathname === window.location.pathname
      ) {
        return;
      }

      event.preventDefault();
      const direction =
        destination.pathname === '/login/' ? 'backward' : 'forward';
      panel.dataset.leaving = 'true';
      try {
        window.sessionStorage.setItem(transitionKey, direction);
      } catch (error) {
        console.warn('화면 전환 정보를 저장하지 못했습니다.', error);
      }
      panel.classList.add(`is-leaving-${direction}`);

      const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : 180;
      window.setTimeout(() => {
        window.location.assign(destination.href);
      }, delay);
    });
  });
})();
