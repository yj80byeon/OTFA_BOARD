try {
  if (window.sessionStorage.getItem('app-sidebar-collapsed') === 'true') {
    document.documentElement.classList.add('sidebar-collapsed');
  }
} catch (error) {
  document.documentElement.dataset.sidebarStateReadError = 'true';
}
