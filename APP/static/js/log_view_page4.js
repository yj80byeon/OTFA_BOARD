// 선택한 날짜와 종류에 해당하는 로그를 서버에서 받아 표시합니다.
(() => {
  const category = document.querySelector('#log-category');
  const dateSelect = document.querySelector('#log-date');
  const filterInput = document.querySelector('#log-filter');
  const clearFilterButton = document.querySelector('#clear-log-filter');
  const output = document.querySelector('#log-output');
  let logLines = [];

  function renderLogs() {
    const filter = filterInput.value.trim().toLowerCase();
    const matchingLines = logLines.filter((line) =>
      line.toLowerCase().includes(filter),
    );

    if (matchingLines.length > 0) {
      output.textContent = matchingLines.join('\n');
    } else if (logLines.length > 0) {
      output.textContent = '입력한 텍스트가 포함된 로그가 없습니다.';
    } else {
      output.textContent = '기록된 로그가 없습니다.';
    }
  }

  async function loadLogs() {
    output.textContent = '로그를 불러오는 중입니다.';
    try {
      // URL 쿼리 문자열에 로그 종류와 날짜를 넣어 서버에 전달합니다.
      const query = new URLSearchParams({ category: category.value });
      if (dateSelect.value) {
        query.set('date', dateSelect.value);
      }

      const result = await window.requestJson(`/log/api/logs?${query}`);
      let selected = '';
      if (result.selected) {
        selected = result.selected.replace(/\.txt$/, '');
      }

      // 서버가 돌려준 날짜 목록으로 선택 상자를 다시 만듭니다.
      dateSelect.replaceChildren();
      const latest = document.createElement('option');
      latest.value = '';
      latest.textContent = '최근 날짜';
      dateSelect.append(latest);
      for (const filename of result.files) {
        const option = document.createElement('option');
        option.value = filename.replace(/\.txt$/, '');
        option.textContent = option.value;
        dateSelect.append(option);
      }
      dateSelect.value = selected;

      logLines = result.lines;
      renderLogs();
    } catch (error) {
      output.textContent = error.message;
    }
  }

  document.querySelector('#load-logs').addEventListener('click', loadLogs);
  filterInput.addEventListener('input', renderLogs);
  clearFilterButton.addEventListener('click', () => {
    filterInput.value = '';
    renderLogs();
    filterInput.focus();
  });
  category.addEventListener('change', () => {
    // 로그 종류가 바뀌면 이전 종류에서 고른 날짜를 초기화합니다.
    dateSelect.value = '';
    loadLogs();
  });
  loadLogs();
})();