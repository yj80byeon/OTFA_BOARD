try {
  if (window.sessionStorage.getItem('app-sidebar-collapsed') === 'true') {
    document.documentElement.classList.add('sidebar-collapsed');
  }
  // 대분류(메뉴 그룹) 열림 상태는 더 이상 따로 저장하지 않습니다.
  // 현재 페이지의 활성 메뉴가 결정하며, base.html이 첫 페인트 전에 루트
  // 속성(data-sidebar-open-groups)에 채워 넣습니다. 구버전의 저장 키만 정리합니다.
  window.sessionStorage.removeItem('app-sidebar-groups');
} catch (error) {
  document.documentElement.dataset.sidebarStateReadError = 'true';
}
