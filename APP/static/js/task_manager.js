// 부서/개인 과제 관리 화면 스크립트입니다.
// 두 화면(task_dept / task_indi)이 이 파일 하나를 공유하며,
// 본문 루트의 data-table 속성으로 어떤 테이블인지 구분합니다.
(() => {
  "use strict";

  const root = document.querySelector(".task-manager");
  if (!root) {
    return;
  }

  // ---------- 화면 설정 ----------
  const TABLE = root.dataset.table; // "task_dept" 또는 "task_indi"
  const TABLE_TITLE = root.dataset.title || "과제";
  const API_BASE = `/task_manager/api/${TABLE}`;

  // 표에 보여줄 컬럼(사용자 지정 순서/제목, 전체 편집은 모달에서).
  const TABLE_COLUMNS = [
    { key: "eff_level1", label: "대분류" },
    { key: "eff_level2", label: "중분류" },
    { key: "eff_level3", label: "소분류" },
    { key: "priority", label: "중요도" },
    { key: "status", label: "상태" },
    { key: "subject", label: "과제제목", align: "left" },
    { key: "owner", label: "담당자" },
    { key: "co-worker", label: "협력자" },
    { key: "progress", label: "진척률" },
  ];

  // 필터 검색 대상 컬럼(키워드 검색 체크박스)
  // 대분류/중분류/소분류, 상태, 과제제목, 담당자로 검색합니다.
  // 상태는 한글 라벨(예: "진행중") 또는 코드 값으로,
  // 담당자는 표에 보이는 이름 또는 저장된 id로 검색됩니다.
  // 담당자 컬럼 키: 부서 과제는 dept_owner, 개인 과제는 owner를 씁니다.
  const OWNER_FIELD_KEY = TABLE === "task_dept" ? "dept_owner" : "owner";
  const SEARCH_FIELDS = [
    { key: "eff_level1", label: "대분류" },
    { key: "eff_level2", label: "중분류" },
    { key: "eff_level3", label: "소분류" },
    { key: "status", label: "상태" },
    { key: "subject", label: "과제제목" },
    { key: OWNER_FIELD_KEY, label: "담당자" },
  ];

  // 추가/수정 모달 폼: 입력 필드 정의(값 채우기/수집에 쓰이는 키와 속성)
  // 위젯: select=옵션 채움, radio=세로 라디오 목록,
  //       usetool=옵션 라디오+"기타" 선택 자유 입력창(상시 표시, 평시 disabled),
  //       owner/coworker=이름 표시·id 저장, effbox=효과파악 소분류 체크박스 상자
  // 참고: 모달에 없는 키는 저장 시 본문에 포함되지 않아 기존 DB 값이 보존됩니다.
  const FORM_FIELDS = {
    line: { label: "라인", widget: "select" },
    sdwt: { label: "분임조", widget: "select" },
    year: { label: "계획년도", placeholder: "2026" },
    cre_date: { label: "생성일자", type: "date", disabled: true },
    task_no: { label: "과제번호", required: true, readonly: true },
    subject: { label: "과제 제목", required: true },
    owner: { label: "과제 담당자", widget: "owner", disabled: true },
    "co-worker": { label: "공동 작업자(선택)", widget: "coworker" },
    error_define: { label: "과제설명/문제점확인", type: "textarea" },
    howto: { label: "해결방법(아이디어)", type: "textarea" },
    priority: { label: "우선순위", required: true, widget: "radio", optionsKey: "priority" },
    // 추가 모드 기본 선택: 과제상태 "시작전"(ready)
    status: { label: "과제상태", widget: "radio", optionsKey: "status", default: "notset" },
    use_tool: { label: "사용도구", widget: "usetool", optionsKey: "use_tool" },
    eff_level3: { label: "효과파악 선택",  required: true, widget: "effbox" },
  };

  // 값 채우기/수집을 필드별로 따로 처리하는 키(옵션/이름/복수선택/라디오 등 특수 위젯)
  const SPECIAL_FIELD_KEYS = new Set([
    "owner",
    "co-worker",
    "use_tool",
    "line",
    "sdwt",
    "priority",
    "status",
    "eff_level3",
  ]);

  // 페이지 네비게이션에 표시할 최대 페이지 번호 개수
  const PAGE_WINDOW = 5;

  // ---------- DOM 참조 ----------
  const addButton = document.getElementById("tm-add");
  const deleteButton = document.getElementById("tm-delete");
  const saveButton = document.getElementById("tm-save");
  const cancelButton = document.getElementById("tm-cancel");
  const messageBox = document.getElementById("tm-message");
  const tableHead = document.getElementById("tm-table-head");
  const tableBody = document.getElementById("tm-table-body");
  const filterInput = document.getElementById("tm-filter-input");
  const filterClear = document.getElementById("tm-filter-clear");
  // 툴바 조직 필터/목표년도: 부서/개인 화면 모두 동일한 서식으로 설치되어 있다
  // (요소 없는 화면을 대비해 null 안전 처리는 유지)
  const lineFilterSelect = document.getElementById("tm-line-filter");
  const sdwtFilterSelect = document.getElementById("tm-sdwt-filter");
  const goalYearInput = document.getElementById("tm-goal-year");
  const goalYearSaveButton = document.getElementById("tm-goal-year-save");
  const goalYearGroup = document.getElementById("tm-goal-year-group");
  const goalYearValue = document.getElementById("tm-goal-year-value");
  const goalYearLabel = document.getElementById("tm-goal-year-label");
  const fieldOptions = document.getElementById("tm-field-options");
  const pageSizeSelect = document.getElementById("tm-page-size");
  const pageNumbers = document.getElementById("tm-page-numbers");
  const pageFirstButton = document.getElementById("tm-page-first");
  const pagePrevButton = document.getElementById("tm-page-prev");
  const pageNextButton = document.getElementById("tm-page-next");
  const pageLastButton = document.getElementById("tm-page-last");
  const formModal = document.getElementById("tm-form-modal");
  const form = document.getElementById("tm-form");
  const formTitle = document.getElementById("tm-form-title");
  const formFields = document.getElementById("tm-form-fields");
  const formCancelButton = document.getElementById("tm-form-cancel");

  // ---------- 상태 ----------
  let items = [];
  let mode = "view"; // "view" | "delete"
  let selectedNos = new Set();
  let filterKeywords = [];
  let filterLogic = "or";
  let filterFields = new Set(SEARCH_FIELDS.map((field) => field.key));
  let filterLine = ""; // 라인 필터(툴바 셀렉터, 페이지 진입 시 접속자 소속 기본값)
  let filterSdwt = ""; // 분임조 필터(선택된 라인의 하위 옵션만)
  let currentPage = 1;
  // 페이지별 행 수 초기값: 행 수 셀렉터의 선택값(HTML selected)을 읽습니다.
  // (셀렉터를 쓰지 않는 경우 대비 20 폴백)
  let pageSize = Number(pageSizeSelect && pageSizeSelect.value) || 20;
  let editingRowId = null; // null=추가, 숫자=수정
  let filterTimer = null;
  let selectedRowId = null; // 간트 차트 생성기에 세팅된 행(개인 화면)
  // 컬럼 정렬 상태: sortKey가 정해지면 단일 컬럼 정렬(sortDir asc/desc),
  // 빈 문자열이면 기본 순서(복합 정렬). 컬럼 제목 클릭으로 전환합니다.
  let sortKey = "";
  let sortDir = "asc";

  // 모달 옵션/위젯 상태
  let modalMeta = null; // modal_options 응답 캐시
  let modalMetaPromise = null;
  let effTree = []; // 효과파악 대/중/소분류 조합 목록
  let effTreePromise = null;
  let labelMaps = {}; // 코드->한글 표시 매핑(표 렌더링용)
  let ownerValue = ""; // 과제주인 id(화면에는 이름으로 표시)
  let coworkerIds = []; // 선택된 공동작업자 id 목록

  const userId = document.body.dataset.userId || "";
  const isAdmin = (document.body.dataset.userLevel || "") !== "general"
    && (document.body.dataset.userLevel || "") !== "";

  function canManage(row) {
    // 관리자거나 과제 주인만 수정/삭제 가능
    // (부서 과제는 과제주인 컬럼이 dept_owner입니다)
    return isAdmin
      || String(row.owner || "") === userId
      || String(row.dept_owner || "") === userId;
  }

  // ---------- 메시지 ----------
  function setMessage(text, isError = false) {
    messageBox.textContent = text;
    messageBox.dataset.state = isError ? "error" : "ok";
  }

  function clearMessage() {
    messageBox.textContent = "";
    delete messageBox.dataset.state;
  }


  // ---------- 모드 ----------
  function setMode(nextMode, message) {
    mode = nextMode;
    addButton.disabled = mode !== "view";
    deleteButton.disabled = mode !== "view";
    saveButton.disabled = mode === "view";
    cancelButton.disabled = mode === "view";
    setMessage(message || "");
  }

  // ---------- 필터 ----------
  function parseKeywords(text) {
    return String(text || "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }

  // 하나의 키워드가 선택된 컬럼 중 하나라도 포함하는지 확인합니다.
  // 코드 저장 컬럼(우선순위 등)은 한글 라벨로도 검색합니다.
  function keywordMatchesRow(keyword, row) {
    const lower = keyword.toLowerCase();
    for (const field of filterFields) {
      const raw = String(row[field] ?? "").toLowerCase();
      if (raw.includes(lower)) {
        return true;
      }
      const map = labelMaps[field];
      const label = map ? String(map[row[field] ?? ""] ?? "").toLowerCase() : "";
      if (label && label.includes(lower)) {
        return true;
      }
      // 담당자는 id로 저장되므로 화면에 보이는 이름으로도 검색합니다.
      if (field === "owner" || field === "dept_owner") {
        const names = (modalMeta && modalMeta.names) || {};
        const ownerName = String(names[row[field] ?? ""] || "").toLowerCase();
        if (ownerName && ownerName.includes(lower)) {
          return true;
        }
      }
    }
    return false;
  }

  // ---------- 표 정렬 ----------
  // 표가 리스트될 때 대분류 > 중분류 > 소분류 > 중요도 > 상태 > 진척률 순으로 정렬합니다.
  // (부서/개인 화면 동일 적용)
  // 중요도/상태는 옵션 정의 순서(상>중>하, 시작전>진행중>완료>보류>취소)를 따르고,
  // 진척률은 숫자 오름차순, 나머지 텍스트는 한글 사전순이며 빈 값은 항상 뒤로 보냅니다.
  const SORT_KEYS = [
    "eff_level1",
    "eff_level2",
    "eff_level3",
    "priority",
    "status",
    "progress",
  ];

  // 옵션 정의 순서로 순위 맵을 만듭니다(빈 값 placeholder는 제외).
  function sortRankMap(optionsKey) {
    const options = ((modalMeta && modalMeta.options) || {})[optionsKey] || [];
    const rank = new Map();
    let index = 0;
    for (const option of options) {
      if (!option.value) continue;
      rank.set(String(option.value), index++);
    }
    return rank;
  }

  function compareTaskText(a, b) {
    return String(a).localeCompare(String(b), "ko", { numeric: true });
  }

  // 한 컬럼 비교: 빈 값은 뒤로, 순위 맵이 있으면 순위 순, 진척률은 숫자, 그 외는 텍스트 순.
  function compareTaskColumn(a, b, key, rankMap) {
    const va = a[key] === null || a[key] === undefined ? "" : String(a[key]);
    const vb = b[key] === null || b[key] === undefined ? "" : String(b[key]);
    if (!va && !vb) return 0;
    if (!va) return 1;
    if (!vb) return -1;
    if (rankMap) {
      const ra = rankMap.has(va) ? rankMap.get(va) : Number.MAX_SAFE_INTEGER;
      const rb = rankMap.has(vb) ? rankMap.get(vb) : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return compareTaskText(va, vb); // 순위 밖 값은 텍스트로 보조 정렬
    }
    if (key === "progress") {
      const na = Number.parseFloat(va);
      const nb = Number.parseFloat(vb);
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    }
    return compareTaskText(va, vb);
  }

  // 정렬마다 순위 맵을 한 번만 만들어 비교 함수를 반환합니다.
  function makeTaskRowComparator() {
    const rankMaps = {
      priority: sortRankMap("priority"),
      status: sortRankMap("status"),
    };
    return (a, b) => {
      for (const key of SORT_KEYS) {
        const result = compareTaskColumn(a, b, key, rankMaps[key] || null);
        if (result !== 0) return result;
      }
      return 0;
    };
  }

  // 컬럼 제목 클릭: 정렬 상태 3단계 전환 — 다른 컬럼이면 오름차순으로 시작,
  // 같은 컬럼이면 오름차순 -> 내림차순 -> 기본 순서(복합 정렬)로 되돌립니다.
  function cycleColumnSort(key) {
    if (sortKey !== key) {
      sortKey = key;
      sortDir = "asc";
    } else if (sortDir === "asc") {
      sortDir = "desc";
    } else {
      sortKey = "";
      sortDir = "asc";
    }
    currentPage = 1; // 정렬이 바뀌면 첫 페이지부터 봅니다.
    render();
  }

  // 활성 정렬 비교기: sortKey가 있으면 단일 컬럼 정렬(중요도/상태는 순위 순,
  // 진척률은 숫자, 빈 값은 오름/내림차순 모두 항상 뒤로), 없으면 기존 복합 정렬을 씁니다.
  function makeActiveRowComparator() {
    if (!sortKey) return makeTaskRowComparator();
    const rankMaps = {
      priority: sortRankMap("priority"),
      status: sortRankMap("status"),
    };
    const rankMap = rankMaps[sortKey] || null;
    const sign = sortDir === "desc" ? -1 : 1;
    return (a, b) => {
      const va = a[sortKey] === null || a[sortKey] === undefined ? "" : String(a[sortKey]);
      const vb = b[sortKey] === null || b[sortKey] === undefined ? "" : String(b[sortKey]);
      if (!va && !vb) return 0;
      if (!va) return 1; // 빈 값은 내림차순에서도 뒤로 보냅니다.
      if (!vb) return -1;
      return sign * compareTaskColumn(a, b, sortKey, rankMap);
    };
  }

  // 필터가 적용된 전체 목록(라인/분임조 셀렉터 + 키워드 OR/AND)
  function getVisibleItems() {
    let list = items;
    if (filterLine) {
      list = list.filter((row) => String(row.line ?? "") === filterLine);
    }
    if (filterSdwt) {
      list = list.filter((row) => String(row.sdwt ?? "") === filterSdwt);
    }
    if (filterKeywords.length > 0) {
      list = list.filter((row) => {
        const results = filterKeywords.map((keyword) => keywordMatchesRow(keyword, row));
        if (filterLogic === "and") {
          return results.every(Boolean);
        }
        return results.some(Boolean);
      });
    }
    // 정렬: 컬럼을 선택했으면 단일 컬럼 정렬(sortKey), 아니면 기본 순서
    // (대분류>중분류>소분류>중요도>상태>진척률 복합 정렬 — 부서/개인 화면 동일 적용)
    list = [...list].sort(makeActiveRowComparator());
    return list;
  }

  function applyFilter() {
    filterKeywords = parseKeywords(filterInput.value);
    filterClear.hidden = filterInput.value.trim() === "";
    currentPage = 1;
    render();
  }

  // ---------- 페이지네이션 ----------
  function getTotalPages() {
    return Math.max(1, Math.ceil(getVisibleItems().length / pageSize));
  }

  function clampCurrentPage() {
    const totalPages = getTotalPages();
    if (currentPage < 1) currentPage = 1;
    if (currentPage > totalPages) currentPage = totalPages;
  }

  function getCurrentPageItems() {
    clampCurrentPage();
    // 부서 화면: 페이저 내비게이션을 삭제해 전체 행을 보여줍니다
    // (개인 화면은 기존 페이지네이션 유지).
    if (deptTbody) return getVisibleItems();
    const start = (currentPage - 1) * pageSize;
    return getVisibleItems().slice(start, start + pageSize);
  }

  function getPageWindow() {
    const totalPages = getTotalPages();
    let start = Math.max(1, currentPage - Math.floor(PAGE_WINDOW / 2));
    let end = Math.min(totalPages, start + PAGE_WINDOW - 1);
    start = Math.max(1, end - PAGE_WINDOW + 1);
    return { start, end, totalPages };
  }

  function renderPager() {
    // 페이저 요소가 없는 화면(부서: 내비게이션 삭제됨)은 no-op
    if (!pageNumbers) return;
    const { start, end, totalPages } = getPageWindow();
    pageNumbers.replaceChildren();
    if (start > 1) {
      const prevEllipsis = document.createElement("span");
      prevEllipsis.className = "tm-pager-ellipsis";
      prevEllipsis.textContent = "…";
      prevEllipsis.setAttribute("aria-hidden", "true");
      pageNumbers.append(prevEllipsis);
    }
    for (let page = start; page <= end; page += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tm-pager-btn";
      button.textContent = String(page);
      if (page === currentPage) {
        button.classList.add("active");
        button.setAttribute("aria-current", "page");
      }
      button.addEventListener("click", () => goToPage(page));
      pageNumbers.append(button);
    }
    if (end < totalPages) {
      const nextEllipsis = document.createElement("span");
      nextEllipsis.className = "tm-pager-ellipsis";
      nextEllipsis.textContent = "…";
      nextEllipsis.setAttribute("aria-hidden", "true");
      pageNumbers.append(nextEllipsis);
    }
    pageFirstButton.disabled = currentPage === 1;
    pagePrevButton.disabled = currentPage === 1;
    pageNextButton.disabled = currentPage === totalPages;
    pageLastButton.disabled = currentPage === totalPages;
  }

  function goToPage(page) {
    const totalPages = getTotalPages();
    const target = Math.min(Math.max(1, page), totalPages);
    if (target === currentPage) return;
    currentPage = target;
    render();
  }

  // ---------- 표 렌더링 ----------

  // 라인/분임조 셀렉터가 "전체" 상태일 때 표 좌측에 덧붙일 컬럼.
  // (행 데이터는 각 행의 line/sdwt 필드에서 가져옵니다.)
  const LINE_SDWT_COLUMNS = [
    { key: "line", label: "라인" },
    { key: "sdwt", label: "분임조" },
  ];

  // 라인/분임조 컬럼 표시 여부:
  // - 셀렉터 중 하나라도 "전체"이면 표시 (행마다 소속 라인/분임조를 확인해야 하므로)
  // - 둘 다 특정 값으로 선택하면 미표시 (모든 행이 같은 값이라 볼 필요가 없으므로)
  // - 셀렉터가 없는 화면은 표시하지 않습니다.
  function showLineSdwtColumns() {
    if (!lineFilterSelect && !sdwtFilterSelect) return false;
    return filterLine === "" || filterSdwt === "";
  }

  function effectiveTableColumns() {
    return showLineSdwtColumns()
      ? [...LINE_SDWT_COLUMNS, ...TABLE_COLUMNS]
      : TABLE_COLUMNS;
  }



  function render() {
    clampCurrentPage();
    renderHead();
    renderBody();
    renderDeptBody(); // 부서 과제 전용 표: tbody가 없는 화면(개인)은 no-op
    applyDeptColumns(); // 부서 표 컬럼 보이기/숨김 반영(조직 필터/월분기 토글/간단히보기)
    renderPager();
  }

  function renderHead() {
    // 표 영역이 없는 화면(예: 부서 과제 전체화면 빈 영역)에서는 표 렌더링을 건너뜁니다.
    if (!tableHead) return;
    tableHead.replaceChildren();
    const row = document.createElement("tr");
    if (mode === "delete") {
      const th = document.createElement("th");
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      const pageItems = getCurrentPageItems();
      box.checked = pageItems.length > 0 && pageItems.every((item) => selectedNos.has(item.row_id));
      box.addEventListener("change", () => {
        for (const item of pageItems) {
          if (box.checked) selectedNos.add(item.row_id);
          else selectedNos.delete(item.row_id);
        }
        render();
      });
      label.append(box, document.createTextNode(" 선택"));
      th.append(label);
      row.append(th);
    }
    for (const column of effectiveTableColumns()) {
      const th = document.createElement("th");
      th.scope = "col";
      th.classList.add("tm-th-sortable");
      // 컬럼 제목 오른쪽 정렬 표시: 위/아래 삼각형(기본은 흐림, 활성 방향만 강조)
      const label = document.createElement("span");
      label.className = "tm-th-label";
      label.textContent = column.label;
      const indicator = document.createElement("span");
      indicator.className = "tm-sort-indicator";
      indicator.setAttribute("aria-hidden", "true");
      const up = document.createElement("span");
      up.className = "tm-sort-up";
      up.textContent = "▲";
      const down = document.createElement("span");
      down.className = "tm-sort-down";
      down.textContent = "▼";
      indicator.append(up, down);
      // 현재 정렬된 컬럼: 방향에 맞춰 표시 강조 + aria-sort
      if (sortKey === column.key) {
        th.classList.add(sortDir === "desc" ? "is-sorted-desc" : "is-sorted-asc");
        th.setAttribute("aria-sort", sortDir === "desc" ? "descending" : "ascending");
      }
      th.title = `${column.label} 기준 정렬 (오름차순 → 내림차순 → 기본 순서)`;
      th.addEventListener("click", () => cycleColumnSort(column.key));
      th.append(label, indicator);
      row.append(th);
    }
    if (mode === "view") {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = "관리";
      row.append(th);
    }
    tableHead.append(row);
  }

  function renderBody() {
    // 표 영역이 없는 화면(예: 부서 과제 전체화면 빈 영역)에서는 표 렌더링을 건너뜁니다.
    if (!tableBody) return;
    tableBody.replaceChildren();
    const pageItems = getCurrentPageItems();
    if (pageItems.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      const span = document.createElement("div");
      span.className = "tm-empty";
      span.textContent = filterKeywords.length > 0 || filterLine || filterSdwt
        ? "검색 조건에 맞는 과제가 없습니다."
        : "등록된 과제가 없습니다. 과제추가를 눌러 새 과제를 등록하세요.";
      cell.append(span);
      // 두 모드 모두 열 수가 동일하다(표시 컬럼 수 + 체크박스 또는 관리 열 1개).
      cell.colSpan = effectiveTableColumns().length + 1;
      row.append(cell);
      tableBody.append(row);
      return;
    }
    for (const item of pageItems) {
      tableBody.append(renderDataRow(item));
    }
  }

  function renderDataRow(item) {
    const row = document.createElement("tr");
    if (mode === "delete") {
      const td = document.createElement("td");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = selectedNos.has(item.row_id);
      box.setAttribute("aria-label", `행 ${item.task_no || item.row_id} 선택`);
      box.addEventListener("change", () => {
        if (box.checked) selectedNos.add(item.row_id);
        else selectedNos.delete(item.row_id);
        const allBox = tableHead.querySelector('input[type="checkbox"]');
        if (allBox) {
          const pageItems = getCurrentPageItems();
          allBox.checked = pageItems.length > 0 && pageItems.every((entry) => selectedNos.has(entry.row_id));
        }
      });
      td.append(box);
      row.append(td);
    }
    let statusLabel = ""; // 행 클릭 시 차트 생성기로 넘길 상태 한글 라벨
    for (const column of effectiveTableColumns()) {
      const td = document.createElement("td");
      // 컬럼 정의에 align이 있으면 내용 정렬을 적용(제목행은 가운데 유지)
      if (column.align === "left") td.classList.add("tm-td-left");
      if (column.key === "co-worker") {
        // 협력자: 저장된 id 대신 이름으로 표시합니다.
        // 3명 초과 시 "첫 이름외 x명"으로 축약하고, 마우스를 올리면(title 풍선)
        // 전체 구성원 이름을 보여줍니다.
        const names = (modalMeta && modalMeta.names) || {};
        const allNames = String(item["co-worker"] || "")
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part !== "")
          .map((id) => names[id] || id);
        const { text, tip } = formatCoworkerNames(allNames);
        td.textContent = text || "-";
        if (tip) td.title = tip;
      } else if (column.key === "owner") {
        // 담당자: 저장된 id 대신 화면에 보이는 이름으로 표시합니다.
        // 이름 매핑이 없으면 id를 그대로 표시하고, 빈값은 "-"입니다.
        const names = (modalMeta && modalMeta.names) || {};
        const ownerValue = String(item.owner || "");
        td.textContent = ownerValue ? names[ownerValue] || ownerValue : "-";
      } else if (column.key === "subject") {
        // 과제제목: 제목 뒤에 서브아이템 갯수(sub_item_count)를 조그만
        // 뱃지로 표시합니다. 서브아이템이 없으면(0/빈값) 뱃지 없이 제목만.
        td.textContent = displayCellText(column.key, item[column.key]);
        const subCount = Number.parseInt(item.sub_item_count, 10) || 0;
        if (subCount > 0) {
          const badge = document.createElement("span");
          badge.className = "tm-sub-count-badge";
          badge.textContent = String(subCount);
          badge.title = `서브아이템 ${subCount}개`;
          td.append(badge);
        }
      } else {
        td.textContent = displayCellText(column.key, item[column.key]);
      }
      if (column.key === "status") statusLabel = td.textContent;
      row.append(td);
    }
    if (mode === "view") {
      const td = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "tm-actions";
      const editable = canManage(item);

      const editButton = document.createElement("button");
      editButton.type = "button";
      editButton.className = "button button-quiet button-small";
      editButton.textContent = "변경";
      editButton.disabled = !editable;
      editButton.addEventListener("click", () => openFormModal(item));
      wrap.append(editButton);

      const deleteOneButton = document.createElement("button");
      deleteOneButton.type = "button";
      deleteOneButton.className = "button button-danger button-small";
      deleteOneButton.textContent = "삭제";
      deleteOneButton.disabled = !editable;
      deleteOneButton.addEventListener("click", () => deleteSingle(item));
      wrap.append(deleteOneButton);

      td.append(wrap);
      row.append(td);
    }

    // 행 선택: 행을 클릭하면 간트 차트 생성기에 세팅됩니다(tm:row-select 이벤트).
    // 버튼/체크박스 등 컨트롤 클릭은 선택으로 보지 않습니다.
    row.classList.toggle("tm-row-selected", item.row_id === selectedRowId);
    row.addEventListener("click", (event) => {
      if (event.target.closest("button, input, a, label, select")) return;
      if (selectedRowId === item.row_id) return;
      const prevSelected = selectedRowId;
      selectedRowId = item.row_id;
      // 차트 생성기가 선택 변경을 거절하면(미저장 변경 확인 취소) 이전 선택으로 복귀합니다.
      const accepted = document.dispatchEvent(
        new CustomEvent("tm:row-select", { detail: { item, statusLabel } }),
      );
      if (!accepted) {
        selectedRowId = prevSelected;
        return;
      }
      render(); // 선택 하이라이트를 반영해 표를 다시 그립니다.
    });
    return row;
  }

  // ---------- 부서 과제 표(dept_task-table) ----------
  // 부서 과제 화면은 공용 표(#tm-table-head/#tm-table-body) 대신 전용 표를 씁니다.
  // - tbody#tm-task-list: 데이터 행 + 맨 아래 "행 추가" 템플릿 행(+ 버튼)
  // - + 버튼: 부서 과제 1건을 추가합니다. DB 행은 COL_TASK_DEPT와 매칭되며
  //   과제번호는 서버가 자동 발급합니다(계획년도+생성일+분임조[특수문자 제거]
  //   +일련번호 3자리). 툴바에서 분임조를 선택했다면 새 행은 그 분임조가 기본값입니다.
  // - 데이터 행은 편집 가능한 행입니다: 각 칸에 룰별 컨트롤(셀렉트/입력/텍스트영역
  //   /버튼)을 설치하고, 값이 바뀌면 자동 저장(PUT update)합니다.
  //   개인 화면에는 이 tbody가 없어 아래 함수들은 모두 null 안전 no-op입니다.
  const deptTbody = document.getElementById("tm-task-list");
  // HTML에 정적으로 적힌 템플릿 행은 참조로 잡아 두고,
  // 다시 그릴 때마다 데이터 행 뒤에 맨 아래로 다시 붙입니다.
  const deptTemplateRow = deptTbody ? deptTbody.querySelector("tr") : null;
  // 컬럼 숨김 클래스(dept-hide-org)를 토글할 표 래퍼(.dept-task-list)
  const deptWrap = deptTbody ? deptTbody.closest(".dept-task-list") : null;
  let deptAdding = false; // + 버튼 중복 제출 방지

  // ---------- 컬럼 보이기/숨김 통합 적용 (조직 필터 / 월분기 토글 / 간단히보기) ----------
  // 상태 원천 세 가지:
  // - 라인/분임조: showLineSdwtColumns() (툴바 필터 규칙: 하나라도 "전체"면 표시)
  //   → dept-hide-org 클래스로 헤더 1행 첫 두 칸 숨김
  // - 월/분기: deptHiddenMonths (숨겨진 월 번호 1~12 수집, 버튼세트 토글)
  // - 간단히보기: deptSimpleHidden (5개 컬럼 숨김 여부)
  // applyDeptColumns()가 세 상태 모두를 표와 버튼 눌러짐 상태에 한 번에 반영합니다.
  // 데이터 행은 render()마다 새로 만들어지므로 render()에서 매번 호출합니다.
  // 버튼 눌러짐(is-on) 상태 = 해당 컬럼이 숨겨진 상태(기본과의 편차).
  // 최초 로딩에는 숨김 상태가 없어 모든 버튼이 해제 상태로 보입니다.
  const SIMPLE_VIEW_KEYS = ["year", "cre_date", "task_no", "created_at", "updated_at"];
  const deptHiddenMonths = new Set();
  let deptSimpleHidden = false; // 간단히보기: 계획년도/생성일/과제번호/생성시각/최종수정시각
  const deptColToggle = document.getElementById("tm-col-toggle");

  function deptMonthShown(month) {
    return !deptHiddenMonths.has(month);
  }

  // 숨김 상태를 표와 버튼에 반영합니다:
  // - 라인/분임조: dept-hide-org 클래스 (헤더는 CSS가 숨김)
  // - 월: 헤더 2행 th + 데이터 행 td (data-month) 표시/숨김
  // - 분기 헤더(colspan=3): 보여지는 월 수만큼 colspan 축소, 0이면 통째로 숨김
  // - 간단히보기: 헤더 th + 데이터 행 td (data-simple) 표시/숨김
  // - 템플릿 행: 첫/마지막 칸 colSpan에서 각 숨김 상태만큼 차감
  //   (첫 칸 범위 안 간단히보기 3개: 계획년도/생성일/과제번호,
  //    마지막 칸 범위 안 2개: 생성시각/최종수정시각)
  // - 버튼 is-on/aria-pressed 갱신
  function applyDeptColumns() {
    if (!deptWrap) return; // 개인 화면(부서 표 없음)은 no-op
    // 1) 라인/분임조 컬럼
    const hideOrg = !showLineSdwtColumns();
    deptWrap.classList.toggle("dept-hide-org", hideOrg);
    // 2) 월 컬럼
    for (let month = 1; month <= 12; month += 1) {
      const display = deptMonthShown(month) ? "" : "none";
      for (const el of deptWrap.querySelectorAll(`[data-month="${month}"]`)) {
        el.style.display = display;
      }
    }
    // 2-2) 분기 헤더
    for (let quarter = 1; quarter <= 4; quarter += 1) {
      const th = deptWrap.querySelector(`thead th[data-quarter="${quarter}"]`);
      if (!th) continue;
      let shown = 0;
      for (let offset = 1; offset <= 3; offset += 1) {
        if (deptMonthShown((quarter - 1) * 3 + offset)) shown += 1;
      }
      th.style.display = shown === 0 ? "none" : "";
      th.colSpan = shown === 0 ? 3 : shown;
    }
    // 3) 간단히보기 컬럼
    for (const key of SIMPLE_VIEW_KEYS) {
      const display = deptSimpleHidden ? "none" : "";
      for (const el of deptWrap.querySelectorAll(`[data-simple="${key}"]`)) {
        el.style.display = display;
      }
    }
    // 4) 템플릿 행 colSpan (숨김 상태만큼 차감)
    if (deptTemplateRow) {
      const cells = deptTemplateRow.querySelectorAll("td");
      const firstCell = cells[0];
      const lastCell = cells[cells.length - 1];
      if (firstCell) {
        firstCell.colSpan = (hideOrg ? 6 : 8) - (deptSimpleHidden ? 3 : 0);
      }
      if (lastCell) {
        lastCell.colSpan = 24 - deptHiddenMonths.size - (deptSimpleHidden ? 2 : 0);
      }
    }
    // 5) 버튼 눌러짐 상태: 눌러짐(is-on) = 해당 컬럼이 숨겨진 상태(기본과의 편차).
    //    월=해당 월 숨김, 분기=분기 3개월 전부 숨김, 마스터=12개월 전부 숨김,
    //    간단히보기=5개 컬럼 숨김. 최초 로딩(숨김 없음)에는 모든 버튼이 해제 상태.
    if (deptColToggle) {
      for (const button of deptColToggle.querySelectorAll(".tm-ct-month")) {
        const on = !deptMonthShown(Number(button.dataset.month));
        button.classList.toggle("is-on", on);
        button.setAttribute("aria-pressed", String(on));
      }
      for (const button of deptColToggle.querySelectorAll(".tm-ct-quarter")) {
        const quarter = Number(button.dataset.quarter);
        let allHidden = true;
        for (let offset = 1; offset <= 3; offset += 1) {
          if (deptMonthShown((quarter - 1) * 3 + offset)) allHidden = false;
        }
        button.classList.toggle("is-on", allHidden);
        button.setAttribute("aria-pressed", String(allHidden));
      }
      const master = deptColToggle.querySelector(".tm-ct-master");
      if (master) {
        const on = deptHiddenMonths.size === 12;
        master.classList.toggle("is-on", on);
        master.setAttribute("aria-pressed", String(on));
      }
      const simple = deptColToggle.querySelector(".tm-ct-simple");
      if (simple) {
        const on = deptSimpleHidden;
        simple.classList.toggle("is-on", on);
        simple.setAttribute("aria-pressed", String(on));
        // 캡션 토글: 간단히보기가 눌려(컬럼 숨김) 있으면 버튼 문구가
        // "자세히보기"로, 풀리면 "간단히보기"로 다시 바뀝니다.
        simple.textContent = deptSimpleHidden ? "자세히보기" : "간단히보기";
      }
    }
  }

  if (deptColToggle) {
    deptColToggle.addEventListener("click", (event) => {
      const monthButton = event.target.closest(".tm-ct-month");
      const quarterButton = event.target.closest(".tm-ct-quarter");
      const masterButton = event.target.closest(".tm-ct-master");
      const simpleButton = event.target.closest(".tm-ct-simple");
      if (monthButton) {
        const month = Number(monthButton.dataset.month);
        if (deptHiddenMonths.has(month)) deptHiddenMonths.delete(month);
        else deptHiddenMonths.add(month);
      } else if (quarterButton) {
        // 분기: 3개월이 모두 보여 있으면 통째로 숨기고, 하나라도 숨겨 있으면
        // 통째로 보여줍니다.
        const quarter = Number(quarterButton.dataset.quarter);
        const months = [1, 2, 3].map((offset) => (quarter - 1) * 3 + offset);
        const allShown = months.every((month) => deptMonthShown(month));
        for (const month of months) {
          if (allShown) deptHiddenMonths.add(month);
          else deptHiddenMonths.delete(month);
        }
      } else if (masterButton) {
        // 실적보이기: 모두 보이면 12개월 통째로 숨기고, 하나라도 숨겨 있으면
        // 통째로 보여줍니다.
        if (deptHiddenMonths.size === 0) {
          for (let month = 1; month <= 12; month += 1) deptHiddenMonths.add(month);
        } else {
          deptHiddenMonths.clear();
        }
      } else if (simpleButton) {
        // 간단히보기: 계획년도/생성일/과제번호/생성시각/최종수정시각
        // 5개 컬럼을 보이기/숨김 토글합니다.
        deptSimpleHidden = !deptSimpleHidden;
      } else {
        return;
      }
      applyDeptColumns();
    });
  }

  // ---------- 행 자동 저장 ----------
  // 바뀐 필드를 update API로 보냅니다(과제번호는 API가 요구하므로 항상 포함).
  // 성공하면 메모리 캐시도 맞춰 다시 그릴 때 저장값이 반영됩니다.
  async function deptSaveFields(item, payload) {
    try {
      await window.requestJson(`${API_BASE}/update/${item.row_id}`, {
        method: "PUT",
        body: JSON.stringify({ dept_task_no: item.dept_task_no, ...payload }),
      });
      Object.assign(item, payload);
    } catch (error) {
      window.showToast(`저장하지 못했습니다: ${error.message}`, true);
    }
  }

  // ---------- 행 안 컨트롤 빌더 ----------
  // 셀렉트 옵션 채움(첫 옵션은 항상 "-" 공백). 저장값이 옵션에 없으면 공백으로 표시합니다.
  function fillDeptSelect(select, options, value) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "-";
    select.replaceChildren(empty);
    for (const option of options || []) {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label;
      select.append(el);
    }
    const current = String(value ?? "");
    select.value = current;
    if (select.value !== current) select.value = "";
  }

  // 변경 시 자동 저장되는 셀렉트(중요도/담당자/단위/상태 등)
  function deptSelect(options, value, onCommit) {
    const select = document.createElement("select");
    fillDeptSelect(select, options, value);
    select.addEventListener("change", () => onCommit(select.value));
    return select;
  }

  // 변경 시 자동 저장되는 숫자 입력(BM/목표/도전/월 목표·실적)
  function deptNumber(value, onCommit) {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.value = value ?? "";
    input.addEventListener("change", () => onCommit(input.value));
    return input;
  }

  // 컨트롤 1개를 담은 셀을 행에 추가합니다.
  // colKey: 컬럼 이름 식별자(data-col) — CSS 컬럼 너비/스타일 분기용
  // (tm_fullscreen_area.css의 "컬럼 너비 조정" 블록과 같은 이름 사용).
  function addDeptControlTd(row, control, colKey) {
    const td = document.createElement("td");
    if (colKey) td.dataset.col = colKey;
    td.append(control);
    row.append(td);
    return td;
  }

  // 상하 분리 셀(실적입력/월): 위·아래 두 칸으로 나눕니다. { td, 위, 아래 } 반환.
  function deptSplitCell(row) {
    const td = document.createElement("td");
    td.className = "dept-cell-split";
    const top = document.createElement("div");
    top.className = "dept-split-half";
    const bottom = document.createElement("div");
    bottom.className = "dept-split-half";
    td.append(top, bottom);
    row.append(td);
    return { td, top, bottom };
  }

  // 분리 칸 안의 상하 라벨(목표/실적)
  function deptSplitLabel(text) {
    const label = document.createElement("span");
    label.className = "dept-split-label";
    label.textContent = text;
    return label;
  }

  // ---------- 효과파악 종속 셀렉트 (룰 2) ----------
  // effTree 조합에서 유니크 값을 뽑습니다: 효과2는 효과1로, 효과3은 효과1+2로 좁힙니다.
  function effValues(key, matches) {
    const out = [];
    for (const combo of effTree) {
      if (matches && !matches(combo)) continue;
      const value = String(combo[key] ?? "").trim();
      if (!value || out.includes(value)) continue;
      out.push(value);
    }
    return out;
  }
  const effOptions = (values) => values.map((value) => ({ value, label: value }));
  const effMatches = (key, value) => (combo) =>
    String(combo[key] ?? "").trim() === String(value ?? "").trim();

  // 효과1/2/3 셀렉트(종속 관계)를 행에 추가합니다.
  // 상위 단계가 바뀌면 하단 옵션을 다시 만들고 비운 뒤, 비워진 값까지 자동 저장합니다.
  function appendEffectSelects(row, item) {
    const level1 = String(item.eff_level1 ?? "").trim();
    const level2 = String(item.eff_level2 ?? "").trim();
    const level3 = String(item.eff_level3 ?? "").trim();

    const sel1 = document.createElement("select");
    const sel2 = document.createElement("select");
    const sel3 = document.createElement("select");
    fillDeptSelect(sel1, effOptions(effValues("eff_level1")), level1);
    fillDeptSelect(
      sel2,
      effOptions(effValues("eff_level2", effMatches("eff_level1", level1))),
      level2,
    );
    fillDeptSelect(
      sel3,
      effOptions(
        effValues(
          "eff_level3",
          (combo) =>
            effMatches("eff_level1", level1)(combo) &&
            effMatches("eff_level2", level2)(combo),
        ),
      ),
      level3,
    );

    sel1.addEventListener("change", () => {
      const value = sel1.value;
      fillDeptSelect(sel2, effOptions(effValues("eff_level2", effMatches("eff_level1", value))), "");
      fillDeptSelect(sel3, effOptions(effValues("eff_level3", effMatches("eff_level1", value))), "");
      deptSaveFields(item, { eff_level1: value, eff_level2: "", eff_level3: "" });
    });
    sel2.addEventListener("change", () => {
      const value = sel2.value;
      fillDeptSelect(
        sel3,
        effOptions(
          effValues(
            "eff_level3",
            (combo) =>
              effMatches("eff_level1", sel1.value)(combo) &&
              effMatches("eff_level2", value)(combo),
          ),
        ),
        "",
      );
      deptSaveFields(item, { eff_level2: value, eff_level3: "" });
    });
    sel3.addEventListener("change", () => {
      deptSaveFields(item, { eff_level3: sel3.value });
    });

    addDeptControlTd(row, sel1, "eff1"); // 효과1
    addDeptControlTd(row, sel2, "eff2"); // 효과2
    addDeptControlTd(row, sel3, "eff3"); // 효과3
  }

  // 과제제목 칸(룰 3): 칸을 꽉 채우는 텍스트영역.
  // 줄바꿈은 저장 시 표현 그대로 보냅니다(서버는 앞뒤 공백만 잘라 내부 줄바꿈 보존).
  function appendSubjectCell(row, item) {
    const textarea = document.createElement("textarea");
    textarea.rows = 2;
    textarea.value = String(item.subject ?? "");
    textarea.addEventListener("change", () => {
      deptSaveFields(item, { subject: textarea.value });
    });
    const td = document.createElement("td");
    td.dataset.col = "subject"; // 컬럼 식별자(CSS 너비 조정: --subject_width)
    td.append(textarea);
    row.append(td);
  }

  // 액션 아이템 칸(룰 4): "아이템추가" 버튼.
  // 세부 아이템을 만들어 항목으로 추가하는 작업은 추후 따로 진행 — 현재는 자리잡기 버튼.
  function appendTaskItemsCell(row) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-quiet tm-add-item-btn"; // 간트 [아이템추가하기] 버튼과 동일 서식
    button.textContent = "아이템추가";
    button.addEventListener("click", () => {
      window.showToast("세부 아이템 추가는 준비 중인 기능입니다.", true);
    });
    const td = document.createElement("td");
    td.dataset.col = "items"; // 컬럼 식별자(CSS 너비 조정: --items_width)
    td.append(button);
    row.append(td);
  }

  // 실적값(v1~v12) 합계: 모두 빈 값/숫자가 아니면 null(빈칸 표시).
  function deptActualTotal(item) {
    let total = 0;
    let hasValue = false;
    for (let month = 1; month <= 12; month += 1) {
      const text = String(item[`v${month}`] ?? "").trim();
      if (!text) continue;
      const value = Number.parseFloat(text);
      if (Number.isNaN(value)) continue;
      total += value;
      hasValue = true;
    }
    return hasValue ? Math.round(total * 1000) / 1000 : null;
  }

  // 실적입력 칸의 목표/실적 표시를 갱신합니다(월 실적 입력과 동기화).
  function syncResultSplitCell(row, item) {
    const targetCell = row.querySelector(".dept-result-target");
    const actualCell = row.querySelector(".dept-result-actual");
    if (targetCell) targetCell.textContent = String(item.target_value1 ?? "").trim();
    if (actualCell) {
      const total = deptActualTotal(item);
      actualCell.textContent = total === null ? "" : String(total);
    }
  }

  // 실적입력 칸(룰 9): 상하로 셀을 분리해 표시 —
  // 상단 "목표"(target_value1), 하단 "실적"(v1~v12 합계, 값이 없으면 빈칸).
  function appendResultSplitCell(row, item) {
    const { td, top, bottom } = deptSplitCell(row);
    td.dataset.col = "exec"; // 컬럼 식별자(CSS 너비 조정: --exec_width)
    top.append(deptSplitLabel("목표"));
    const targetValue = document.createElement("span");
    targetValue.className = "dept-result-target";
    top.append(targetValue);
    bottom.append(deptSplitLabel("실적"));
    const actualValue = document.createElement("span");
    actualValue.className = "dept-result-actual";
    bottom.append(actualValue);
    syncResultSplitCell(row, item);
  }

  // 월 칸(룰 10): 상하로 셀을 분리 — 상단 칸은 목표값(t{월}),
  // 하단 칸은 실적값(v{월}) 넣는 숫자형 입력. 변경 시 자동 저장됩니다.
  function appendMonthSplitCell(row, item, month) {
    const { td, top, bottom } = deptSplitCell(row);
    td.dataset.month = String(month); // 월/분기 컬럼 토글 식별자(applyDeptColumns)
    td.dataset.col = "month"; // 컬럼 식별자(CSS 너비 조정: --month_width, 1~12월 공용)
    top.append(deptNumber(item[`t${month}`], (value) => {
      deptSaveFields(item, { [`t${month}`]: value });
    }));
    bottom.append(deptNumber(item[`v${month}`], async (value) => {
      await deptSaveFields(item, { [`v${month}`]: value });
      syncResultSplitCell(row, item); // 실적입력 칸의 "실적" 표시 동기화
    }));
  }

  // 데이터 행 1개: 헤더의 33개 리프 컬럼 순서대로 컨트롤을 채웁니다. (COL_TASK_DEPT 매핑)
  // 라인/분임조/계획연도/생성일 → 효과1~3 → 과제번호 → 과제제목 → 액션 아이템 →
  // 중요도 → 담당자 → BM/목표/도전/단위 → 실적입력 → 1~12월 → 상태 → 진도 → 시각
  function renderDeptRow(item) {
    const row = document.createElement("tr");
    // simpleKey: 간단히보기 컬럼 식별자(data-simple, applyDeptColumns가 토글)
    // colKey: 컬럼 이름 식별자(data-col, CSS 컬럼 너비/스타일 분기용)
    const addText = (text, simpleKey, colKey) => {
      const td = document.createElement("td");
      if (simpleKey) td.dataset.simple = simpleKey;
      if (colKey) td.dataset.col = colKey;
      td.textContent = text;
      row.append(td);
    };
    const options = (modalMeta && modalMeta.options) || {};
    // 담당자 셀렉터: 행의 분임조에 속한 분임원(이름 표시, id 저장)
    const members =
      ((modalMeta && modalMeta.members_by_sdwt) || {})[
        String(item.sdwt ?? "").trim()
      ] || [];
    const owner = String(item.dept_owner ?? "").trim();

    // 라인/분임조: 툴바 필터가 하나라도 "전체"일 때만 표시(1~2열)
    if (showLineSdwtColumns()) {
      addText(String(item.line ?? ""), "", "line");          // 라인(읽기 전용)
      addText(String(item.sdwt ?? ""), "", "sdwt");          // 분임조(읽기 전용 — 행 추가 시 결정)
    }
    addText(String(item.year ?? ""), "year", "year");                // 계획연도(읽기 전용)
    addText(String(item.cre_date ?? ""), "cre_date", "cre_date");    // 생성일(읽기 전용)
    appendEffectSelects(row, item);              // 효과1/2/3: 종속 셀렉트(룰 2)
    addText(String(item.dept_task_no ?? ""), "task_no", "task_no"); // 과제번호(읽기 전용 — 서버 자동 발급)
    appendSubjectCell(row, item);                // 과제제목: 텍스트영역(룰 3)
    appendTaskItemsCell(row);                    // 액션 아이템: 아이템추가 버튼(룰 4)
    // 중요도: priority 셀렉터(룰 5)
    addDeptControlTd(row, deptSelect(options.priority || [], item.priority, (value) => {
      deptSaveFields(item, { priority: value });
    }), "priority");
    // 담당자: 분임조 분임원 셀렉터 — 이름 표시, id 저장(룰 6)
    addDeptControlTd(
      row,
      deptSelect(
        members.map((member) => ({ value: member.id, label: member.name || member.id })),
        owner,
        (value) => deptSaveFields(item, { dept_owner: value }),
      ),
      "owner",
    );
    // BM/목표/도전: 숫자형 입력(룰 7)
    addDeptControlTd(row, deptNumber(item.bm_value, (value) => deptSaveFields(item, { bm_value: value })), "bm");
    addDeptControlTd(row, deptNumber(item.target_value1, (value) => deptSaveFields(item, { target_value1: value })), "target");
    addDeptControlTd(row, deptNumber(item.target_value2, (value) => deptSaveFields(item, { target_value2: value })), "challenge");
    // 단위: param.py의 UNITS 셀렉터(룰 8)
    addDeptControlTd(row, deptSelect(options.unit || [], item.bm_unit, (value) => deptSaveFields(item, { bm_unit: value })), "unit");
    appendResultSplitCell(row, item);            // 실적입력: 목표/실적 상하 표시(룰 9)
    for (let month = 1; month <= 12; month += 1) {
      appendMonthSplitCell(row, item, month);    // 1~12월: 목표(t)/실적(v) 숫자 입력(룰 10)
    }
    // 상태: STATUS 셀렉터(룰 11)
    addDeptControlTd(row, deptSelect(options.status || [], item.status, (value) => {
      deptSaveFields(item, { status: value });
    }), "status");
    addText(String(item.progress ?? ""), "", "progress");        // 진도: 라벨 — 읽기 전용 표시(룰 12)
    addText(String(item.created_at ?? "").replace("T", " "), "created_at", "created_at"); // 생성시각(읽기 전용)
    addText(String(item.updated_at ?? "").replace("T", " "), "updated_at", "updated_at"); // 최종수정시각(읽기 전용)
    return row;
  }

  // 부서 표 본문: 현재 페이지 데이터 행 + 맨 아래 템플릿 행(+ 버튼)
  function renderDeptBody() {
    if (!deptTbody) return;
    deptTbody.replaceChildren();
    for (const item of getCurrentPageItems()) {
      deptTbody.append(renderDeptRow(item));
    }
    if (deptTemplateRow) deptTbody.append(deptTemplateRow);
  }

  // + 버튼: 부서 과제 1건 추가 후 목록을 다시 불러옵니다.
  // 계획년도는 목표년도 입력값, 분임조는 툴바 선택값(있으면), 상태는 미설정.
  // 과제번호(계획년도+생성일+분임조+일련3자리)/라인/과제주인은 서버가 채웁니다.
  async function addDeptRow(button) {
    if (deptAdding) return;
    deptAdding = true;
    if (button) button.disabled = true;
    const goalYear = goalYearInput ? String(goalYearInput.value ?? "").trim() : "";
    const payload = { year: goalYear, status: "notset" };
    if (filterSdwt) payload.sdwt = filterSdwt; // 새 행은 툴바에서 선택한 분임조가 기본
    try {
      await window.requestJson(`${API_BASE}/add`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      window.showToast("부서 과제를 추가했습니다.");
      await loadItems(); // 목록 재조회 + 표/페이저 다시 그리기
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      deptAdding = false;
      if (button) button.disabled = false;
    }
  }

  if (deptTbody) {
    // 템플릿 행은 다시 그릴 때마다 교체·재첨부되므로
    // + 버튼 클릭은 tbody에 이벤트 위임으로 처리합니다.
    deptTbody.addEventListener("click", (event) => {
      const button = event.target.closest(".tm-add-dept-item");
      if (!button) return;
      addDeptRow(button);
    });
  }

  // ---------- 검색 컬럼 체크박스 ----------
  function renderFieldOptions() {
    fieldOptions.replaceChildren();
    for (const field of SEARCH_FIELDS) {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = field.key;
      box.checked = filterFields.has(field.key);
      box.addEventListener("change", () => {
        if (box.checked) filterFields.add(field.key);
        else filterFields.delete(field.key);
        // 최소 한 컬럼은 선택되도록 유지
        if (filterFields.size === 0) {
          box.checked = true;
          filterFields.add(field.key);
          window.showToast("검색 컬럼은 최소 1개 이상 선택해야 합니다.", true);
        }
        currentPage = 1;
        render();
      });
      label.append(box, document.createTextNode(` ${field.label}`));
      fieldOptions.append(label);
    }
  }

  // ---------- 데이터 조회 ----------
  // 현재 필터 상태에 따른 목록 쿼리 문자열을 만듭니다.
  // 상태 그룹 필터는 현재 범위(내 업무/협업) 위에서 상태 제한을 더합니다.
  function thumbListQuery() {
    const params = new URLSearchParams();
    if (adminView) params.set("admin_view", "1");
    if (thumbFilter !== "none") {
      if (thumbFilter === "mine" || thumbFilter === "collab") {
        params.set("scope", thumbFilter);
      } else {
        params.set("scope", thumbScope);
        params.set("bucket", thumbFilter);
      }
    }
    return params.toString() ? `?${params.toString()}` : "";
  }

  async function loadItems() {
    try {
      const data = await window.requestJson(`${API_BASE}/list${thumbListQuery()}`);
      items = data.items || [];
      // 선택된 행이 목록에서 사라졌으면(삭제 등) 선택을 해제하고
      // 간트 차트 생성기에도 이를 알립니다.
      if (selectedRowId !== null && !items.some((row) => row.row_id === selectedRowId)) {
        selectedRowId = null;
        document.dispatchEvent(new CustomEvent("tm:row-select", { detail: null }));
      }
    } catch (error) {
      items = [];
      setMessage(`과제 목록을 불러오지 못했습니다: ${error.message}`, true);
    }
    render();
    refreshThumbs();
  }

  // ---------- 제목줄 요약 썸네일 (개인 화면) ----------
  // 내 업무/협업 칸은 범위 선택 버튼입니다: 클릭하면 세 상태 칸(진행중/
  // 시작전·미설정/보류·취소)이 0으로 리셋된 뒤 1씩 카운트업해 선택한
  // 범위의 값으로 세팅됩니다. 색으로 현재 범위를 구분합니다(내 업무=그린,
  // 협업=바이올렛: 활성 버튼 배경+상태 칸 숫자 색).
  // summary API가 두 범위를 한 번에 주므로 클릭 시에는 재조회하지 않습니다.
  // 협업 개수는 목록 API가 일반 사용자에게 본인 과제만 주는 것과 달리
  // 서버가 전체 과제에서 계산하므로 별도 조회가 필요합니다.
  // 스트립 요소는 개인 화면(task_indi.html)에만 있으므로 없으면 건너뜁니다.
  const THUMB_STATUS_KEYS = ["doing", "ready_notset", "hold_drop", "comp"];
  let thumbScope = "mine"; // 현재 범위: mine | collab
  let thumbData = null; // 최근 summary 응답 {mine: {...}, collab: {...}}
  const thumbTimers = new Map(); // 칸 키 -> 카운트업 인터벌

  // 목록 필터 상태: none | mine | collab | doing | ready_notset | hold_drop | comp
  // 썸네일 버튼 클릭 시 list API의 scope/bucket 파라미터로 재조회합니다.
  // 필터는 토글로 해제하지 않습니다(같은 버튼 재클릭도 필터 유지).
  let thumbFilter = "none";
  // 관리자 보기 체크박스 상태(관리자 전용): 체크 시 전체 과제 조회 대상
  let adminView = false;

  function setThumbCell(key, value) {
    const cell = document.getElementById(`tm-thumb-${key}`);
    if (cell) cell.textContent = String(value);
  }

  function stopThumbCount(key) {
    const timer = thumbTimers.get(key);
    if (timer) clearInterval(timer);
    thumbTimers.set(key, null);
  }

  // 카운트업: 0으로 리셋 후 틱마다 1씩 더해 목표값에 도달할 때까지 셉니다.
  // 틱 간격은 목표값에 반비례해 조절해 큰 숫자도 약 1.2초 안에 오도록 합니다.
  function countUpThumbCell(key, target) {
    stopThumbCount(key);
    const cell = document.getElementById(`tm-thumb-${key}`);
    if (!cell) return;
    cell.textContent = "0";
    if (target <= 0) return;
    const tickMs = Math.min(40, Math.max(8, Math.ceil(1200 / target)));
    let current = 0;
    const timer = setInterval(() => {
      current += 1;
      if (current >= target) {
        current = target;
        clearInterval(timer);
        thumbTimers.set(key, null);
      }
      cell.textContent = String(current);
    }, tickMs);
    thumbTimers.set(key, timer);
  }

  // 범위 전환: 활성 버튼/스트립 색 클래스를 바꾸고 상태 칸 값을 맞춥니다.
  // animate=true면 상태 칸을 0부터 카운트업합니다(범위 버튼 클릭 시).
  function applyThumbScope(scope, animate) {
    thumbScope = scope;
    const strip = document.getElementById("tm-head-thumbs");
    if (strip) {
      strip.classList.toggle("tm-scope-mine", scope === "mine");
      strip.classList.toggle("tm-scope-collab", scope === "collab");
    }
    for (const button of document.querySelectorAll(".tm-thumb-scope")) {
      const active = button.dataset.scope === scope;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    // 내 업무/협업 합계 칸: 항상 각 범위의 전체 개수를 표시합니다.
    setThumbCell("mine", thumbData ? thumbData.mine.total : 0);
    setThumbCell("collab", thumbData ? thumbData.collab.total : 0);
    // 상태 칸: 선택한 범위의 값으로 리셋/카운트업 또는 바로 세팅합니다.
    for (const key of THUMB_STATUS_KEYS) {
      const group = (thumbData && thumbData[scope]) || {};
      const target = Number(group[key]) || 0;
      if (animate) {
        countUpThumbCell(key, target);
      } else {
        stopThumbCount(key);
        setThumbCell(key, target);
      }
    }
  }

  async function refreshThumbs() {
    const strip = document.getElementById("tm-head-thumbs");
    if (!strip) return;
    try {
      thumbData = await window.requestJson(`${API_BASE}/summary`);
      applyThumbScope(thumbScope, false);
    } catch (error) {
      // 실패하면 이전 표시를 유지합니다(목록 표시에는 영향 없음).
    }
  }

  // 필터 상태 토글: 해당 버튼을 강조(is-filtered)하고 목록을 재조회합니다.
  // 같은 버튼을 다시 누르면 필터를 풀어 기본 목록으로 돌아갑니다.
  function setThumbFilter(value) {
    thumbFilter = value;
    // 썸네일 개수와 목록 건수를 일치시키기 위해 툴바 필터는 해제합니다.
    clearToolbarFilters();
    for (const button of document.querySelectorAll(".tm-thumb-scope")) {
      const matches =
        thumbFilter !== "none" &&
        (button.dataset.scope === thumbFilter ||
          button.dataset.bucket === thumbFilter);
      button.classList.toggle("is-filtered", matches);
    }
    loadItems();
  }

  // ---------- 모달 폼 ----------
  // 옵션을 가진 select를 만들고 "- 선택-" 자리표시자를 포함해 옵션을 채웁니다.
  function makeEmptySelect() {
    const select = document.createElement("select");
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "- 선택 -";
    select.append(empty);
    return select;
  }

  // emptyLabel: 첫 번째 자리표시자 문구(기본 "- 선택-", 툴바 셀렉터는 "전체" 문구 사용)
  function fillSelectOptions(select, options, selectedValue, emptyLabel = "- 선택 -") {
    if (!select) return;
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = emptyLabel;
    select.replaceChildren(empty);
    for (const option of options || []) {
      const optionEl = document.createElement("option");
      optionEl.value = option.value;
      optionEl.textContent = option.label;
      select.append(optionEl);
    }
    if (selectedValue !== undefined) select.value = selectedValue;
  }

  // 라인 위젯 연동: 라인이 바뀌면 해당 라인의 분임조만 옵션으로 바꾸고 선택은 해제합니다.
  function fillSdwtOptions(line, selectedValue) {
    const select = document.getElementById("tm-field-sdwt");
    if (!select || !modalMeta) return;
    const values = line ? (modalMeta.sdwt_by_line[line] || []) : (modalMeta.sdwts || []);
    fillSelectOptions(
      select,
      values.map((value) => ({ value, label: value })),
      selectedValue,
    );
  }

  // 툴바 라인/분임조 셀렉터: 모달과 같은 옵션 데이터를 사용합니다.
  // (부서/개인 화면 동일 구성 — 요소가 없으면 아무 일도 하지 않습니다)
  function fillToolbarLineOptions() {
    if (!lineFilterSelect || !modalMeta) return;
    fillSelectOptions(
      lineFilterSelect,
      (modalMeta.lines || []).map((value) => ({ value, label: value })),
      filterLine,
      "라인 전체",
    );
  }

  // 라인 선택에 맞춰 분임조 옵션을 좁힙니다(라인 미선택 시 전체 분임조).
  function fillToolbarSdwtOptions() {
    if (!sdwtFilterSelect || !modalMeta) return;
    const values = filterLine
      ? (modalMeta.sdwt_by_line[filterLine] || [])
      : (modalMeta.sdwts || []);
    fillSelectOptions(
      sdwtFilterSelect,
      values.map((value) => ({ value, label: value })),
      filterSdwt,
      "분임조 전체",
    );
  }

  function fillToolbarOrgOptions() {
    fillToolbarLineOptions();
    fillToolbarSdwtOptions();
  }

  // 툴바 소속(라인/분임조)·키워드 필터를 해제합니다.
  // 썸네일 필터 버튼 클릭 시 호출되어 표 목록이 서버 필터(썸네일 개수와
  // 같은 기준)와 정확히 일치하도록 합니다. (페이지 진입 시 자동 적용되는
  // 접속자 소속 필터가 목록을 접어서 썸네일 개수와 어긋나 보이는 문제 방지)
  function clearToolbarFilters() {
    filterLine = "";
    filterSdwt = "";
    if (lineFilterSelect) lineFilterSelect.value = "";
    if (sdwtFilterSelect) {
      fillToolbarSdwtOptions(); // 라인 미선택 상태로 분임조 옵션 전체 복원
      sdwtFilterSelect.value = "";
    }
    if (filterInput) filterInput.value = "";
    if (filterClear) filterClear.hidden = true;
    filterKeywords = [];
    currentPage = 1;
  }

  // 페이지 첫 진입 시 접속자 소속 라인/분임조를 툴바 필터 기본값으로 적용합니다.
  // (모달 옵션 로드가 끝난 뒤 1회만 실행되고, 이후에는 사용자가 자유롭게 변경)
  let toolbarOrgApplied = false;

  function applyToolbarOrgDefaults() {
    if (!lineFilterSelect || !sdwtFilterSelect || !modalMeta || toolbarOrgApplied) return;
    toolbarOrgApplied = true;
    const defaults = modalMeta.defaults || {};
    // 옵션 목록에 실제로 존재하는 값만 필터로 지정합니다.
    if (defaults.line && (modalMeta.lines || []).includes(defaults.line)) {
      filterLine = defaults.line;
    }
    const sdwtValues = filterLine
      ? (modalMeta.sdwt_by_line[filterLine] || [])
      : (modalMeta.sdwts || []);
    if (defaults.sdwt && sdwtValues.includes(defaults.sdwt)) {
      filterSdwt = defaults.sdwt;
    }
    fillToolbarOrgOptions();
    currentPage = 1;
    render();
  }

  // 효과파악 소분류 옵션: effTree 조합에서 유니크 소분류 값만 뽑습니다.
  // 값의 앞뒤 공백을 제거합니다: 시드 정의에 공백이 섞인 값이 있어 저장값
  // (서버에서 strip됨)과 정확히 일치하지 않아 수정 모달에서 체크가
  // 보이지 않는 문제를 방지합니다. (공백 제거 후 중복도 함께 제거)
  function effAllLevel3Values() {
    const out = [];
    for (const combo of effTree) {
      const value = String(combo.eff_level3 ?? "").trim();
      if (!value || out.some((option) => option.value === value)) continue;
      out.push({ value, label: value });
    }
    return out;
  }

  // ---------- 라디오/체크박스 위젯 ----------
  // 세로 라디오 목록: 옵션은 applyModalMeta에서 나중 채웁니다.
  function buildRadioGroupField(key, wrapper) {
    const group = document.createElement("div");
    group.className = "tm-radio-group";
    group.id = `tm-field-${key}`;
    group.dataset.fieldKey = key;
    wrapper.append(group);
  }

  function fillRadioGroup(container, options, checkedValue) {
    if (!container) return;
    container.replaceChildren();
    for (const option of options || []) {
      const item = document.createElement("span");
      item.className = "tm-radio-item";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = container.id; // 같은 그룹은 같은 name을 씁니다.
      input.value = option.value;
      input.checked =
        checkedValue !== undefined && String(checkedValue) === String(option.value);
      // 라벨 텍스트 클릭으로도 선택하게 합니다(input change 이벤트로 위임).
      item.addEventListener("click", (event) => {
        if (event.target === input) return;
        if (input.checked) return;
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      item.append(input, document.createTextNode(` ${option.label}`));
      container.append(item);
    }
  }

  // 사용도구: 옵션 라디오(기타 포함) + 아래쪽 자유 입력창을 함께 둡니다.
  // 입력창은 항상 표시되되, 평시에는 disabled였다가 "기타"가 선택되면 enabled됩니다.
  function buildUseToolField(wrapper) {
    wrapper.classList.add("tm-use-tool");
    const group = document.createElement("div");
    group.className = "tm-radio-group";
    group.id = "tm-field-use_tool";
    group.dataset.fieldKey = "use_tool";
    group.addEventListener("change", syncUseToolInput);
    const text = document.createElement("input");
    text.type = "text";
    text.id = "tm-field-use_tool-text";
    text.className = "tm-use-tool-input";
    text.placeholder = "";
    text.disabled = true;
    wrapper.append(group, text);
  }

  // 사용도구 입력창 활성 상태 동기화: "기타" 라디오가 체크될 때만 활성
  function syncUseToolInput() {
    const group = document.getElementById("tm-field-use_tool");
    const text = document.getElementById("tm-field-use_tool-text");
    if (!group || !text) return;
    const checked = group.querySelector('input[type="radio"]:checked');
    const enabled = !!checked && checked.value === "etc";
    text.disabled = !enabled;
    if (!enabled) text.value = "";
  }

  // 사용도구 옵션: 라디오(기타 포함)를 다시 만들고 입력창 상태를 맞춥니다.
  function fillUseToolRadios(options) {
    fillRadioGroup(document.getElementById("tm-field-use_tool"), options);
    syncUseToolInput();
  }

  // 사용도구 저장값 읽기: 옵션 라디오 값, "기타"이면 자유 입력 텍스트
  function readUseToolValue() {
    const group = document.getElementById("tm-field-use_tool");
    const checked = group ? group.querySelector('input[type="radio"]:checked') : null;
    if (!checked) return "";
    if (checked.value !== "etc") return checked.value;
    const text = document.getElementById("tm-field-use_tool-text");
    return text ? String(text.value ?? "").trim() : "";
  }

  // 효과파악 선택: 고정 크기 상자 안에 소분류 체크박스(단일 선택, 오버플로 스크롤)
  function buildEffBoxField(wrapper) {
    const box = document.createElement("div");
    box.className = "tm-eff-box";
    box.id = "tm-field-eff_level3";
    box.dataset.fieldKey = "eff_level3";
    // 단일 선택: 하나를 체크하면 나머지는 체크 해제되고,
    // 체크된 것을 다시 클릭하면 선택이 해제됩니다(빈 선택 허용).
    box.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.matches('input[type="checkbox"]')) return;
      if (target.checked) {
        for (const other of box.querySelectorAll('input[type="checkbox"]')) {
          if (other !== target) other.checked = false;
        }
      }
      syncEffPath(); // 체크/해제 모두 라벨 오른쪽 경로 갱신
    });
    wrapper.append(box);
  }

  // 효과파악 라벨 오른쪽: 선택된 소분류의 경로를 "level1 > level2 > level3"로 표시.
  // 선택이 없으면 공백. 조합 표에서 못 찾으면 소분류 값만 표시합니다.
  function syncEffPath() {
    const box = document.getElementById("tm-field-eff_level3");
    const path = document.getElementById("tm-eff-path");
    if (!box || !path) return;
    const checked = box.querySelector('input[type="checkbox"]:checked');
    if (!checked) {
      path.textContent = "";
      return;
    }
    const value = String(checked.value).trim();
    const combo = effTree.find(
      (item) => String(item.eff_level3 ?? "").trim() === value,
    );
    path.textContent = combo
      ? `${combo.eff_level1} > ${combo.eff_level2} > ${combo.eff_level3}`
      : value;
  }

  // 효과파악 선택 상자를 트리의 유니크 소분류 값으로 만들고 저장값을 체크합니다.
  function fillEffBox(checkedValue) {
    const box = document.getElementById("tm-field-eff_level3");
    if (!box) return;
    box.replaceChildren();
    const values = effAllLevel3Values();
    if (values.length === 0) {
      const empty = document.createElement("div");
      empty.className = "tm-picker-empty";
      empty.textContent = "효과파악 항목이 없습니다.";
      box.append(empty);
      return;
    }
    for (const item of values) {
      const label = document.createElement("span");
      label.className = "tm-eff-item";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = item.value;
      // 저장값(서버 strip 후)과 옵션값의 공백 차이를 고려해
      // 앞뒤 공백을 제거한 뒤 비교합니다.
      input.checked =
        String(item.value).trim() === String(checkedValue ?? "").trim();
      // 라벨 텍스트 클릭으로도 체크 토글(input change 이벤트로 위임)
      label.addEventListener("click", (event) => {
        if (event.target === input) return;
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      label.append(input, document.createTextNode(` ${item.label}`));
      box.append(label);
    }
  }

  // 공동작업자 복수 선택 히든 패널: 제목 행과 설명 행 사이에 두고,
  // 입력창 클릭으로 열고 외부 클릭으로 닫습니다(.tm-picker-open 클래스로 CSS 트랜지션).
  function buildCoworkerPanel() {
    const panel = document.createElement("div");
    panel.id = "tm-coworker-picker";
    panel.className = "tm-picker"; // 기본은 닫힘 상태
    return panel;
  }

  function renderCoworkerOptions() {
    const panel = document.getElementById("tm-coworker-picker");
    if (!panel || !modalMeta) return;
    panel.replaceChildren();
    const coworkers = modalMeta.coworkers || [];
    if (coworkers.length === 0) {
      const empty = document.createElement("div");
      empty.className = "tm-picker-empty";
      empty.textContent = "동일 분임조 사용자가 없습니다.";
      panel.append(empty);
      return;
    }
    for (const coworker of coworkers) {
      const row = document.createElement("span");
      row.className = "tm-picker-item";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = coworker.id;
      box.checked = coworkerIds.includes(coworker.id);
      const apply = () => {
        if (box.checked) {
          if (!coworkerIds.includes(coworker.id)) coworkerIds.push(coworker.id);
        } else {
          coworkerIds = coworkerIds.filter((id) => id !== coworker.id);
        }
        syncCoworkerDisplay();
      };
      box.addEventListener("change", apply);
      row.addEventListener("click", (event) => {
        if (event.target === box) return; // 체크박스 클릭은 change 이벤트로 처리
        box.checked = !box.checked;
        apply();
      });
      row.append(box, document.createTextNode(` ${coworker.name || coworker.id}`));
      panel.append(row);
    }
  }

  function toggleCoworkerPanel() {
    const panel = document.getElementById("tm-coworker-picker");
    if (!panel) return;
    const opening = !panel.classList.contains("tm-picker-open");
    // 열기 전에 내용을 채웁니다: 나타나는 애니메이션 중에도 내용이 보이도록.
    if (opening) renderCoworkerOptions();
    panel.classList.toggle("tm-picker-open", opening);
  }

  // 공동작업자 표시: 3명 이하이면 전부 나열하고, 3명 초과 시 "첫 이름외 x명"으로
  // 축약합니다(x = 나머지 인원 수, 예: 5명 선택 시 "한국외 4명").
  // 저장값은 전체 id 목록 그대로이며, tip은 표 풍선(title)용 전체 이름 목록입니다.
  const COWORKER_DISPLAY_MAX = 3; // 입력창에 나열할 이름 최대 개수
  function formatCoworkerNames(allNames) {
    if (allNames.length <= COWORKER_DISPLAY_MAX) {
      return { text: allNames.join(", "), tip: "" };
    }
    return {
      text: `${allNames[0]}외 ${allNames.length - 1}명`,
      tip: allNames.join(", "),
    };
  }
  function syncCoworkerDisplay() {
    const input = document.getElementById("tm-field-co-worker");
    if (!input) return;
    const names = (modalMeta && modalMeta.names) || {};
    const allNames = coworkerIds.map((id) => names[id] || id);
    input.value = formatCoworkerNames(allNames).text;
  }

  // 코드 저장 컬럼(우선순위/상태/사용도구 등)은 한글 라벨로 표시합니다.
  function displayCellText(key, value) {
    if (value === null || value === undefined || value === "") return "-";
    const map = labelMaps[key];
    if (map && map[value]) return map[value];
    return String(value);
  }

  // 필드별 부가 이벤트: 라인->분임조 옵션, 년도->과제번호.
  function wireFieldEvents(key, input) {
    if (key === "line") {
      input.addEventListener("change", () => fillSdwtOptions(input.value, ""));
    } else if (key === "year") {
      input.addEventListener("change", () => {
        if (editingRowId === null) refreshTaskNo();
      });
    }
  }

  // 라벨 위 + 입력창 아래 한 필드(레이블) 요소를 만들어 반환합니다.
  // widthClass가 있으면 레이아웃 폭 클래스, textareaClass는 축소 높이 텍스트영역에 붙입니다.
  function buildField(key, widthClass, textareaClass) {
    const field = FORM_FIELDS[key];
    // 라디오/사용도구/효과파악 위젯은 래퍼를 label이 아닌 div로 만들어,
    // 캡션이나 상자 배경 클릭이 첫 번째 라디오/체크박스로 전달되지 않게 합니다.
    const wrapper = document.createElement(
      field.widget === "radio" ||
        field.widget === "usetool" ||
        field.widget === "effbox"
        ? "div"
        : "label",
    );
    // 래퍼 전용 커스텀 클래스 .tm-fw-<key>: 컨트롤 폭은 CSS 전용 블록에서 조정
    wrapper.className = `${
      widthClass ? `tm-form-field ${widthClass}` : "tm-form-field"
    } tm-fw-${key}`;
    const caption = document.createElement("span");
    caption.textContent = field.label;
    if (field.required) {
      const requiredMark = document.createElement("em");
      requiredMark.className = "tm-required";
      requiredMark.textContent = " *";
      caption.append(requiredMark);
    }
    if (field.widget === "effbox") {
      // 효과파악 라벨 행: 라벨(좌) + 선택 경로 level1>level2>level3(우측 정렬, 회색)
      const head = document.createElement("div");
      head.className = "tm-eff-head";
      head.append(caption);
      const path = document.createElement("span");
      path.className = "tm-eff-path";
      path.id = "tm-eff-path";
      head.append(path);
      wrapper.append(head);
    } else {
      wrapper.append(caption);
    }

    let input;
    if (field.type === "textarea") {
      input = document.createElement("textarea");
      input.rows = 2;
      if (textareaClass) input.classList.add(textareaClass);
    } else if (field.widget === "usetool") {
      buildUseToolField(wrapper);
      return wrapper;
    } else if (field.widget === "radio") {
      buildRadioGroupField(key, wrapper);
      return wrapper;
    } else if (field.widget === "effbox") {
      buildEffBoxField(wrapper);
      return wrapper;
    } else if (field.widget === "owner") {
      input = document.createElement("input");
      input.type = "text";
      input.disabled = true;
    } else if (field.widget === "coworker") {
      input = document.createElement("input");
      input.type = "text";
      input.readOnly = true;
      // placeholder 없이: 입력창 클릭으로 패널을 엽니다.
      input.addEventListener("click", toggleCoworkerPanel);
      // 입력창과 패널 밖을 클릭하면 패널을 닫습니다.
      document.addEventListener("click", (event) => {
        const panel = document.getElementById("tm-coworker-picker");
        if (!panel || !panel.classList.contains("tm-picker-open")) return;
        if (input.contains(event.target) || panel.contains(event.target)) return;
        panel.classList.remove("tm-picker-open");
      });
    } else if (field.widget === "select") {
      input = makeEmptySelect();
    } else {
      input = document.createElement("input");
      input.type = field.type || "text";
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.disabled) input.disabled = true;
      if (field.readonly) input.readOnly = true;
      // 자동 생성되는 과제번호는 길이가 길어 글꼴을 줄여 잘림을 막습니다.
      if (field.readonly) input.classList.add("tm-long-readonly");
    }
    input.id = `tm-field-${key}`;
    input.dataset.fieldKey = key;
    // 입력부 전용 커스텀 클래스 .tm-f-<key>: 내부 스타일(패딩/글꼴/테두리)은 CSS 전용 블록에서 조정
    input.classList.add(`tm-f-${key}`);
    if (field.required) input.required = true;
    wrapper.append(input);
    wireFieldEvents(key, input);
    return wrapper;
  }

  function buildSpacer(direction) {
    const spacer = document.createElement("div");
    spacer.className = direction === "v" ? "tm-spacer-v" : "tm-spacer-h";
    return spacer;
  }

  // 모달 폼 레이아웃:
  //  1행  라인/분임조/계획년도/생성일자 (좌) + 과제번호 (우)
  //  2행  과제 제목(전폭) + 과제 담당자/공동 작업자 (우)
  //  (2행과 3행 사이에 공동작업자 선택 히든 박스)
  //  3행  상단: 과제설명/문제점확인, 해결방법(아이디어) 텍스트영역 가로 배치
  //       하단: 우선순위/과제상태/사용도구 라디오 목록 + 효과파악 선택 상자 가로 배치
  //       (두 행의 그룹 간 간격은 tm-ta-row/tm-code-row 클래스로 각각 조정)
  function buildFormFields() {
    formFields.replaceChildren();

    const fieldset = document.createElement("fieldset");
    fieldset.className = "tm-form-group";

    // ---- 1행 ----
    const row1 = document.createElement("div");
    row1.className = "tm-row tm-row-between tm-mb";
    const row1Left = document.createElement("div");
    row1Left.className = "tm-inline-group";
    for (const [key, width] of [
      ["line", ""],
      ["sdwt", ""],
      ["year", ""],
      ["cre_date", ""],
    ]) {
      row1Left.append(buildField(key, width));
    }
    const row1Right = document.createElement("div");
    row1Right.className = "tm-inline-group";
    // 자동 생성 과제번호(년+월일+id+일련 3자리)가 잘리지 않도록 넉넉한 폭
    row1Right.append(buildField("task_no", ""));
    row1.append(row1Left, row1Right);
    fieldset.append(row1);

    // ---- 2행 ----
    const row2 = document.createElement("div");
    row2.className = "tm-row tm-row-between tm-mb";
    const subjectWrap = document.createElement("div");
    subjectWrap.className = "tm-grow";
    subjectWrap.append(buildField("subject", "tm-w100p"));
    const row2Right = document.createElement("div");
    row2Right.className = "tm-inline-group";
    row2Right.append(buildField("owner", ""), buildField("co-worker", ""));
    row2.append(subjectWrap, buildSpacer("h"), row2Right);
    fieldset.append(row2);

    // 공동작업자 선택 히든 박스: 제목 행과 설명 행 사이에 배치
    fieldset.append(buildCoworkerPanel());

    fieldset.append(buildSpacer("v"));

    // ---- 3행 ----
    const taRow = document.createElement("div");
    taRow.className = "tm-row tm-row-start tm-mb tm-ta-row";
    for (const key of ["error_define", "howto"]) {
      taRow.append(buildField(key, "tm-grow", "tm-ta-sm"));
    }

    const codeRow = document.createElement("div");
    codeRow.className = "tm-row tm-row-start tm-code-row";
    for (const key of ["priority", "status", "use_tool"]) {
      codeRow.append(buildField(key, ""));
    }
    // 사용도구와 효과파악 선택 사이 간격 조절용 spacer(tm-code-spacer 폭은 별도 조정)
    const codeSpacer = document.createElement("div");
    codeSpacer.className = "tm-code-spacer";
    codeRow.append(codeSpacer, buildField("eff_level3", "tm-eff-col"));

    fieldset.append(taRow, codeRow);

    formFields.append(fieldset);
  }

  function fillForm(row) {
    // 모달을 열 때 공동작업자 패널은 항상 닫힌 상태로 시작합니다.
    const coworkerPanel = document.getElementById("tm-coworker-picker");
    if (coworkerPanel) coworkerPanel.classList.remove("tm-picker-open");

    // 특수 위젯이 아닌 필드는 값만 채웁니다.
    for (const key of Object.keys(FORM_FIELDS)) {
      if (SPECIAL_FIELD_KEYS.has(key)) continue;
      const input = document.getElementById(`tm-field-${key}`);
      if (!input) continue;
      input.value = row ? (row[key] ?? "") : "";
    }

    // 라인/분임조: 옵션을 채우고 기본 선택을 반영합니다.
    //  - 추가 모드: 사용자 소속 라인/분임조를 기본 선택
    //  - 수정 모드: 저장된 라인에 해당하는 분임조만 옵션으로 보여주고 저장값 선택
    const lineSelect = document.getElementById("tm-field-line");
    if (modalMeta) {
      const defaults = modalMeta.defaults || {};
      if (row) {
        fillSdwtOptions(row.line || "", row.sdwt || "");
      } else {
        fillSdwtOptions("", "");
      }
      if (lineSelect) lineSelect.value = row ? (row.line || "") : (defaults.line || "");
      const sdwtSelect = document.getElementById("tm-field-sdwt");
      if (sdwtSelect) sdwtSelect.value = row ? (row.sdwt || "") : (defaults.sdwt || "");
    }

    // 과제주인: 화면에는 이름, 저장에는 id
    ownerValue = (row ? String(row.owner || "") : "") || userId;
    const names = (modalMeta && modalMeta.names) || {};
    const ownerInput = document.getElementById("tm-field-owner");
    if (ownerInput) ownerInput.value = names[ownerValue] || ownerValue;

    // 공동작업자: 화면에는 이름, 저장에는 id 목록
    coworkerIds = row
      ? String(row["co-worker"] || "")
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
      : [];
    syncCoworkerDisplay();

    // 우선순위/과제상태: 저장값에 해당하는 라디오를 체크합니다.
    // 추가 모드에서는 과제상태가 "시작전"(ready)으로 기본 선택됩니다.
    for (const key of ["priority", "status"]) {
      const group = document.getElementById(`tm-field-${key}`);
      if (!group) continue;
      let checked = row ? String(row[key] ?? "") : "";
      if (!row && FORM_FIELDS[key].default) checked = FORM_FIELDS[key].default;
      for (const radio of group.querySelectorAll('input[type="radio"]')) {
        radio.checked = radio.value === checked;
        // 초기에는 미설정으로 시작하도록 한다
      }
    }

    // 사용도구: 저장값이 옵션이면 해당 라디오,
    // 옵션 외 자유 기록이면 "기타" 라디오 + 입력창에 텍스트를 보여줍니다.
    const toolValue = row ? String(row.use_tool ?? "") : "";
    const toolGroup = document.getElementById("tm-field-use_tool");
    if (toolGroup) {
      const radios = [...toolGroup.querySelectorAll('input[type="radio"]')];
      let target = toolValue;
      if (toolValue && !radios.some((radio) => radio.value === toolValue)) {
        target = "etc";
        const toolText = document.getElementById("tm-field-use_tool-text");
        if (toolText) toolText.value = toolValue;
      }
      for (const radio of radios) radio.checked = radio.value === target;
      syncUseToolInput();
    }

    fillEffBox(row ? String(row.eff_level3 ?? "") : "");
    syncEffPath(); // 수정 모드: 저장값에 해당하는 경로도 라벨 오른쪽에 표시

    if (!row) {
      // 추가 모드 기본값: 생성일자는 오늘(비활성), 계획년도는 목표년도 입력값(없으면 올해)
      // toISOString은 UTC 기준이라 자정 무렵 날짜가 어긋날 수 있어 로컬 날짜를 씁니다.
      const today = new Date();
      const iso = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, "0"),
        String(today.getDate()).padStart(2, "0"),
      ].join("-");
      const creDate = document.getElementById("tm-field-cre_date");
      const year = document.getElementById("tm-field-year");
      if (creDate && !creDate.value) creDate.value = iso;
      // 조회모드 바에 세팅한 목표년도 값이 있으면 계획년도 기본값으로 사용합니다.
      const goalYear = goalYearInput ? String(goalYearInput.value ?? "").trim() : "";
      if (year && !year.value) year.value = goalYear || String(today.getFullYear());
    }
  }

  function collectFormValues() {
    const values = {};
    for (const key of Object.keys(FORM_FIELDS)) {
      if (key === "owner") {
        values.owner = ownerValue;
        continue;
      }
      if (key === "co-worker") {
        values[key] = coworkerIds.join(",");
        continue;
      }
      if (key === "use_tool") {
        values[key] = readUseToolValue();
        continue;
      }
      if (key === "priority" || key === "status") {
        const group = document.getElementById(`tm-field-${key}`);
        const checked = group
          ? group.querySelector('input[type="radio"]:checked')
          : null;
        values[key] = checked ? String(checked.value) : "";
        continue;
      }
      if (key === "eff_level3") {
        const box = document.getElementById("tm-field-eff_level3");
        const checked = box
          ? box.querySelector('input[type="checkbox"]:checked')
          : null;
        const value3 = checked ? String(checked.value).trim() : "";
        values[key] = value3;
        // 저장 시 선택된 소분류에 해당하는 대/중분류도 함께 조회해 저장합니다.
        // 소분류 선택이 없으면 세 항목 모두 빈 값으로 저장됩니다.
        const combo = value3
          ? effTree.find((item) => String(item.eff_level3 ?? "").trim() === value3)
          : null;
        values.eff_level1 = combo ? String(combo.eff_level1 ?? "") : "";
        values.eff_level2 = combo ? String(combo.eff_level2 ?? "") : "";
        continue;
      }
      const input = document.getElementById(`tm-field-${key}`);
      if (!input) continue;
      values[key] = String(input.value ?? "").trim();
    }
    return values;
  }

  // 모달 옵션 데이터(modal_options + 효과파악 목록)는 한 번만 받아 캐싱합니다.
  function ensureModalData() {
    if (!modalMetaPromise) {
      modalMetaPromise = window.requestJson(`${API_BASE}/modal_options`)
        .then((data) => {
          modalMeta = data;
        })
        .catch((error) => {
          modalMetaPromise = null; // 실패 시 다음에 열 때 다시 시도합니다.
          throw error;
        });
    }
    if (!effTreePromise) {
      effTreePromise = window.requestJson("/task_manager/api/eff_levels")
        .then((data) => {
          effTree = data.options || [];
        })
        .catch((error) => {
          effTreePromise = null;
          throw error;
        });
    }
    return Promise.all([modalMetaPromise, effTreePromise]);
  }

  // modalMeta를 폼 옵션과 코드->라벨 표시 매핑에 반영합니다.
  function applyModalMeta() {
    if (!modalMeta) return;
    const toOptions = (values) =>
      (values || []).map((value) => ({ value, label: value }));
    fillSelectOptions(
      document.getElementById("tm-field-line"),
      toOptions(modalMeta.lines),
    );
    for (const key of ["priority", "status"]) {
      const optionsKey = FORM_FIELDS[key].optionsKey;
      fillRadioGroup(
        document.getElementById(`tm-field-${key}`),
        (modalMeta.options || {})[optionsKey] || [],
      );
    }
    fillUseToolRadios((modalMeta.options || {}).use_tool || []);
    labelMaps = {};
    for (const [key, options] of Object.entries(modalMeta.options || {})) {
      const map = {};
      for (const option of options) map[option.value] = option.label;
      labelMaps[key] = map;
    }
    render();
  }

  // 과제번호 계산: 계획년도+생성일자+과제담당자id+일련번호3자리
  async function refreshTaskNo() {
    const input = document.getElementById("tm-field-task_no");
    const yearInput = document.getElementById("tm-field-year");
    if (!input || !yearInput) return;
    const year = yearInput.value || "";
    try {
      const data = await window.requestJson(
        `${API_BASE}/next_task_no?year=${encodeURIComponent(year)}`,
      );
      if (yearInput.value !== year) return; // 그 사이 년도가 바뀌면 무시합니다.
      input.value = data.task_no || "";
    } catch (error) {
      // 계산에 실패하면 기존 번호를 유지합니다.
    }
  }

  async function openFormModal(row) {
    try {
      await ensureModalData();
    } catch (error) {
      window.showToast(`모달 옵션을 불러오지 못했습니다: ${error.message}`, true);
    }
    editingRowId = row ? row.row_id : null;
    formTitle.textContent = row ? "과제 수정" : "과제 추가";
    applyModalMeta();
    fillToolbarOrgOptions(); // 옵션 재시도 성공 시 툴바 셀렉터도 맞춥니다.
    applyToolbarOrgDefaults(); // 첫 진입 필터가 아직 미적용이면 접속자 소속으로 채웁니다.
    fillForm(row || null);
    clearMessage();
    formModal.showModal();
    const firstInput = formFields.querySelector(
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
    );
    if (firstInput) firstInput.focus();
    if (editingRowId === null) refreshTaskNo();
  }

  function closeFormModal() {
    formModal.close();
    editingRowId = null;
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    // 추가 모드: 저장 직전에 현재 년도 기준 과제번호를 다시 계산합니다.
    if (editingRowId === null) await refreshTaskNo();
    const values = collectFormValues();
    if (!values.task_no) {
      window.showToast("과제 번호는 필수 입력입니다.", true);
      return;
    }
    const submitButton = document.getElementById("tm-form-submit");
    submitButton.disabled = true;
    try {
      if (editingRowId === null) {
        await window.requestJson(`${API_BASE}/add`, {
          method: "POST",
          body: JSON.stringify(values),
        });
        window.showToast("과제를 추가했습니다.");
      } else {
        await window.requestJson(`${API_BASE}/update/${editingRowId}`, {
          method: "PUT",
          body: JSON.stringify(values),
        });
        window.showToast("과제를 수정했습니다.");
      }
      closeFormModal();
      await loadItems();
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      submitButton.disabled = false;
    }
  }

  // ---------- 삭제 ----------
  async function deleteSingle(item) {
    const label = item.task_no || item.row_id;
    if (!window.confirm(`${label} 과제를 삭제할까요?`)) {
      return;
    }
    try {
      await window.requestJson(`${API_BASE}/delete`, {
        method: "POST",
        body: JSON.stringify({ row_ids: [item.row_id] }),
      });
      window.showToast("과제를 삭제했습니다.");
      await loadItems();
    } catch (error) {
      window.showToast(error.message, true);
    }
  }

  async function handleBulkDelete() {
    if (selectedNos.size === 0) {
      setMessage("삭제할 행을 체크하세요.", true);
      return;
    }
    const rowIds = [...selectedNos];
    try {
      await window.requestJson(`${API_BASE}/delete`, {
        method: "POST",
        body: JSON.stringify({ row_ids: rowIds }),
      });
      selectedNos = new Set();
      setMode("view");
      window.showToast("선택한 과제를 삭제했습니다.");
      await loadItems();
    } catch (error) {
      setMessage(error.message, true);
    }
  }

  function handleCancel() {
    selectedNos = new Set();
    setMode("view");
    render();
  }

  // ---------- 목표년도(parameters 테이블 target_year) ----------
  const TARGET_YEAR_API = "/task_manager/api/params/target_year";

  // 조회 상태의 값 표시 단원에 입력값을 반영합니다.
  function updateGoalYearValueDisplay() {
    if (!goalYearValue || !goalYearInput) return;
    goalYearValue.textContent = String(goalYearInput.value ?? "").trim() || "-";
  }

  // 조회 <-> 수정 상태 전환: 수정 상태면 인풋+수정 버튼이 애니메이션으로 펼쳐집니다.
  function setGoalYearEditing(editing) {
    if (!goalYearGroup) return;
    goalYearGroup.classList.toggle("editing", editing);
  }

  // 목표년도(라벨/값) 트리거: 수정 상태로 전환한 뒤 인풋으로 포커스합니다.
  function openGoalYearEditing() {
    setGoalYearEditing(true);
    if (goalYearInput) goalYearInput.focus();
  }

  // 페이지 진입 시 저장된 목표년도를 입력창과 값 표시에 채웁니다.
  async function loadTargetYear() {
    if (!goalYearInput) return;
    try {
      const data = await window.requestJson(TARGET_YEAR_API);
      const value = String(data.value ?? "").trim();
      if (value) goalYearInput.value = value;
      updateGoalYearValueDisplay();
    } catch (error) {
      // 조회 실패 시 입력창은 비워 두고, 수정/저장으로 다시 확인합니다.
      updateGoalYearValueDisplay();
    }
  }

  // 목표년도를 YYYY(숫자 4자리) 형식으로 검증한 뒤 서버에 저장합니다.
  // 저장에 성공하면 값 표시를 갱신하고 인풋+수정 버튼을 애니메이션으로 접습니다.
  async function saveTargetYear() {
    if (!goalYearInput || !goalYearSaveButton) return;
    const value = String(goalYearInput.value ?? "").trim();
    if (!/^\d{4}$/.test(value)) {
      window.showToast("목표년도는 YYYY 형식(숫자 4자리)만 저장할 수 있습니다.", true);
      goalYearInput.focus();
      return;
    }
    goalYearSaveButton.disabled = true;
    try {
      await window.requestJson(TARGET_YEAR_API, {
        method: "PUT",
        body: JSON.stringify({ value }),
      });
      window.showToast("목표년도를 저장했습니다.");
      updateGoalYearValueDisplay();
      setGoalYearEditing(false);
      // (목표년도는 과제추가 모달 계획년도 기본값에만 쓰입니다 —
      //  간트 차트 기준년도는 선택 과제의 task_no 앞 4자리에서 결정됩니다.)
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      goalYearSaveButton.disabled = false;
    }
  }

  // ---------- 이벤트 등록 ----------
  // 간트 차트 생성기에서 날짜 저장 시 목록 캐시를 맞춰 갱신합니다.
  document.addEventListener("tm:gantt-saved", () => {
    loadItems();
  });

  addButton.addEventListener("click", () => openFormModal(null));

  deleteButton.addEventListener("click", () => {
    selectedNos = new Set();
    setMode("delete");
    render();
  });

  saveButton.addEventListener("click", () => {
    if (mode === "delete") {
      handleBulkDelete();
    }
  });

  cancelButton.addEventListener("click", handleCancel);

  form.addEventListener("submit", handleFormSubmit);
  formCancelButton.addEventListener("click", () => closeFormModal());

  filterInput.addEventListener("input", () => {
    // 입력마다 즉시 필터링하면 불필요한 렌더링이 많아 디바운스를 둡니다.
    window.clearTimeout(filterTimer);
    filterTimer = window.setTimeout(applyFilter, 200);
  });

  filterInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      window.clearTimeout(filterTimer);
      applyFilter();
    }
  });

  filterClear.addEventListener("click", () => {
    filterInput.value = "";
    filterClear.hidden = true;
    window.clearTimeout(filterTimer);
    applyFilter();
    filterInput.focus();
  });

  // 라인/분임조 필터 셀렉터(개인 화면에만 요소가 존재)
  if (lineFilterSelect) {
    lineFilterSelect.addEventListener("change", () => {
      filterLine = lineFilterSelect.value;
      filterSdwt = ""; // 라인이 바뀌면 분임조 선택을 해제합니다.
      fillToolbarSdwtOptions(); // 선택된 라인의 분임조만 옵션으로 갱신
      currentPage = 1;
      render();
    });
  }
  if (sdwtFilterSelect) {
    sdwtFilterSelect.addEventListener("change", () => {
      filterSdwt = sdwtFilterSelect.value;
      currentPage = 1;
      render();
    });
  }

  // 목표년도(라벨/값) 클릭·Enter/Space: 수정 상태로 전환(인풋+수정 버튼 펼침)
  for (const trigger of [goalYearLabel, goalYearValue]) {
    if (!trigger) continue;
    trigger.addEventListener("click", openGoalYearEditing);
    trigger.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openGoalYearEditing();
      }
    });
  }

  // 목표년도 수정 버튼(저장 동작) + 입력창에서 Enter 키
  if (goalYearSaveButton) {
    goalYearSaveButton.addEventListener("click", saveTargetYear);
  }
  if (goalYearInput) {
    goalYearInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveTargetYear();
      }
    });
  }

  for (const radio of document.querySelectorAll('input[name="tm-logic"]')) {
    radio.addEventListener("change", () => {
      if (radio.checked) {
        filterLogic = radio.value;
        currentPage = 1;
        render();
      }
    });
  }

  // 페이저 컨트롤(부서 화면에는 없음 — null 가드로 안전 처리)
  if (pageSizeSelect) {
    pageSizeSelect.addEventListener("change", () => {
      pageSize = Number(pageSizeSelect.value) || 20;
      currentPage = 1;
      render();
    });
  }

  if (pageFirstButton) pageFirstButton.addEventListener("click", () => goToPage(1));
  if (pagePrevButton) pagePrevButton.addEventListener("click", () => goToPage(currentPage - 1));
  if (pageNextButton) pageNextButton.addEventListener("click", () => goToPage(currentPage + 1));
  if (pageLastButton) pageLastButton.addEventListener("click", () => goToPage(getTotalPages()));

  // 요약 썸네일 버튼: 내 업무/협업은 집계 범위를 전환하고, 세 상태 칸은
  // 해당 상태 그룹으로 목록을 필터합니다. 필터는 토글로 해제하지 않습니다.
  // (개인 화면에만 존재)
  for (const button of document.querySelectorAll(".tm-thumb-scope")) {
    button.addEventListener("click", () => {
      const scope = button.dataset.scope || "";
      const filter = scope || button.dataset.bucket || "";
      if (scope) applyThumbScope(scope, true);
      setThumbFilter(filter);
    });
  }

  // 관리자 보기 체크박스(관리자 전용): 체크 시 전체 과제 목록 조회 대상
  const adminViewCheck = document.getElementById("tm-admin-view");
  if (adminViewCheck) {
    adminViewCheck.addEventListener("change", () => {
      adminView = adminViewCheck.checked;
      loadItems();
    });
  }

  // ---------- 초기화 ----------
  function init() {
    buildFormFields();
    renderFieldOptions();
    setMode("view");
    loadItems();
    loadTargetYear();
    // 표의 코드 컬럼을 한글 라벨로 그리기 위해 옵션을 미리 받아 둡니다.
    ensureModalData()
      .then(() => {
        applyModalMeta();
        fillToolbarOrgOptions();
        applyToolbarOrgDefaults();
      })
      .catch(() => {
        // 실패하면 모달을 열 때 다시 시도합니다.
      });
  }

  init();
})();
