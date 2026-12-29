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
  // 툴바 조직 필터: 부서/개인 화면 모두 동일한 서식으로 설치되어 있다
  // (요소 없는 화면을 대비해 null 안전 처리는 유지)
  const lineFilterSelect = document.getElementById("tm-line-filter");
  // 계획연도 필터(부서 화면 전용): 조회된 목록의 year 컬럼으로 옵션을 만듭니다.
  const yearFilterSelect = document.getElementById("tm-year-filter");
  const sdwtFilterSelect = document.getElementById("tm-sdwt-filter");
  // 표 헤더 "목표" 그룹 칸: 선택된 계획연도의 뒷자리 2개를 "27 목표" 형식으로 보여줍니다.
  // (년도는 툴바 계획연도 필터 기준 — 부서 화면에만 존재, 개인 화면은 null 안전 no-op)
  const goalHeadCell = document.getElementById("tm-goal-head");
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
  // 거절 버튼(받은 과제 요청 컨텍스트에서만 표시 — 부서 화면에는 요소가 없어 null)
  const formRejectButton = document.getElementById("tm-form-reject");
  // 새로 배정 받은 TASK 배너(개인 화면 전용 — 부서 화면에서는 null, 안전 처리)
  const requestBanner = document.getElementById("tm-request-banner");

  // ---------- 상태 ----------
  let items = [];
  let mode = "view"; // "view" | "delete"
  let selectedNos = new Set();
  let filterKeywords = [];
  let filterLogic = "or";
  let filterFields = new Set(SEARCH_FIELDS.map((field) => field.key));
  let filterLine = ""; // 라인 필터(툴바 셀렉터, 페이지 진입 시 접속자 소속 기본값)
  let filterYear = ""; // 계획연도 필터(툴바 셀렉터, 페이지 진입 시 오늘이 속한 해 기본값)
  let filterSdwt = ""; // 분임조 필터(선택된 라인의 하위 옵션만)
  let currentPage = 1;
  // 페이지별 행 수 초기값: 행 수 셀렉터의 선택값(HTML selected)을 읽습니다.
  // (셀렉터를 쓰지 않는 경우 대비 20 폴백)
  let pageSize = Number(pageSizeSelect && pageSizeSelect.value) || 20;
  let editingRowId = null; // null=추가, 숫자=수정
  // 받은 과제 요청 컨텍스트(폼 모달): null=일반 추가/수정, {taskNo}=요청 수락 플로우
  // (거절 버튼 표시 + 저장=수락 — handleFormSubmit이 가로채 accept_request 호출)
  let requestContext = null;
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
  // 개인 화면: 조회 범위 셀렉터(관리자 모드에서만 템플릿이 렌더 — 부서 화면
  // 과 개인 모드에는 요소가 없으므로 null 가드 사용). '전체'(기본)=모든 과제
  // (옛 관리자 보기 체크와 동일), 분임원 이름 선택=그 사람이 과제주인인 업무
  // 조회. 썸네일 칸1 라벨('전체 업무'/'ooo 업무')과 집계도 이를 따릅니다.
  const sdwtMemberSelect = document.getElementById("tm-sdwt-member");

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
        // 담당자 칸이 "배정중(ooo)"인 과제(배정 요청 진행중): 요청 대상
        // 이름으로도 검색합니다(owner가 비어 있을 때만 — 목록 API 주석 필드).
        if (!String(row[field] || "")) {
          const pendingName = String(row.request_owner_name || "").toLowerCase();
          if (pendingName && pendingName.includes(lower)) {
            return true;
          }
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
  // 기본 정렬: dept_flag=Y(부서과제) 행은 항상 맨 위로 (사용자 요청).
  // (개인 화면에 dept_flag가 있음. 부서 화면 행은 이 필드가 없어 양쪽 "" → 재정렬 안 됨)
  function makeTaskRowComparator() {
    const rankMaps = {
      priority: sortRankMap("priority"),
      status: sortRankMap("status"),
    };
    return (a, b) => {
      // dept_flag=Y 우선: Y=0 / 나머지=1 — 복합 정렬 키보다 먼저 비교
      const ay = String(a.dept_flag ?? "") === "Y" ? 0 : 1;
      const by = String(b.dept_flag ?? "") === "Y" ? 0 : 1;
      if (ay !== by) return ay - by;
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

  // 필터가 적용된 전체 목록(계획연도/라인/분임조 셀렉터 + 키워드 OR/AND)
  function getVisibleItems() {
    let list = items;
    if (filterYear) {
      list = list.filter((row) => String(row.year ?? "") === filterYear);
    }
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
    const base = showLineSdwtColumns()
      ? [...LINE_SDWT_COLUMNS, ...TABLE_COLUMNS]
      : TABLE_COLUMNS;
    // 개인 화면: 맨 왼쪽 부서과제 뱃지 컬럼(badge: true — 헤더 정렬 UI 없음).
    // dept_flag=Y 행은 이 칸에 dept_badge.svg를 보여주고(renderDataRow),
    // 기본 정렬에서 Y 행이 맨 위로 온다(makeTaskRowComparator).
    if (TABLE === "task_indi") {
      return [{ key: "dept_badge", label: "", badge: true }, ...base];
    }
    return base;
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
      // 뱃지 컬럼(개인 화면 맨 왼쪽): 헤더는 빈칸, 정렬 UI 없음
      if (column.badge) {
        th.className = "tm-th-badge";
        row.append(th);
        continue;
      }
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
      // 뱃지 컬럼(개인 화면 맨 왼쪽): dept_flag=Y 행만 dept_badge.svg 표시
      if (column.badge) {
        td.classList.add("tm-td-badge");
        if (String(item.dept_flag ?? "") === "Y") {
          const img = document.createElement("img");
          img.src = "/static/imgs/dept_badge.svg";
          img.className = "tm-dept-badge";
          img.alt = "부서과제";
          img.title = "부서과제";
          td.append(img);
        }
        row.append(td);
        continue;
      }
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
        // 배정중인 과제(owner 없음 + 배정 요청 진행중): 목록 API가 주석한
        // request_owner_name으로 "배정중(요청대상 이름)"(파랑)으로 표시합니다.
        const names = (modalMeta && modalMeta.names) || {};
        const ownerValue = String(item.owner || "");
        if (ownerValue) {
          td.textContent = names[ownerValue] || ownerValue;
        } else {
          const pendingName = String(item.request_owner_name || "").trim();
          if (pendingName) {
            td.textContent = `배정중(${pendingName})`;
            td.classList.add("tm-owner-assigning");
            td.title = "과제 배정 수락대기";
          } else {
            td.textContent = "-";
          }
        }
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
  // - tbody#tm-task-list: 그룹(과제)별 데이터 행 + 맨 아래 "새로운 업무 추가하기" 템플릿 행
  // - 행 구조: DB 행 1개 = 표의 "항목" 1개 = 물리 행 2개(위 계획 행 + 아래 실적 행).
  //   group_no로 그룹핑하며, 식별 컬럼(라인/분임조/계획년도/생성일/효과1~3/과제제목)은
  //   그룹 행 수만큼 rowSpan으로 병합됩니다(생성일은 표 끝 — 기존 생성시각 자리 —
  //   에 그려지되 그룹 병합은 유지).
  //   항목별 컬럼(단위/BM/BM기간/목표/도전/과제번호/중요도/가중치/담당자/납기/상태/진도/
  //   최종수정시각)은 2행씩 병합, 계획 행만(월 목표 + 구분 "목표"), 실적 행만(월 실적 + 구분 "실적").
  // - 하단 [새로운 업무 추가하기] 버튼: 부서 과제 1건(새 그룹)을 추가합니다. DB 행은 COL_TASK_DEPT와 매칭되며
  //   과제번호는 서버가 자동 발급합니다(계획년도+생성일+분임조[특수문자 제거]
  //   +일련번호 3자리). 툴바에서 분임조를 선택했다면 새 행은 그 분임조가 기본값입니다.
  // - 데이터 행은 편집 가능한 행입니다: 각 칸에 룰별 컨트롤(셀렉트/입력/텍스트영역
  //   /버튼)을 설치하고, 값이 바뀌면 자동 저장(PUT update)합니다. 식별 컬럼(그룹 병합)은
  //   그룹 안 모든 항목에 함께 저장됩니다.
  //   개인 화면에는 이 tbody가 없어 아래 함수들은 모두 null 안전 no-op입니다.
  const deptTbody = document.getElementById("tm-task-list");
  // HTML에 정적으로 적힌 템플릿 행은 참조로 잡아 두고,
  // 다시 그릴 때마다 데이터 행 뒤에 맨 아래로 다시 붙입니다.
  const deptTemplateRow = deptTbody ? deptTbody.querySelector("tr") : null;
  // 컬럼 숨김 클래스(dept-hide-org)를 토글할 표 래퍼(.dept-task-list)
  const deptWrap = deptTbody ? deptTbody.closest(".dept-task-list") : null;
  // colgroup과 그 col 요소들(템플릿 순서 29개 col = 1~29번 컬럼): applyDeptColumns가
  // 컬럼 숨김 상태에 따라 재구성합니다 — col은 순서대로 컬럼에 매핑되므로, 셀이
  // 숨겨지며 표가 재배치될 때 숨겨진 컬럼의 col을 함께 제거해야 매핑이 어긋나지
  // 않습니다 (placeholder col: 라인/분임조/계획연도/단위~구분 — 너비는 th 규칙,
  //  클래스는 식별용; 서브컬럼 col: 대/중/소분류·BM/기간·경영/도전 + 월 col
  //  dept-cw-m1~m12(각 월 개별 너비) — 개별 너비 규칙 있음. 생성일/최종수정시각/
  //  과제번호는 표 끝(30~34번)이라 col이 없습니다(과제번호는 맨 뒤 — 사용자 지시).
  //  상세: tm_fullscreen_area.css "컬럼 크기(고정) — 직접 조정 영역" 블록).
  const deptColGroup = deptWrap ? deptWrap.querySelector("colgroup") : null;
  const deptCols = deptColGroup ? Array.from(deptColGroup.children) : [];
  let deptAdding = false; // [새로운 업무 추가하기] 버튼 중복 제출 방지

  // ---------- 컬럼 보이기/숨김 통합 적용 (조직 필터 / 월분기 토글 / 간단히보기) ----------
  // 상태 원천 세 가지:
  // - 라인/분임조: showLineSdwtColumns() (툴바 필터 규칙: 하나라도 "전체"면 표시)
  //   → dept-hide-org 클래스로 헤더 1행 첫 두 칸 숨김
  // - 월/분기: deptHiddenMonths (숨겨진 월 번호 1~12 수집, 버튼세트 토글)
  // - 간단히보기: deptSimpleHidden (4개 컬럼 숨김 여부)
  // applyDeptColumns()가 세 상태 모두를 표와 버튼 눌러짐 상태에 한 번에 반영합니다.
  // 데이터 행은 render()마다 새로 만들어지므로 render()에서 매번 호출합니다.
  // 버튼 눌러짐(is-on) 상태 = 해당 컬럼이 "보이는" 상태(사용자 지시: 로딩 시
  // 토글 컬럼(1~12월+간단히보기 4개)은 모두 숨겨 두고, 누르는 버튼만큼 컬럼이
  // 보입니다). 최초 로딩에는 모든 버튼이 해제 상태 + 토글 컬럼 모두 숨김.
  const SIMPLE_VIEW_KEYS = ["year", "cre_date", "task_no", "updated_at"];
  // 초기 로딩: 1~12월 모두 숨김(버튼을 누르는 만큼 보이게 — 사용자 지시).
  const deptHiddenMonths = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  // 초기 로딩: 간단히보기 4개 컬럼(계획년도/생성일/과제번호/최종수정시각)
  // 숨김(누르면 보이게 — 사용자 지시). (생성시각 컬럼은 표에서 제거됨.)
  let deptSimpleHidden = true;
  const deptColToggle = document.getElementById("tm-col-toggle");

  function deptMonthShown(month) {
    return !deptHiddenMonths.has(month);
  }

  // 숨김 상태를 표와 버튼에 반영합니다:
  // - 라인/분임조: dept-hide-org 클래스 (헤더는 CSS가 숨김)
  // - 월: 헤더 2행 th + 데이터 행 td (data-month) 표시/숨김
  // - 분기 헤더(colspan=3): 보여지는 월 수만큼 colspan 축소, 0이면 통째로 숨김
  // - 구분(exec): 월별/분기 view와 함께 표시 — 보여지는 월이 하나라도 있으면
  //   표시, 모두 숨김이면 숨김(평소에 숨김 — 사용자 지시; 2-3)
  // - 가중치(weight): 관리자 이상(super/admin)만 표시, 일반 사용자는 숨김
  //   (사용자 지시; 2-4)
  // - 간단히보기: 헤더 th + 데이터 행 td (data-simple) 표시/숨김
  // - 템플릿 행: 첫/마지막 칸 colSpan에서 각 숨김 상태만큼 차감
  //   (첫 칸 범위 11칸 안 간단히보기 1개: 계획연도 — 과제번호는 맨 뒤로 이동,
  //    마지막 칸 범위 22칸 안: 과제번호/생성일/최종수정시각 + 구분(숨겨질 때 1))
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
    // 2-3) 구분(exec) 컬럼(사용자 지시): 평소에 숨김 — 월별/분기 view와 함께 표시.
    //   보여지는 월이 하나라도 있으면 표시, 모두 숨김이면 숨김: 실적보기(마스터 —
    //   12개월 전체)/월별보기(월 버튼)/쿼터보기(분기 버튼) 중 어느 것으로든 월이
    //   켜지면 구분 컬럼이 함께 나타나고, 월이 모두 숨겨지면 다시 사라집니다.
    //   (간단히보기와 무관 — 구분은 간단히보기 4개 컬럼에 포함되지 않습니다.)
    const execShown = deptHiddenMonths.size < 12;
    const execDisplay = execShown ? "" : "none";
    for (const el of deptWrap.querySelectorAll('[data-col="exec"]')) {
      el.style.display = execDisplay;
    }
    // 2-4) 가중치(weight) 컬럼(사용자 지시): 관리자 이상(super/admin)만 표시.
    //   일반 사용자는 헤더 th + 데이터 행 td(data-col="weight")를 통째로 숨깁니다
    //   (col은 아래 colgroup 재구성에서 제거, 템플릿 행 colSpan은 마지막 칸에서 차감).
    const weightShown = isAdmin;
    const weightDisplay = weightShown ? "" : "none";
    for (const el of deptWrap.querySelectorAll('[data-col="weight"]')) {
      el.style.display = weightDisplay;
    }
    // 3) 간단히보기 컬럼
    for (const key of SIMPLE_VIEW_KEYS) {
      const display = deptSimpleHidden ? "none" : "";
      for (const el of deptWrap.querySelectorAll(`[data-simple="${key}"]`)) {
        el.style.display = display;
      }
    }
    // 3-2) colgroup: 숨겨지는 컬럼의 col을 제거합니다(col↔컬럼 매핑 유지).
    // col은 템플릿 순서대로 컬럼에 매핑되는데, 셀이 숨겨지면 표가 재배치되어
    // 컬럼이 앞으로 당겨집니다 — col을 같이 제거하지 않으면 매핑이 어긋나므로
    // 매번 보이는 col 목록만 colgroup에 다시 붙입니다(재배치와 일치).
    // - 라인/분임조 col: 조직 필터(hideOrg)로 숨겨질 때 제거
    // - 계획연도 col: 간단히보기(deptSimpleHidden)로 숨겨질 때 제거
    //   (생성일/최종수정시각/과제번호는 col이 없습니다 — 표 끝이라 숨겨지면 컬럼이
    //    통째로 사라짐; 과제번호는 맨 뒤 컬럼 — 사용자 지시)
    // - 월 col(dept-cw-m1~m12): 해당 월이 숨겨질 때 제거(각 월 개별 너비 규칙)
    // - 구분 col(dept-cw-exec): 구분 컬럼이 숨겨질 때 제거(보여지는 월 없음 — 2-3)
    // - 가중치 col(dept-cw-weight): 일반 사용자에게서 제거(관리자 이상만 표시 — 2-4)
    // - 서브컬럼(대/중/소분류·BM/기간·경영/도전)·나머지 placeholder col:
    //   숨겨지지 않음 → 항상 유지
    if (deptColGroup) {
      for (const col of deptCols) col.remove();
      for (const col of deptCols) {
        if (col.classList.contains("dept-cw-line") || col.classList.contains("dept-cw-sdwt")) {
          if (!hideOrg) deptColGroup.append(col);
        } else if (col.classList.contains("dept-cw-year")) {
          if (!deptSimpleHidden) deptColGroup.append(col);
        } else if (col.classList.contains("dept-cw-exec")) {
          if (execShown) deptColGroup.append(col);
        } else if (col.classList.contains("dept-cw-weight")) {
          if (weightShown) deptColGroup.append(col); // 가중치: 관리자 이상만(col 유지)
        } else {
          const monthMatch = col.className.match(/^dept-cw-m(\d+)$/);
          if (monthMatch) {
            if (deptMonthShown(Number(monthMatch[1]))) deptColGroup.append(col);
          } else {
            deptColGroup.append(col);
          }
        }
      }
    }
    // 4) 템플릿 행 colSpan (숨김 상태만큼 차감)
    if (deptTemplateRow) {
      const cells = deptTemplateRow.querySelectorAll("td");
      const firstCell = cells[0];
      const lastCell = cells[cells.length - 1];
      if (firstCell) {
        // 첫 칸 범위: 라인/분임조/계획연도/과제분류(3)/BM(2)/목표(2)/단위 = 11칸
        // (과제번호는 표 맨 뒤로 이동, 생성일은 표 끝) — 조직필터 2, 간단히보기(계획연도) 1 차감
        firstCell.colSpan = 11 - (hideOrg ? 2 : 0) - (deptSimpleHidden ? 1 : 0);
      }
      if (lastCell) {
        // 마지막 칸 범위: 중요도/가중치/담당자/납기/구분 + 12개월 + 상태/진도/
        // 생성일/최종수정시각/과제번호 = 22칸 — 월/간단히보기(과제번호/생성일/
        // 최종수정시각) 3/구분(숨겨질 때 1)/가중치(일반 사용자, 숨겨질 때 1) 차감
        lastCell.colSpan = 22 - deptHiddenMonths.size - (deptSimpleHidden ? 3 : 0) - (execShown ? 0 : 1) - (weightShown ? 0 : 1);
      }
    }
    // 5) 버튼 눌러짐 상태: 눌러짐(is-on) = 해당 컬럼이 보이는 상태(사용자 지시:
    //    로딩 시 모두 숨김, 누르는 버튼만큼 보임). 월=해당 월 보임, 분기=분기
    //    3개월 전부 보임, 마스터=12개월 전부 보임(숨김 없음), 간단히보기=4개
    //    컬럼 보임. 최초 로딩(모두 숨김)에는 모든 버튼이 해제 상태.
    if (deptColToggle) {
      for (const button of deptColToggle.querySelectorAll(".tm-ct-month")) {
        const on = deptMonthShown(Number(button.dataset.month));
        button.classList.toggle("is-on", on);
        button.setAttribute("aria-pressed", String(on));
      }
      for (const button of deptColToggle.querySelectorAll(".tm-ct-quarter")) {
        const quarter = Number(button.dataset.quarter);
        let allShown = true;
        for (let offset = 1; offset <= 3; offset += 1) {
          if (!deptMonthShown((quarter - 1) * 3 + offset)) allShown = false;
        }
        button.classList.toggle("is-on", allShown);
        button.setAttribute("aria-pressed", String(allShown));
      }
      const master = deptColToggle.querySelector(".tm-ct-master");
      if (master) {
        const on = deptHiddenMonths.size === 0;
        master.classList.toggle("is-on", on);
        master.setAttribute("aria-pressed", String(on));
      }
      const simple = deptColToggle.querySelector(".tm-ct-simple");
      if (simple) {
        const on = !deptSimpleHidden;
        simple.classList.toggle("is-on", on);
        simple.setAttribute("aria-pressed", String(on));
        // 캡션 토글: 문구가 "누르면 할 동작"을 나타내며 클릭마다 바뀝니다 —
        // 4개 컬럼이 숨겨져 있으면(간단한 보기) "자세히보기"(누르면 컬럼 보임),
        // 보여지고 있으면(자세한 보기) "간단히보기"(누르면 컬럼 숨김).
        // 로딩 시(컬럼 숨김) 문구는 "자세히보기"입니다.
        simple.textContent = deptSimpleHidden ? "자세히보기" : "간단히보기";
      }
    }
    // 6) 진행 중인 업무(subject) 컬럼: 남는 너비 채움 — 컬럼 보이기/숨김이
    //    바뀌면 나머지 컬럼의 합이 달라지므로 매번 다시 계산합니다.
    applyDeptSubjectFill();
  }

  // ---------- 진행 중인 업무(subject) 컬럼: 남는 너비 채우기 (사용자 지시) ----------
  // 표 너비(width: max-content = 컬럼 너비들의 합)가 화면(.dept-task-list)보다
  // 좁을 때 남는 너비를 subject 컬럼이 채웁니다(표 동작 방식은 그대로 — subject
  // 컬럼 너비만 조정).
  // JS로 계산하는 이유: table-layout: fixed에서 Chrome은 th의 min-width/max-width를
  // "남는 너비 분배"에 반영하지 않습니다(지정 width 컬럼만 반영) — 순수 CSS로는
  // min-width 하한 + 남는 너비 채움을 동시에 줄 수 없습니다(헤드리스 Chrome 실측:
  // min-width: 400px여도 남는 너비 분배에서 98px까지 수축).
  // 계산:
  //   1) 하한/상한은 CSS 규칙(th.dept-cw-subject의 min-width/max-width)에서 읽습니다
  //      — 사용자는 CSS에서 값만 조정(이 함수는 그 값을 바꾸지 않습니다).
  //   2) 나머지 컬럼 합 = 표 너비 − subject 너비(다른 컬럼은 모두 고정 너비라
  //      측정값이 항상 동일 — 반복 호출에도 안정적, 실측 검증됨).
  //   3) subject 너비 = clamp(래퍼 clientWidth − 나머지 합, 하한, 상한) →
  //      inline style.width로 적용(fixed 레이아웃은 헤더 1행 th 너비를 사용).
  // 결과: 화면이 넓으면 subject가 남는 너비를 전부 채워 표 = 래퍼 너비(가로
  // 스크롤 없음), 좁으면 하한(400px) 유지 → 표가 래퍼보다 넓어져 .dept-task-list의
  // overflow-x: auto가 가로 스크롤합니다(기존 동작). 상한(max-width)이 있으면 표가
  // 래퍼보다 좁을 수 있어 오른쪽 여백이 생깁니다(상한 의도: subject가 무한히
  // 커지지 않음). max-width: none(줄 삭제)이면 상한 없이 항상 채웁니다.
  // 호출 시점: applyDeptColumns 끝(렌더/토글마다) + 창 크기 변경(resize).
  function applyDeptSubjectFill() {
    if (!deptWrap) return; // 개인 화면(부서 표 없음)은 no-op
    const table = deptWrap.querySelector(".dept_task-table");
    const subjectTh = deptWrap.querySelector('thead th[data-col="subject"]');
    if (!table || !subjectTh) return;
    // 하한/상한: CSS 규칙 값 읽기(미지정 → 하한 0 / 상한 없음)
    const cs = getComputedStyle(subjectTh);
    const minW = parseFloat(cs.minWidth) || 0;
    const maxRaw = parseFloat(cs.maxWidth);
    const cap = Number.isFinite(maxRaw) ? maxRaw : Infinity;
    // 나머지 컬럼 너비 합: 표(width: max-content — 압축 없음) − subject
    const others =
      table.getBoundingClientRect().width - subjectTh.getBoundingClientRect().width;
    // subject = clamp(남는 너비, 하한, 상한) — floor: 소수점 초과로 표가 래퍼보다
    // 1px 넓어져 불필요한 가로 스크롤이 생기는 것을 방지
    let w = Math.floor(deptWrap.clientWidth - others);
    if (w < minW) w = minW;
    if (w > cap) w = cap;
    subjectTh.style.width = w + "px";
  }
  // 창 크기 변경: 래퍼(clientWidth) 너비가 바뀌므로 다시 계산합니다
  // (부서 표가 없는 화면은 deptWrap이 없어 no-op — deptDDPosition의 resize
  //  등록과 같은 패턴).
  window.addEventListener("resize", applyDeptSubjectFill);

  // ---------- [편집모드/보기모드] 토글 (부서 화면 #tm-add 전용) ----------
  // 부서 화면의 #tm-add 버튼(원래 "과제추가" — 과제추가 모달을 열었음)을 편집모드
  // 토글로 재사용합니다:
  // - 보기모드(기본): 편집 컨트롤([새로운 업무 추가하기] 템플릿 행 / 새 카드 / 개인업무 / 취소 X /
  //   카드 저장·수정·삭제 아이콘)를 .dept-task-list.dept-view-mode 클래스로
  //   모두 숨기고(CSS) 버튼 문구는 "편집모드"로 표시합니다.
  //   (라벨(과제제목)·담당자/요청 상태는 표시 정보라 양쪽 모드 모두 표시)
  //   분류/라인 등 병합 칸도 보기모드에서만 적용됩니다(renderDeptBody —
  //   세로 rowSpan + 중분류=소분류 가로 병합).
  // - 편집모드: 편집 컨트롤 모두 표시, 버튼 문구 "보기모드". 모든 셀은 그룹별
  //   개별 칸으로 분리 표시됩니다(병합 없음 — 토글 시 render()로 재렌더).
  // 개인 화면(task_indi)은 기존 동작(#tm-add = 과제추가 모달 열기) 유지 —
  // dept-view-mode 클래스가 붙지 않으며 applyDeptEditMode는 no-op입니다.
  let deptEditMode = false; // false = 보기모드(기본)

  // 편집모드 상태를 표 래퍼 클래스 + 슬라이드 토글 + 편집 잠금에 반영합니다.
  function applyDeptEditMode() {
    if (TABLE !== "task_dept" || !deptWrap) return; // 개인 화면/부서 표 없음: no-op
    deptWrap.classList.toggle("dept-view-mode", !deptEditMode);
    // 슬라이드 토글(#tm-add = .tm-mode-switch): thumb 위치(.is-edit → 오른쪽)
    // + 활성 세그먼트(.is-active/aria-pressed) 갱신.
    if (addButton) {
      addButton.classList.toggle("is-edit", deptEditMode);
      for (const opt of addButton.querySelectorAll(".tm-mode-opt")) {
        const active = (opt.dataset.mode === "edit") === deptEditMode;
        opt.classList.toggle("is-active", active);
        opt.setAttribute("aria-pressed", String(active));
      }
    }
    // 보기모드 편집 잠금: 모든 편집 컨트롤(select/날짜/input/카드 input)을
    // 비활성/활성 토글합니다(보기모드=읽기 전용, 편집모드=수정 가능).
    applyDeptEditLock();
  }

  function toggleDeptEditMode() {
    deptEditMode = !deptEditMode;
    applyDeptEditMode();
    // 모드에 맞춰 표 재렌더(사용자 지시: 병합은 보기모드에서만 표시, 편집모드는
    // 모든 셀이 개별 칸): renderDeptBody가 deptEditMode를 보고 병합 블록 계산
    // 여부를 결정합니다. 새 행의 컨트롤 잠금은 renderDeptBody 끝의
    // applyDeptEditLock이 반영합니다(보기모드=비활성, 편집모드=활성).
    render();
  }

  // ---------- 보기모드 편집 잠금 (select/날짜/input 읽기 전용) ----------
  // 보기모드(기본)에서 부서 표의 모든 편집 가능 컨트롤을 비활성화합니다:
  // select(효과1~3 종속 셀렉터/단위/중요도/상태/담당자), 날짜(납기),
  // 숫자·텍스트 입력(BM/목표/도전/가중치/월 목표·실적/BM기간), 카드 input.
  // 부서 표 컨트롤는 전부 enabled 상태로 생성됩니다(상시 disabled 컨트롤 없음)라
  // 일괄 disabled 토글이 안전합니다. 편집모드로 전환하면 모두 다시 활성화됩니다.
  // 커스텀 드롭다운: 네이티브 select는 숨겨져 있고 트리거 버튼이 실제 컨트롤인데,
  // select.disabled 변경은 MutationObserver가 트리거에 동기화합니다. 여기서는
  // 동기 반영을 위해 트리거를 직접 설정하고 열려 있던 팝업도 닫습니다.
  function applyDeptEditLock() {
    if (TABLE !== "task_dept" || !deptTbody) return; // 개인 화면/부서 표 없음: no-op
    const lock = !deptEditMode; // 보기모드 = 잠금(비활성)
    for (const el of deptTbody.querySelectorAll("select, input, textarea")) {
      el.disabled = lock;
    }
    // 커스텀 드롭다운 트리거: 열려 있던 팝업 닫기 + 비활성 상태 직접 반영.
    deptDDClose();
    for (const trigger of deptTbody.querySelectorAll(".dept-dd-trigger")) {
      trigger.disabled = lock;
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
        // 간단히보기: 계획년도/생성일/과제번호/최종수정시각
        // 4개 컬럼을 보이기/숨김 토글합니다.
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
  // 성공/실패를 true/false로 돌려줍니다(카드 저장 등이 실패 시 표시를 되돌리는 데 사용).
  async function deptSaveFields(item, payload) {
    try {
      await window.requestJson(`${API_BASE}/update/${item.row_id}`, {
        method: "PUT",
        body: JSON.stringify({ dept_task_no: item.dept_task_no, ...payload }),
      });
      Object.assign(item, payload);
      return true;
    } catch (error) {
      window.showToast(`저장하지 못했습니다: ${error.message}`, true);
      return false;
    }
  }

  // ---------- 그룹(과제+액션아이템) 삭제 / 식별값 일괄 저장 ----------
  // 삭제 버튼은 과제제목 칸(그룹 병합 칸)에 있습니다: 병합 칸은 "한 과제"를
  // 대표하므로 클릭 한 번으로 그룹 전체(과제+파생된 액션아이템)를 삭제합니다.
  // 경고 → 확인 → 삭제 API(POST /delete, row_ids 다수) → 목록 재조회로 표 다시 그리기.
  // 개인 화면 deleteSingle과 동일한 패턴(requestJson이 CSRF 토큰 처리).
  // 권한 없는 과제가 하나라도 있으면 서버가 403을 돌려주고 토스트로 알립니다.
  async function deptDeleteGroup(group) {
    const rowIds = group.items.map((item) => item.row_id);
    const extra = group.items.length - 1;
    const message =
      extra > 0
        ? `이 과제와 파생된 액션아이템 ${extra}개가 모두 삭제됩니다. 삭제하시겠습니까?`
        : "해당 행이 모두 삭제됩니다. 삭제하시겠습니까?";
    if (!window.confirm(message)) return;
    try {
      await window.requestJson(`${API_BASE}/delete`, {
        method: "POST",
        body: JSON.stringify({ row_ids: rowIds }),
      });
      window.showToast("해당 과제를 삭제했습니다.");
      await loadItems();
    } catch (error) {
      window.showToast(error.message, true);
    }
  }

  // 식별 컬럼(그룹 병합 칸) 값 변경: 그룹 안 모든 항목에 저장합니다.
  // 병합 칸은 "한 과제"를 대표하므로 제목/효과 변경은 파생 항목 모두에게
  // 함께 반영됩니다(필터로 그룹이 나뉘어 보여도 식별값이 어긋나지 않게).
  async function deptSaveGroupFields(group, payload) {
    // deptSaveFields는 실패를 내부적으로 잡아 토스트로 알리므로(예외 던지지 않음)
    // 묶음 전송(Promise.all)에도 안전합니다.
    await Promise.all(
      group.items.map((item) => deptSaveFields(item, payload)),
    );
  }

  // 그룹 여러 개에 같은 payload 일괄 저장(대/중분류 병합 칸 편집):
  // 병합 칸은 블록 전체를 대표하므로 편집이 블록 안 모든 그룹에 함께
  // 반영됩니다(가려진 그룹의 값이 표시값과 어긋나 다음 그리기에서 블록이
  // 쪼개지는 것 방지). 순차 전송(실패 시 토스트 순서가 명확).
  async function deptSaveGroupsFields(groups, payload) {
    for (const group of groups) {
      await deptSaveGroupFields(group, payload);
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

  // 변경 시 자동 저장되는 숫자 입력(BM/가중치/목표/도전/월 목표·실적)
  function deptNumber(value, onCommit) {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.value = value ?? "";
    input.addEventListener("change", () => onCommit(input.value));
    return input;
  }

  // 변경 시 자동 저장되는 텍스트 입력(BM기간 bm_date — 기간 텍스트 자유 입력)
  function deptText(value, onCommit) {
    const input = document.createElement("input");
    input.type = "text";
    input.value = String(value ?? "");
    input.addEventListener("change", () => onCommit(input.value));
    return input;
  }

  // 변경 시 자동 저장되는 날짜 입력(납기 target_date)
  // 값 형식은 YYYY-MM-DD — 저장값이 그 형식이 아니면 빈칸으로 표시됩니다.
  function deptDate(value, onCommit) {
    const input = document.createElement("input");
    input.type = "date";
    input.value = String(value ?? "");
    input.addEventListener("change", () => onCommit(input.value));
    return input;
  }

  // ---------- 부서 표 셀렉터: 커스텀 드롭다운 ----------
  // 네이티브 <select>는 CSS로 잡을 수 없는 것이 두 가지 있습니다:
  //   1) 포커싱/선택 시 브라우저가 그리는 포커스 테두리(아웃라인)
  //   2) 옵션 리스트(팝업)의 테두리 색상 — OS가 드로잉
  // 그래서 [트리거 버튼] + [본드에 붙는 옵션 리스트 팝업] 커스텀 컴포넌트로 교체합니다.
  // 사용자 요청: 포커싱/선택 시 테두리 숨김, 옵션 리스트 테두리는 진하게.
  // 네이티브 select는 숨김(value/change 이벤트의 원천)으로 남깁니다 —
  // 기존 change 리스너(변경 시 자동 저장, 효과 종속 셀렉트)는 수정 없이 동작합니다.
  // 팝업은 표의 overflow-x:auto에 잘리지 않도록 본드에 붙이고 position:fixed로 배치합니다.

  let deptDDOpen = null; // 열려 있는 드롭다운 { select, trigger, popup, pick }
  let deptDDSeq = 0;     // 옵션 id 일련번호(aria-activedescendant용)
  let deptDDPickAt = 0;  // 옵션 선택 시각 — Space 키업 중복 activation 방지용

  // 트리거 라벨/비활성 상태 동기화: 현재 선택 옵션의 라벨을 보여줍니다.
  function deptDDSync(trigger, select) {
    const label = trigger.querySelector(".dept-dd-label");
    const option = select.selectedOptions ? select.selectedOptions[0] : null;
    if (label) label.textContent = option ? option.textContent : "";
    trigger.disabled = select.disabled;
    trigger.setAttribute(
      "aria-expanded",
      deptDDOpen && deptDDOpen.select === select ? "true" : "false",
    );
  }

  function deptDDClose() {
    if (!deptDDOpen) return;
    const { trigger, popup } = deptDDOpen;
    deptDDOpen = null;
    popup.remove();
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
  }

  // 팝업 위치: 트리거 바로 아래(공간 부족하면 위), 폭은 트리거보다 좁지 않게.
  function deptDDPosition() {
    if (!deptDDOpen) return;
    const { trigger, popup } = deptDDOpen;
    const rect = trigger.getBoundingClientRect();
    // 트리거가 숨겨졌거나(컬럼 토글) 화면 밖이면 팝업 닫기
    if (
      (rect.width === 0 && rect.height === 0) ||
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      deptDDClose();
      return;
    }
    popup.style.minWidth = Math.max(rect.width, 120) + "px";
    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < 140 && rect.top > spaceBelow) {
      // 아래 공간이 부족하면 위로 펼침
      popup.style.top = "auto";
      popup.style.bottom = window.innerHeight - rect.top + 2 + "px";
    } else {
      popup.style.bottom = "auto";
      popup.style.top = rect.bottom + 2 + "px";
    }
    let left = rect.left;
    if (left + popup.offsetWidth > window.innerWidth - 4) {
      left = Math.max(4, window.innerWidth - popup.offsetWidth - 4);
    }
    popup.style.left = left + "px";
  }

  // 키보드 활성 옵션 강조(+ 스크롤) 및 aria-activedescendant 갱신
  function deptDDSetActive(popup, index) {
    const items = popup.querySelectorAll(".dept-dd-option");
    items.forEach((item, position) => {
      item.classList.toggle("is-active", position === index);
    });
    if (!deptDDOpen) return;
    const { trigger } = deptDDOpen;
    if (index >= 0 && items[index]) {
      trigger.setAttribute("aria-activedescendant", items[index].id);
      items[index].scrollIntoView({ block: "nearest" });
    } else {
      trigger.removeAttribute("aria-activedescendant");
    }
  }

  function deptDDOpenFor(select) {
    deptDDClose(); // 다른 팝업이 열려 있으면 먼저 닫기
    const trigger = select.deptTrigger;
    if (!trigger || select.disabled) return;
    const options = Array.from(select.options);
    const popup = document.createElement("div");
    popup.className = "dept-dd-popup";
    popup.setAttribute("role", "listbox");
    // 옵션 선택: 네이티브 select에 값을 넣고 change를 발생 —
    // 기존 자동 저장/종속 셀렉트 리스너가 그대로 반응합니다.
    const pick = (index) => {
      const option = options[index];
      if (!option) return;
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      deptDDPickAt = Date.now();
      deptDDSync(trigger, select);
      deptDDClose();
      trigger.focus(); // 트리거에 포커스 유지(테두리는 CSS로 숨김)
    };
    options.forEach((option, index) => {
      deptDDSeq += 1;
      const item = document.createElement("div");
      item.className = "dept-dd-option";
      if (index === select.selectedIndex) item.classList.add("is-selected");
      item.id = "dept-dd-opt-" + deptDDSeq;
      item.setAttribute("role", "option");
      item.setAttribute(
        "aria-selected",
        index === select.selectedIndex ? "true" : "false",
      );
      item.textContent = option.textContent;
      item.addEventListener("click", () => pick(index));
      popup.append(item);
    });
    document.body.append(popup);
    deptDDOpen = { select, trigger, popup, pick };
    deptDDSetActive(popup, select.selectedIndex);
    trigger.setAttribute("aria-expanded", "true");
    deptDDPosition();
  }

  // 셀렉터 1개 강화: 네이티브는 숨기고 트리거 버튼 + 옵션 변경 감지기를 붙입니다.
  function deptDDEnhance(select) {
    if (select.dataset.deptDD === "on" || !select.parentElement) return;
    select.dataset.deptDD = "on";
    // 네이티브 셀렉트 숨김: 인라인 스타일이라 CSS 로드 상태(캐시 포함)와 무관하게
    // 확실히 숨겨집니다 — CSS의 display:none 규칙은 보조 수단입니다.
    // 탭 포커스/스크린리더에서도 제외합니다.
    select.style.display = "none";
    select.setAttribute("aria-hidden", "true");
    select.tabIndex = -1;
    const wrapper = document.createElement("div");
    wrapper.className = "dept-dd";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "dept-dd-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    const label = document.createElement("span");
    label.className = "dept-dd-label";
    const caret = document.createElement("span");
    caret.className = "dept-dd-caret";
    caret.setAttribute("aria-hidden", "true");
    caret.textContent = "▾";
    trigger.append(label, caret);
    trigger.addEventListener("click", () => {
      // 옵션 방금 선택된 경우(Space 키업 중복 activation) 다시 열지 않습니다.
      if (Date.now() - deptDDPickAt < 300) return;
      if (deptDDOpen && deptDDOpen.select === select) {
        deptDDClose();
        return;
      }
      deptDDOpenFor(select);
    });
    wrapper.append(trigger);
    select.parentElement.insertBefore(wrapper, select);
    select.deptTrigger = trigger;
    trigger.deptSelect = select;
    // 옵션 재채움(fillDeptSelect)/disabled 변경 → 트리거 라벨 동기화
    const observer = new MutationObserver(() => deptDDSync(trigger, select));
    observer.observe(select, {
      childList: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
    deptDDSync(trigger, select);
  }

  // 표의 셀렉터 전부 강화 — renderDeptBody가 새 행을 그린 뒤 호출합니다.
  function deptDDEnhanceAll() {
    if (!deptTbody) return;
    deptDDClose(); // 행이 다시 그려졌으므로 열려 있던 팝업은 닫습니다.
    for (const select of deptTbody.querySelectorAll("select")) {
      deptDDEnhance(select);
    }
  }

  // 전역 이벤트(한 번 등록): 바깥 클릭/스크롤/리사이즈/키보드.
  // 개인 화면(deptTbody 없음)에는 등록하지 않습니다.
  if (deptTbody) {
    document.addEventListener(
      "mousedown",
      (event) => {
        if (!deptDDOpen) return;
        if (
          event.target.closest(".dept-dd-trigger") ||
          event.target.closest(".dept-dd-popup")
        ) {
          return;
        }
        deptDDClose();
      },
      true,
    );
    // capture 스크롤: 표 가로 스크롤 컨테이너와 창 스크롤 모두 잡습니다.
    window.addEventListener(
      "scroll",
      () => {
        if (!deptDDOpen) return;
        if (!deptDDOpen.trigger.isConnected) {
          deptDDClose();
          return;
        }
        deptDDPosition();
      },
      true,
    );
    window.addEventListener("resize", () => deptDDPosition());
    document.addEventListener("keydown", (event) => {
      if (!deptDDOpen) {
        // 포커스가 트리거에 있을 때 방향키로 팝업 열기
        const active = document.activeElement;
        if (
          active &&
          active.deptSelect &&
          (event.key === "ArrowDown" || event.key === "ArrowUp")
        ) {
          deptDDOpenFor(active.deptSelect);
          event.preventDefault();
        }
        return;
      }
      const { trigger, popup, pick } = deptDDOpen;
      const items = popup.querySelectorAll(".dept-dd-option");
      if (!items.length) return;
      let index = -1;
      items.forEach((item, position) => {
        if (item.classList.contains("is-active")) index = position;
      });
      if (event.key === "Escape") {
        deptDDClose();
        trigger.focus();
        event.preventDefault();
      } else if (event.key === "ArrowDown") {
        deptDDSetActive(popup, Math.min(items.length - 1, index + 1));
        event.preventDefault();
      } else if (event.key === "ArrowUp") {
        deptDDSetActive(popup, Math.max(0, index - 1));
        event.preventDefault();
      } else if (event.key === "Home") {
        deptDDSetActive(popup, 0);
        event.preventDefault();
      } else if (event.key === "End") {
        deptDDSetActive(popup, items.length - 1);
        event.preventDefault();
      } else if (event.key === "Enter" || event.key === " ") {
        pick(index);
        event.preventDefault();
      } else if (event.key === "Tab") {
        deptDDClose();
      }
    });
  }

  // 컨트롤 1개를 담은 셀을 행에 추가합니다.
  // colKey: 컬럼 이름 식별자(data-col) — CSS 컬럼 너비/스타일 분기용
  // (tm_fullscreen_area.css의 "컬럼 너비 조정" 블록과 같은 이름 사용).
  // rowSpan: 선택 — 세로 병합 칸(계획/실적 2행 또는 그룹 행 수)일 때 지정합니다.
  // colSpan: 선택 — 가로 병합 칸(중분류+소분류 값이 같을 때 한 칸이 두 컬럼을
  // 덮을 때; 사용자 지시)일 때 지정합니다.
  function addDeptControlTd(row, control, colKey, rowSpan, colSpan) {
    const td = document.createElement("td");
    if (colKey) td.dataset.col = colKey;
    if (rowSpan) td.rowSpan = rowSpan;
    if (colSpan) td.colSpan = colSpan;
    td.append(control);
    row.append(td);
    return td;
  }

  // ---------- 효과파악 종속 셀렉트 (룰 2) ----------
  // 효과파악 분류는 라인/분임조별로 설정되므로, 옵션은 편집 중인 과제의
  // 소속 범위(line/sdwt)에 속한 조합만 골라 보여줍니다.
  // 범위가 비어 있는 경우(과제에 라인/분임조가 없거나 셀렉트 미선택)에는
  // 전체 조합을 보여줍니다(구동작 유지).
  function effComboInScope(combo, scope) {
    if (!scope) return true;
    const line = String(scope.line ?? "").trim();
    const sdwt = String(scope.sdwt ?? "").trim();
    if (!line && !sdwt) return true; // 범위 불명: 옵션 전체 허용
    if (line && String(combo.line ?? "").trim() !== line) return false;
    if (sdwt && String(combo.sdwt ?? "").trim() !== sdwt) return false;
    return true;
  }

  // scope: {line, sdwt} — 생략하면 전체 조합 대상입니다.
  // effTree 조합에서 유니크 값을 뽑습니다: 효과2는 효과1로, 효과3은 효과1+2로 좁힙니다.
  function effValues(key, matches, scope) {
    const out = [];
    for (const combo of effTree) {
      if (!effComboInScope(combo, scope)) continue;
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

  // 효과1/2/3 셀렉트(종속 관계)를 그룹 병합 칸(rowSpan=그룹 행 수)에 추가합니다.
  // 그룹당 한 번만 그려집니다(식별 컬럼): 변경 시 그룹 안 모든 항목에 저장합니다 —
  // 병합 칸은 "한 과제"를 대표하므로 효과 변경이 파생 항목(액션아이템)에게도
  // 함께 반영됩니다. 상위 단계가 바뀌면 하단 옵션을 다시 만들고 비운 뒤,
  // 비워진 값을 DB에도 함께 비웁니다.
  // ---------- 대/중/소분류 병합(세로 rowSpan + 중분류=소분류 가로 병합) ----------
  // 세로 병합: 정렬 후 같은 값(비어 있지 않음)의 그룹들이 인접해 있습니다
  // (deptComputeMergeBlocks가 블록 계산): 대분류 칸은 병합 블록당 한 번 —
  // rowSpan=블록 그룹들의 물리 행(항목×2) 합, 중분류 칸은 같은 대분류 블록 내
  // 같은 eff_level2 서브블록당 한 칸, 소분류 칸은 같은 중분류 서브블록 내 같은
  // eff_level3 서브블록당 한 칸.
  // 가로 병합(사용자 지시: 중분류와 소분류 값이 같으면 한 칸으로): 중분류
  // 서브블록 전체 그룹의 eff_level3===eff_level2면 시작 그룹의 중분류 칸이
  // 두 컬럼을 함께 덮습니다(eff3Covered — colSpan=2), 블록은 소분류 칸을 그리지
  // 않습니다. 중분류 편집 시 소분류가 비워져 병합이 풀립니다(기존 저장 동작).
  // 시작 그룹이 아닌 그룹은 eff1/eff2/eff3 칸을 그리지 않습니다(이전 병합 칸이
  // 덮음 — 브라우저 자동 배치가 컬럼 정렬 유지). 병합 칸 셀렉트는 블록 전체
  // 그룹에 일괄 저장합니다(deptSaveGroupsFields) — 가려진 그룹의 값이 표시값과
  // 어긋나지 않게. mergeMeta 없으면 기존 동작(그룹 병합 + 단일 그룹 편집).
  function appendEffectSelects(row, item, group, rowSpan, mergeMeta) {
    const level1 = String(item.eff_level1 ?? "").trim();
    const level2 = String(item.eff_level2 ?? "").trim();
    const level3 = String(item.eff_level3 ?? "").trim();
    // 이 그룹의 효과파악 옵션은 이 과제의 라인/분임조에 설정된 조합으로 좁힙니다.
    const scope = {
      line: String(item.line ?? "").trim(),
      sdwt: String(item.sdwt ?? "").trim(),
    };

    const sel1 = document.createElement("select");
    const sel2 = document.createElement("select");
    const sel3 = document.createElement("select");
    fillDeptSelect(sel1, effOptions(effValues("eff_level1", null, scope)), level1);
    fillDeptSelect(
      sel2,
      effOptions(effValues("eff_level2", effMatches("eff_level1", level1), scope)),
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
          scope,
        ),
      ),
      level3,
    );

    // 병합 블록 정보: 시작 그룹만 칸을 그립니다(블록 rowSpan) — 비시작 그룹은
    // span=0(칸 생략, 이전 병합 칸이 덮음). 편집 대상 그룹 목록은 블록 전체.
    const eff1Span = mergeMeta
      ? mergeMeta.eff1Start
        ? mergeMeta.eff1Span
        : 0
      : rowSpan;
    const eff2Span = mergeMeta
      ? mergeMeta.eff2Start
        ? mergeMeta.eff2Span
        : 0
      : rowSpan;
    const eff3Span = mergeMeta
      ? mergeMeta.eff3Start
        ? mergeMeta.eff3Span
        : 0
      : rowSpan;
    const eff1Groups = (mergeMeta && mergeMeta.eff1Groups) || [group];
    const eff2Groups = (mergeMeta && mergeMeta.eff2Groups) || [group];
    const eff3Groups = (mergeMeta && mergeMeta.eff3Groups) || [group];
    // 가로 병합(사용자 지시: 중분류와 소분류 값이 같으면 한 칸으로):
    // deptComputeMergeBlocks가 중분류 블록 전체 그룹의 eff_level3===eff_level2
    // (비어 있지 않음)인 경우 블록의 모든 메타에 eff3Covered=true를 표시합니다.
    // 시작 그룹의 중분류 칸이 중분류+소분류 두 컬럼을 함께 덮습니다(colSpan=2,
    // rowSpan=블록 행 수)하고, 블록 안 그룹은 소분류 칸을 그리지 않습니다.
    // 중분류 편집 시에는 기존대로 소분류가 비워지고(다음 렌더에서) 병합이 풀립니다.
    const eff3Covered = !!(mergeMeta && mergeMeta.eff3Covered);

    sel1.addEventListener("change", () => {
      const value = sel1.value;
      fillDeptSelect(sel2, effOptions(effValues("eff_level2", effMatches("eff_level1", value), scope)), "");
      fillDeptSelect(sel3, effOptions(effValues("eff_level3", effMatches("eff_level1", value), scope)), "");
      // 대분류 변경: 병합 블록 전체 그룹에 일괄 저장(하위 단계는 함께 빔)
      deptSaveGroupsFields(eff1Groups, { eff_level1: value, eff_level2: "", eff_level3: "" });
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
            scope,
          ),
        ),
        "",
      );
      // 중분류 변경: 서브블록 전체 그룹에 일괄 저장(소분류는 함께 빔)
      deptSaveGroupsFields(eff2Groups, { eff_level2: value, eff_level3: "" });
    });
    sel3.addEventListener("change", () => {
      // 소분류 변경: 병합 블록이면 블록 전체 그룹에 일괄 저장(아니면 이 그룹만)
      deptSaveGroupsFields(eff3Groups, { eff_level3: sel3.value });
    });

    // 칸 그리기:
    // - eff3Covered(중분류===소분류 블록): 시작 그룹만 중분류 칸을 그리고
    //   colSpan=2로 소분류 컬럼까지 덮습니다(두 값이 같아 한 칸으로 표시 —
    //   사용자 지시). 비시작 그룹은 eff2Span=0이라 아무 칸도 그리지 않습니다.
    // - 그 외: eff1/eff2/eff3 각각 세로 병합에 가려지면(span=0) 생략합니다.
    // - 보기모드 전용: 각 분류 셀 왼쪽 위아래(▲ 위·▼ 아래 세로 스택)에 삼각형 정렬 버튼 추가
    //   (deptAddReorderButtons — 대/중/소분류 블록 수동 정렬, 편집모드에선 미추가).
    if (eff1Span > 0) {
      const td1 = addDeptControlTd(row, sel1, "eff1", eff1Span); // 효과1
      if (!deptEditMode) deptAddReorderButtons(td1, 1, group);
    }
    if (eff3Covered) {
      if (eff2Span > 0) {
        const td2 = addDeptControlTd(row, sel2, "eff2", eff2Span, 2); // 효과2+3 한 칸
        if (!deptEditMode) deptAddReorderButtons(td2, 2, group);
      }
    } else {
      if (eff2Span > 0) {
        const td2 = addDeptControlTd(row, sel2, "eff2", eff2Span); // 효과2
        if (!deptEditMode) deptAddReorderButtons(td2, 2, group);
      }
      if (eff3Span > 0) {
        const td3 = addDeptControlTd(row, sel3, "eff3", eff3Span); // 효과3
        if (!deptEditMode) deptAddReorderButtons(td3, 3, group);
      }
    }
  }

  // ---------- 과제 카드(제목 칸 카드 목록) ----------
  // "진행중인업무" 컬럼의 카드 한 장 = 연결된 개인 과제(task_no) 하나:
  //   [순번] [input(edit) 또는 label(view = 과제제목)] [담당자/요청 상태] [버튼]
  // 버튼 표시는 owner 확인 여부로 토글됩니다(applyCardButtons):
  //   - owner 확인됨(task_indi owner 있음): [빼기]만 표시 — 담당자 배정/편집·저장
  //     토글/삭제 숨김. 빼기 = 과제를 진행중인 업무에서 제외(서버 card_task_release:
  //     확인 창 → task_items에서 task_no 제거·저장 + task_indi dept_flag=N/
  //     dept_sign=NULL).
  //   - owner 없음: [담당자 배정] [저장↔수정 토글] [삭제](요청/제목 편집/목록 제거).
  // 삭제(휴지통, card_task_remove) / 빼기(card_task_release)는 모두 해당
  //   과제번호의 parameters(task_request) 요청 항목(배정중/거절)을 함께
  //   정리합니다 — 담당자 배정이 배정중 상태에서 아이템을 삭제하면 요청
  //   대상의 수락 대기 목록에 유령 요청이 남지 않게 합니다(사용자 지시).
  // 행 모드(data-mode): "edit"=input+저장(플로피) / "view"=label(과제제목)+수정(연필).
  //   저장 성공 → view로 전환, 수정 버튼 → edit로 복귀.
  // 저장 형식: 저장된 카드들의 과제번호(task_no)만 부서 과제 대표 행(그룹 첫
  //   항목 = 병합된 제목 칸이 속한 행)의 task_items 컬럼에 JSON 순수 문자열
  //   배열 [task_no, ...]로 저장된다(구 형식 {text, taskNo, kind} 객체 배열:
  //   taskNo를 추출해 읽고, 다음 카드 저장 때 현재 형식으로 다시 저장됨).
  // 표시: task_no는 task_indi에서 조회(서버 card_tasks 일괄 조회 — cardTaskInfo
  //   캐시)해 정보를 보여줍니다 — 라벨=과제제목(subject), 담당자 칸=owner 이름
  //   (호버: progress [updated_at]), job 미배정 task_no는 task_request 상태:
  //   배정중(요청 대상) / 요청 대상 거절함.
  // 새 카드 첫 저장([새 카드]): 연결된 개인 과제(task_indi)를 먼저 생성한다(서버
  // /api/task_dept/card_task) — 라인/분임조/계획년도/생성일은 부서 과제와 동일,
  // dept_flag=Y, 과제번호=계획년도+생성일+분임조명(특수문자 제거)+sub+일련3자리,
  // 제목=입력값, 상태/사용도구=미설정, 기타 미확인 정보=공란.
  // 제목 수정(저장된 카드 [수정]→인풋→저장): 서버 /api/task_dept/card_task_subject
  //   가 task_indi.subject(+updated_at)를 갱신 — 부서 과제 주인/관리자 권한.
  // 행 상태는 dataset으로 관리합니다:
  //   dataset.saved  = "1"이면 저장된 카드(과제번호 있음), ""면 미저장(신규)
  //   dataset.taskNo = 카드에 연결된 개인 과제번호(재시도 시 중복 생성 방지)
  // input의 live 값은 저장 버튼(Enter 포함)을 눌러야 저장값이 됩니다.

  // 아이콘(Boxicons v4.0.0 basic regular 400 — 24x24 viewBox를 14x14로 렌더,
  // currentColor): 카드 행 저장/수정/삭제.
  // (추가 버튼은 사용자 요청으로 텍스트만 — 아이콘 제거. save/edit/trash는 boxicons v4 정식 경로)
  const CARD_ICON_SAVE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
    '<path d="M17 3.59c-.38-.38-.88-.59-1.41-.59H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V8.41c0-.53-.21-1.04-.59-1.41zM11 5h2v2h-2zm4 14H9v-5h6zm2 0v-7H7v7H5V5h2v4h8V5h.59L19 8.41V19z"/>' +
    "</svg>";
  const CARD_ICON_EDIT =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
    '<path d="M5 21h14c1.1 0 2-.9 2-2v-7h-2v7H5V5h7V3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2"/>' +
    '<path d="M18.71 2.29a.996.996 0 0 0-1.41 0l-9.51 9.5c-.15.15-.25.35-.28.57l-.5 3.5c-.04.31.06.63.28.85.19.19.44.29.71.29.05 0 .09 0 .14-.01l3.5-.5c.21-.03.41-.13.57-.28l9.5-9.5a.996.996 0 0 0 0-1.41l-3-3Zm-7.68 12.27-1.85.26.26-1.85 5.81-5.81 1.59 1.59zm7.22-7.22-1.59-1.59L18 4.41 19.59 6z"/>' +
    "</svg>";
  const CARD_ICON_DEL =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
    '<path d="M17 4c0-1.1-.9-2-2-2H9c-1.1 0-2 .9-2 2v2H2v2h2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8h2V6h-5zM9 4h6v2H9zm9 16H6V8h12z"/>' +
    "</svg>";
  // [담당자 배정] 아이콘 — 사용자 제공 SVG(Boxicons v4.0.0 bx-user-plus: 사람+plus).
  // 14x14 렌더 — 편집(CARD_ICON_EDIT)/삭제(CARD_ICON_DEL) 아이콘과 동일한 크기.
  // 저장된 카드 행의 편집(토글) 버튼 왼쪽에 추가됩니다.
  const CARD_ICON_ADDUSER =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
    '<path d="M19 6h-2v3h-3v2h3v3h2v-3h3V9h-3z"/>' +
    '<path d="M8 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4Zm0-6c1.1 0 2 .9 2 2s-.9 2-2 2-2-.9-2-2 .9-2 2-2Z"/>' +
    '<path d="M3 20h10c.55 0 1-.45 1-1v-2c0-2.21-1.79-4-4-4H6c-2.21 0-4 1.79-4 4v2c0 .55.45 1 1 1Zm1-3c0-1.1.9-2 2-2h4c1.1 0 2 .9 2 2v1H4z"/>' +
    "</svg>";
  // [빼기] 아이콘 — Boxicons v4.0.0 bx-minus-circle(원 안의 minus): 목록에서 제외.
  // 14x14 렌더 — 편집(CARD_ICON_EDIT)/삭제(CARD_ICON_DEL) 아이콘과 동일한 크기.
  // owner 확인된 카드 행에만 표시됩니다(applyCardButtons가 토글 — .dept-card-remove).
  const CARD_ICON_REMOVE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
    "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
    '<path d="M12 2C6.486 2 2 6.486 2 12s4.486 10 10 10 10-4.486 10-10S17.514 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>' +
    '<path d="M7 11h10v2H7z"/>' +
    "</svg>";
  // 대표 행의 task_items(JSON 배열)에서 연결된 개인 과제번호(task_no) 목록을
  // 추출합니다. 현재 형식: 순수 문자열 배열 [task_no, ...]. 구 형식({text,
  // taskNo, kind} 객체 배열)은 객체에서 taskNo를 추출합니다(다음 카드 저장 때
  // 현재 형식으로 다시 저장됨). 비 JSON·오염 데이터는 빈 목록으로 간주합니다.
  function deptParseTaskNos(item) {
    const raw = String(item.task_items ?? "").trim();
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const nos = [];
      for (const entry of parsed) {
        const taskNo =
          typeof entry === "string"
            ? entry.trim()
            : String(entry?.taskNo ?? "").trim(); // 구 형식: 객체에서 taskNo 추출
        if (taskNo && !nos.includes(taskNo)) nos.push(taskNo);
      }
      return nos;
    } catch {
      return [];
    }
  }

  // 카드 영역의 행 순서대로 "1." "2." … 순번 라벨을 다시 씁니다(추가/삭제 후 호출).
  function deptRenumberCards(cardsArea) {
    cardsArea.querySelectorAll(".dept-card-row").forEach((rowEl, i) => {
      const indexEl = rowEl.querySelector(".dept-card-index");
      if (indexEl) indexEl.textContent = `${i + 1}.`;
    });
  }

  // 저장된 카드(saved="1") 행들의 과제번호(dataset.taskNo)를 모으아 배열로
  // 반환합니다 — task_items는 현재 형식 [task_no, ...](JSON 문자열)로 저장됩니다.
  // (live input 값은 쓰지 않음 — 저장 전에 지워 둔 글자가 저장값을 갓으면 안 됨)
  function deptCollectTaskNos(cardsArea) {
    const nos = [];
    cardsArea
      .querySelectorAll('.dept-card-row[data-saved="1"]')
      .forEach((rowEl) => {
        const taskNo = String(rowEl.dataset.taskNo || "").trim();
        if (taskNo && !nos.includes(taskNo)) nos.push(taskNo);
      });
    return nos;
  }

  // ---------- 카드 과제 표시 정보 (캐시 + 일괄 조회) ----------
  // "진행중인업무" 컬럼은 task_no별로 과제제목(subject)과 담당자 이름을 보여줍니다.
  // 표시 정보(task_indi: subject/owner/owner_name/progress/updated_at +
  // task_request 상태: request=배정중(요청 대상)/reject=요청 대상 거절함)는
  // 서버 GET /api/task_dept/card_tasks?task_nos=... 일괄 조회로
  // cardTaskInfo(task_no -> 정보)에 캐시합니다:
  // - 페이지 읽기/새로고침(loadItems): 목록 데이터의 카드 task_no를 모으아
  //   render() 전에 조회합니다(캐시 적중 — 라벨/담당자 칸이 깜빡임 없이 그려짐)
  // - 카드 저장/진행중인업무 추가/제목 수정/과제 요청: 영향받은 task_no만 재조회
  // 표시 규칙(fillCardLabel/fillCardStatus):
  // - 라벨: 과제제목(subject) — 캐시에 없거나 과제 미발견 시 과제번호로 폴백
  // - 담당자 칸: owner 있음 = 담당자 이름(호버: progress [updated_at])
  //   owner 없음 = 요청 상태: request → "배정중(요청 대상)", reject → "요청 대상 거절함"
  //   (owner도 요청도 없으면 칸은 비움 — 숨김)
  let cardTaskInfo = {}; // task_no -> 표시 정보(서버 card_tasks 응답 항목)

  async function refreshCardTaskInfo(taskNos) {
    if (TABLE !== "task_dept") return; // 부서 화면 전용(개인 화면 no-op)
    const unique = [];
    for (const raw of taskNos) {
      const taskNo = String(raw || "").trim();
      if (taskNo && !unique.includes(taskNo)) unique.push(taskNo);
    }
    if (unique.length === 0) return;
    try {
      const data = await window.requestJson(
        `${API_BASE}/card_tasks?task_nos=${encodeURIComponent(unique.join(","))}`,
      );
      for (const info of data.items || []) {
        const taskNo = String(info.task_no || "").trim();
        if (taskNo) cardTaskInfo[taskNo] = info;
      }
    } catch (error) {
      window.showToast(`과제 정보를 불러오지 못했습니다: ${error.message}`, true);
    }
  }

  // 라벨 채움(view 모드): 과제제목(subject) — 캐시에 없으면 과제번호로 폴백.
  // 호버 팁: "과제제목 (과제번호)".
  function fillCardLabel(rowEl) {
    const labelEl = rowEl.querySelector(".dept-card-label");
    if (!labelEl) return;
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    const info = cardTaskInfo[taskNo];
    const subject = String(info?.subject ?? "").trim();
    labelEl.textContent = subject || taskNo;
    labelEl.title = subject ? `${subject} (${taskNo})` : taskNo;
  }

  // 담당자/요청 상태 칸 채움:
  // - owner 있음: 담당자 이름(초록) — 호버 팁 "progress [updated_at]"
  // - owner 없음 + request: "배정중(요청 대상)"(파랑) — 수락 대기
  // - owner 없음 + reject: "요청 대상 거절함"(빨강 파선) — 재요청 가능
  // - 둘 다 없음: 칸 숨김(빈 값)
  function fillCardStatus(rowEl) {
    const statusEl = rowEl.querySelector(".dept-card-status");
    if (!statusEl) return;
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    const info = cardTaskInfo[taskNo];
    statusEl.className = "dept-card-status";
    statusEl.title = "";
    if (!info) {
      statusEl.hidden = true; // 아직 조회 전(캐시 없음)
      statusEl.textContent = "";
      return;
    }
    const ownerId = String(info.owner || "").trim();
    if (ownerId) {
      // job 배정됨: 담당자 이름 표시(화면에는 이름 — id는 호버 팁에 포함)
      const ownerName = String(info.owner_name || "").trim();
      const progress = String(info.progress ?? "").trim();
      const updatedAt = String(info.updated_at ?? "").trim();
      const tip = [progress, updatedAt ? `[${updatedAt}]` : ""]
        .filter(Boolean)
        .join(" ");
      statusEl.textContent = ownerName || ownerId;
      statusEl.classList.add("is-owner");
      statusEl.title = tip;
      statusEl.hidden = false;
      return;
    }
    // job 미배정: task_request 상태(배정중/거절) 표시
    const requestOwner =
      String(info.request_owner_name || "").trim() ||
      String(info.request_owner || "").trim();
    if (info.request_status === "request") {
      statusEl.textContent = requestOwner
        ? `배정중(${requestOwner})`
        : "배정중";
      statusEl.classList.add("is-request");
      statusEl.title = "과제 배정 수락대기";
      statusEl.hidden = false;
      return;
    }
    if (info.request_status === "reject") {
      statusEl.textContent = requestOwner ? `${requestOwner} 거절함` : "거절함";
      statusEl.classList.add("is-reject");
      statusEl.title = "과제 요청이 거절됨 — [담당자 배정] 버튼으로 재요청할 수 있습니다";
      statusEl.hidden = false;
      return;
    }
    statusEl.hidden = true; // owner도 요청 내역도 없음: 칸 비움
    statusEl.textContent = "";
  }

  // 같은 과제번호 카드 행들의 담당자/요청 상태 칸을 다시 채웁니다
  // (과제 요청 보내기 등 상태 변경 후 호출).
  function refillCardStatusFor(taskNo) {
    const target = String(taskNo || "").trim();
    if (!target) return;
    root.querySelectorAll(".dept-card-row").forEach((rowEl) => {
      if (String(rowEl.dataset.taskNo || "").trim() === target) {
        fillCardStatus(rowEl);
      }
    });
  }

  // owner 확인 여부로 카드 버튼 표시 상태를 토글합니다(cardTaskInfo 갱신 후 호출):
  // - owner 있음(task_indi owner 공백 아님): [빼기]만 표시 — [담당자 배정]/
  //   [편집·저장 토글]/[삭제] 숨김(사용자 지시: owner 확인된 과제는 빼기 버튼만)
  // - owner 없음: 기존 [담당자 배정][편집·저장][삭제] 표시(요청/제목 편집/목록 제거)
  // - 정보 미조회(캐시 미스): 기존 버튼 유지(빼기는 표시하지 않음)
  // hidden 속성은 CSS .dept-card-row [hidden] 규칙이 !important로 강제합니다
  // (.button의 display 규칙보다 우선 — 토글과 같은 방식).
  function applyCardButtons(rowEl) {
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    const info = cardTaskInfo[taskNo];
    const hasOwner = Boolean(info && String(info.owner ?? "").trim());
    const addUserButton = rowEl.querySelector(".dept-card-adduser");
    const toggleButton = rowEl.querySelector(".dept-card-toggle");
    const deleteButton = rowEl.querySelector(".dept-card-del");
    const removeButton = rowEl.querySelector(".dept-card-remove");
    if (addUserButton) addUserButton.hidden = hasOwner;
    if (toggleButton) toggleButton.hidden = hasOwner;
    if (deleteButton) deleteButton.hidden = hasOwner;
    if (removeButton) removeButton.hidden = !hasOwner;
  }

  // 카드 행 1개 빌더 — 과제번호(taskNo) 유무에 따라 두 구조입니다:
  // - taskNo 있음(저장된 카드): [순번][input/label(과제제목)][담당자/요청 상태]
  //   + 버튼 4개(표시 토글은 applyCardButtons):
  //   [담당자 배정][저장↔수정 토글][삭제][빼기] —
  //   label = task_indi 제목(cardTaskInfo 캐시, fillCardLabel — 미발견 시 과제번호),
  //   담당자 칸 = 담당자 이름(호버: progress [updated_at]) 또는 배정중/거절함
  //   (fillCardStatus). 수정 토글 → input에 현재 제목 채움 → 저장 = 제목 변경
  //   (card_task_subject 엔드포인트). 빼기(.dept-card-remove)는 owner 확인된
  //   카드에만 표시(deptRemoveCard — 진행중인 업무에서 제외). 아이콘은 Boxicons v4 상수.
  // - taskNo 빈 값([새 카드] 신규): [순번][input][저장 토글]만 —
  //   첫 저장 시 개인 과제를 생성(card_task)하고 저장된 카드 구조로 바뀝니다.
  function deptCardRow(cardsArea, item, taskNo) {
    const rowEl = document.createElement("div");
    rowEl.className = "dept-card-row";
    const indexEl = document.createElement("span");
    indexEl.className = "dept-card-index"; // 순번: deptRenumberCards가 채움
    const input = document.createElement("input");
    input.type = "text";
    input.className = "dept-card-input"; // edit 모드에서만 표시(CSS)
    input.placeholder = "과제 제목";
    input.setAttribute("aria-label", "과제 제목");
    const toggleButton = document.createElement("button");
    toggleButton.type = "button";
    toggleButton.className = "button dept-card-toggle"; // 아이콘/제목: deptSetCardMode가 모드별 교체
    // 토글 버튼: edit 모드=저장(deptSaveCard), view 모드=수정(deptEditCard)
    toggleButton.addEventListener("click", () => {
      if (rowEl.dataset.mode === "view") deptEditCard(rowEl);
      else deptSaveCard(cardsArea, item, rowEl);
    });
    // Enter: 저장(인풋 입력 후 바로 저장하는 일반 관례) — input은 edit 모드에서만 보임
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        toggleButton.click();
      }
    });
    if (taskNo) {
      // 저장된 카드: [순번][input/label][상태][담당자 배정][토글][삭제][빼기]
      // (버튼 표시는 applyCardButtons가 owner 유무로 토글 — owner 확인되면 빼기만)
      rowEl.dataset.saved = "1";
      rowEl.dataset.taskNo = taskNo; // 중복 추가 방지용(같은 과제번호 카드 확인)
      const labelEl = document.createElement("span");
      labelEl.className = "dept-card-label"; // view 모드: 과제제목 표시(CSS)
      const statusEl = document.createElement("span");
      statusEl.className = "dept-card-status"; // 담당자/요청 상태 칸(fillCardStatus가 채움)
      statusEl.hidden = true; // 조회 완료 전까지 숨김
      // [담당자 배정] 버튼(user-plus 아이콘): 편집(토글) 버튼 왼쪽 — 동일한 크기
      // (20x20 박스 / 14x14 글리프, .dept-card-adduser). 동작: 카드의 개인과제를
      // 분임원에게 요청 — 분임원 업무량 표 모달을 엽니다(openMemberRequestModal).
      // owner 확인된 카드에서는 숨겨집니다(applyCardButtons).
      const addUserButton = document.createElement("button");
      addUserButton.type = "button";
      addUserButton.className = "button dept-card-adduser";
      addUserButton.title = "담당자 배정";
      addUserButton.setAttribute("aria-label", "담당자 배정");
      addUserButton.innerHTML = CARD_ICON_ADDUSER;
      addUserButton.addEventListener("click", () => {
        openMemberRequestModal({ rowId: item.row_id, taskNo });
      });
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "button button-danger dept-card-del";
      deleteButton.title = "삭제";
      deleteButton.setAttribute("aria-label", "삭제");
      deleteButton.innerHTML = CARD_ICON_DEL; // 휴지통(Boxicons v4)
      deleteButton.addEventListener("click", () => deptDeleteCard(cardsArea, item, rowEl));
      // [빼기] 버튼(minus-circle 아이콘): owner 확인된 카드의 유일한 버튼 —
      // applyCardButtons가 owner 유무로 표시를 토글합니다(기본 숨김).
      // 동작: deptRemoveCard — 확인 창 후 과제를 진행중인 업무에서 제외
      // (서버 card_task_release: task_items 제거 + dept_flag=N/dept_sign=NULL).
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "button button-danger dept-card-remove";
      removeButton.title = "빼기";
      removeButton.setAttribute("aria-label", "빼기");
      removeButton.innerHTML = CARD_ICON_REMOVE; // minus-circle(Boxicons v4)
      removeButton.hidden = true; // applyCardButtons가 토글(owner 확인 시 표시)
      removeButton.addEventListener("click", () => deptRemoveCard(cardsArea, item, rowEl));
      rowEl.append(
        indexEl,
        input,
        labelEl,
        statusEl,
        addUserButton,
        toggleButton,
        deleteButton,
        removeButton,
      );
      deptSetCardMode(rowEl, "view"); // view: 라벨+상태 표시, 토글=수정
      fillCardLabel(rowEl); // 과제제목(캐시 — 미발견 시 과제번호 폴백)
      fillCardStatus(rowEl); // 담당자/요청 상태
      applyCardButtons(rowEl); // 버튼 표시 토글(owner 확인되면 빼기만)
      return rowEl;
    }
    // 신규 카드(미저장): [순번][input][저장 토글]만 — 첫 저장 시 저장된 카드 구조로 전환
    rowEl.append(indexEl, input, toggleButton);
    deptSetCardMode(rowEl, "edit"); // edit: input + 저장 토글
    return rowEl;
  }

  // 카드 행 모드 전환:
  //   "edit" = input 표시 + 토글=저장(플로피 아이콘) — input은 캐시의 과제제목으로 prefill
  //   "view" = label(과제제목)+담당자/요청 상태 표시 + 토글=수정(연필 아이콘)
  // 저장이 성공하면 view로, 수정 버튼을 누르면 edit로 복귀합니다.
  // 신규 카드 행에는 label이 없습니다(라벨 없음 — input+토글만).
  function deptSetCardMode(rowEl, mode) {
    rowEl.dataset.mode = mode;
    const toggleButton = rowEl.querySelector(".dept-card-toggle");
    const input = rowEl.querySelector(".dept-card-input");
    if (mode === "view") {
      if (rowEl.querySelector(".dept-card-label")) fillCardLabel(rowEl);
      if (toggleButton) {
        toggleButton.innerHTML = CARD_ICON_EDIT;
        toggleButton.title = "수정";
        toggleButton.setAttribute("aria-label", "수정");
      }
    } else {
      if (input) {
        // edit: input에 과제제목 채움(캐시) — 캐시에 없는 과제(미발견)는 빈 값
        const taskNo = String(rowEl.dataset.taskNo || "").trim();
        input.value = String(cardTaskInfo[taskNo]?.subject ?? "").trim();
      }
      if (toggleButton) {
        toggleButton.innerHTML = CARD_ICON_SAVE;
        toggleButton.title = "저장";
        toggleButton.setAttribute("aria-label", "저장");
      }
    }
  }

  // 수정(연필): view 모드 행을 edit 모드로 — input에 현재 제목이 채워지고 포커스.
  function deptEditCard(rowEl) {
    deptSetCardMode(rowEl, "edit");
    const input = rowEl.querySelector(".dept-card-input");
    if (input) input.focus();
  }

  // 저장(토글=플로피, edit 모드):
  // 1) 신규 카드 첫 저장: 연결된 개인 과제(task_indi)를 먼저 생성합니다 —
  //    서버 /api/task_dept/card_task(제목=입력값)가 부서 과제 행의 라인/분임조/
  //    계획년도/생성일 동일 복사, dept_flag=Y, 과제번호(계획년도+생성일+분임조명
  //    +sub+일련3자리), 상태/사용도구=미설정, 기타=공란 매핑.
  // 2) 카드 목록(저장된 카드들의 task_no)을 대표 행 task_items에 저장합니다
  //    (현재 형식 [task_no, ...] JSON). 성공: 새 과제의 표시 정보를 조회하고
  //    행을 저장된 카드 구조(라벨=제목, 담당자/요청 상태, 버튼)로 바꿉니다.
  //    실패: edit 모드 유지, dataset.taskNo 보존(재시도 시 과제 중복 생성 없이
  //    카드 저장만 재시도).
  // 3) 저장된 카드(saved="1")의 저장 = 제목 수정 — 서버
  //    /api/task_dept/card_task_subject가 task_indi.subject(+updated_at)를
  //    갱신하고 캐시(cardTaskInfo)도 동기화합니다. 실패: edit 모드 유지
  //    (인풋 글자 보존).
  // 빈 내용: 저장하지 않고 알립니다.
  async function deptSaveCard(cardsArea, item, rowEl) {
    const input = rowEl.querySelector(".dept-card-input");
    const value = input.value.trim();
    const isNew = rowEl.dataset.saved !== "1"; // 신규 카드 첫 저장?
    if (!value) {
      window.showToast("과제 제목을 입력하세요.", true);
      return;
    }
    if (isNew) {
      // 신규 카드 첫 저장: 개인 과제를 먼저 생성합니다(재시도는 기존 과제번호 재사용)
      if (!rowEl.dataset.taskNo) {
        try {
          const data = await window.requestJson(
            "/task_manager/api/task_dept/card_task",
            {
              method: "POST",
              body: JSON.stringify({ row_id: item.row_id, subject: value }),
            },
          );
          rowEl.dataset.taskNo = String(data.task_no || "");
        } catch (error) {
          // 과제 생성 실패: 카드 저장 없이 알립니다(인풋 글자 보존 — 저장 재시도 가능)
          window.showToast(`개인 과제를 생성하지 못했습니다: ${error.message}`, true);
          return;
        }
      }
      const taskNo = rowEl.dataset.taskNo;
      rowEl.dataset.saved = "1"; // 목록 저장에 이 행의 taskNo가 포함되도록
      const ok = await deptSaveFields(item, {
        task_items: JSON.stringify(deptCollectTaskNos(cardsArea)),
      });
      if (!ok) {
        // 저장 실패(오류 토스트는 deptSaveFields가 표시): edit 모드 유지 —
        // taskNo는 보존(재시도 시 과제 중복 생성 없이 카드 저장만 재시도)
        rowEl.dataset.saved = "";
        return;
      }
      // 새 과제의 표시 정보(제목/담당자)를 조회한 뒤 행을 저장된 카드 구조로 전환
      await refreshCardTaskInfo([taskNo]);
      rowEl.replaceWith(deptCardRow(cardsArea, item, taskNo));
      deptRenumberCards(cardsArea);
      window.showToast(
        `카드를 저장했습니다. 개인 과제 ${taskNo}이(가) 함께 생성되었습니다.`,
      );
      return;
    }
    // 저장된 카드 저장 = 제목 수정(task_indi.subject + updated_at)
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    try {
      const data = await window.requestJson(
        `${API_BASE}/card_task_subject`,
        {
          method: "POST",
          body: JSON.stringify({
            row_id: item.row_id,
            task_no: taskNo,
            subject: value,
          }),
        },
      );
      // 캐시 동기화: 제목 + updated_at(담당자 이름 호버 팁에 표시되는 값)
      const info = cardTaskInfo[taskNo] || {};
      cardTaskInfo[taskNo] = {
        ...info,
        subject: String(data.subject ?? value),
        updated_at: String(data.updated_at ?? info.updated_at ?? ""),
      };
      deptSetCardMode(rowEl, "view"); // input → label(새 제목), 저장 → 수정
      window.showToast("과제 제목을 수정했습니다.");
    } catch (error) {
      window.showToast(`과제 제목을 수정하지 못했습니다: ${error.message}`, true);
    }
  }

  // 삭제(휴지통): 카드를 목록에서 제거합니다. 저장된 카드였으면 서버
  // card_task_remove를 호출합니다 — task_items에서 task_no 제거·저장 +
  // task_request 항목 정리(담당자 배정이 배정중이면 요청 부분도 함께 삭제 —
  // 사용자 지시: 요청 대상의 수락 대기 목록에 유령 요청이 남지 않게).
  // 연결된 개인 과제 행은 그대로 둡니다(빼기와의 차이 — 빼기는
  // dept_flag=N/dept_sign=NULL까지 처리). 미저장 행: 서버 호출 없음.
  async function deptDeleteCard(cardsArea, item, rowEl) {
    const wasSaved = rowEl.dataset.saved === "1";
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    rowEl.remove();
    deptRenumberCards(cardsArea);
    if (!wasSaved || !taskNo) return; // 미저장 행: 저장될 값이 없음
    try {
      const data = await window.requestJson(`${API_BASE}/card_task_remove`, {
        method: "POST",
        body: JSON.stringify({ row_id: item.row_id, task_no: taskNo }),
      });
      // 메모리 목록 동기화(재렌더 대비 — 응답이 서버의 삭제 후 목록)
      if (Array.isArray(data.task_items)) {
        item.task_items = JSON.stringify(data.task_items);
      }
      window.showToast("카드를 삭제했습니다.");
    } catch (error) {
      window.showToast(`카드를 삭제하지 못했습니다: ${error.message}`, true);
    }
  }

  // [빼기](owner 확인된 카드에만 표시 — applyCardButtons): 과제를 부서
  // "진행중인업무" 목록에서 제외합니다. 확인 창("과제제목 :제목를 제외하시
  // 겠습니까?") 후 서버 card_task_release가 두 동작을 수행합니다:
  // task_items에서 task_no 제거·저장 + task_indi dept_flag=N/dept_sign=NULL.
  // 성공: 행 제거 + 순번 재정렬 + 메모리 item.task_items 동기화
  // (다시 그리질 때 제외된 행이 되살아나지 않도록). 실패: 토스트만(행 유지).
  async function deptRemoveCard(cardsArea, item, rowEl) {
    const taskNo = String(rowEl.dataset.taskNo || "").trim();
    if (!taskNo) return;
    const info = cardTaskInfo[taskNo];
    const subject = String(info?.subject ?? "").trim() || taskNo;
    if (!window.confirm(`과제제목 :${subject}를 제외하시겠습니까?`)) return;
    try {
      await window.requestJson(`${API_BASE}/card_task_release`, {
        method: "POST",
        body: JSON.stringify({ row_id: item.row_id, task_no: taskNo }),
      });
    } catch (error) {
      window.showToast(`제외하지 못했습니다: ${error.message}`, true);
      return;
    }
    // 행을 먼저 지운 뒤 목록을 모아야 제외된 과제번호가 빠집니다
    rowEl.remove();
    const remaining = deptCollectTaskNos(cardsArea);
    item.task_items = JSON.stringify(remaining); // 메모리 동기화(재렌더 대비)
    deptRenumberCards(cardsArea);
    window.showToast(`과제제목 :${subject} — 집행중인 업무에서 제외했습니다.`);
  }

  // 과제제목 칸(룰 3): 그룹 병합 칸(rowSpan=그룹 행 수).
  // 구조(위→아래): 카드 영역(.dept-cell-cards) → 버튼 행(.dept-cell-actions:
  // [새 카드][개인업무][취소 X] — 오른쪽 정렬, 높이 20px, 추가 버튼은 텍스트만).
  // "새 카드" 클릭: 버튼 행 상단에 카드 행(순번+input+저장)을 하나씩 추가.
  // 카드들의 과제번호(task_no)는 과제 대표 행(그룹 첫 항목 = 이 칸이 속한 행)의
  // task_items 컬럼에 JSON 순수 문자열 배열 [task_no, ...]로 저장된다
  // (deptSaveCard/deptDeleteCard). 표시 정보(제목/담당자)는 card_tasks 조회.
  // 새 카드 첫 저장 시 연결된 개인 과제(task_indi)가 함께 생성된다(서버 card_task API).
  // 병합 칸은 "한 과제"를 대표: 삭제 버튼(X)은 그룹 전체를 삭제한다(deptDeleteGroup).
  function appendSubjectCell(row, item, group, rowSpan) {
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "button button-danger dept-delete-btn";
    deleteButton.title = "삭제";
    deleteButton.setAttribute("aria-label", "삭제");
    // X 아이콘(Boxicons v4.0.0 — 20x20 버튼 안에 14x14로 렌더, currentColor로 빨강 반영)
    deleteButton.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">' +
      "<!--Boxicons v4.0.0 https://boxicons.com | License https://docs.boxicons.com/free-->" +
      '<path d="M17.66 4.93 12 10.59 6.34 4.93 4.93 6.34 10.59 12l-5.66 5.66 1.41 1.41L12 13.41l5.66 5.66 1.41-1.41L13.41 12l5.66-5.66z"/>' +
      "</svg>";
    deleteButton.addEventListener("click", () => deptDeleteGroup(group));
    // 카드 영역: 저장된 카드(task_items의 task_no 목록)를 행으로 그립니다.
    // 표시 정보(과제제목/담당자)는 cardTaskInfo 캐시(card_tasks 조회)에서 채웁니다.
    // "새 카드" 클릭 시 이 영역 끝(=버튼 행 바로 위)에 미저장 카드 행이
    // 추가되고 순번이 다시 매겨지며 입력 포커스가 갑니다.
    const cardsArea = document.createElement("div");
    cardsArea.className = "dept-cell-cards";
    for (const taskNo of deptParseTaskNos(item)) {
      cardsArea.append(deptCardRow(cardsArea, item, taskNo));
    }
    deptRenumberCards(cardsArea);
    // 버튼 행: [새 카드][개인업무][취소(X)] — 오른쪽 정렬, 높이 20px(CSS).
    // 취소(X) 버튼(사용자 명칭 "취소버튼")은 맨 오른쪽 — 실제 동작은 그룹 전체
    // 삭제(deptDeleteGroup), 툴팁은 "삭제" 유지(동작과 일치하도록).
    // 새 카드: 버튼 행 상단에 카드 행(순번+input/label+저장↔수정+삭제)을 추가.
    // 개인업무: 분임조 소속 개인 업무 선택 모달(openPersonalTaskModal)을 연다.
    const actionsRow = document.createElement("div");
    actionsRow.className = "dept-cell-actions";
    const newCardButton = document.createElement("button");
    newCardButton.type = "button";
    newCardButton.className = "button button-quiet dept-add-card-btn";
    newCardButton.textContent = "새 카드"; // 텍스트만, 콤팩트(아이콘 제거 — 사용자 요청)
    newCardButton.addEventListener("click", () => {
      const rowEl = deptCardRow(cardsArea, item, ""); // 신규 카드(미저장): input+저장
      cardsArea.append(rowEl); // 버튼 행 바로 위(카드 영역 끝)에 추가
      deptRenumberCards(cardsArea);
      const input = rowEl.querySelector(".dept-card-input");
      if (input) input.focus();
    });
    const personalTaskButton = document.createElement("button");
    personalTaskButton.type = "button";
    personalTaskButton.className = "button button-quiet dept-add-card-btn";
    personalTaskButton.textContent = "개인업무"; // 텍스트만, 콤팩트(아이콘 제거 — 사용자 요청)
    personalTaskButton.addEventListener("click", () =>
      openPersonalTaskModal(cardsArea, item),
    );
    // 순서: [새 카드][개인업무][취소 X] — 오른쪽 정렬(CSS justify-content: flex-end)
    actionsRow.append(newCardButton, personalTaskButton, deleteButton);
    const td = document.createElement("td");
    td.dataset.col = "subject"; // 컬럼 식별자(data-col)
    td.classList.add("dept-cell-subject");
    td.rowSpan = rowSpan; // 그룹 병합: 그룹 행 수만큼 세로 병합
    // 배치: 카드 영역 → 버튼 행([새 카드][개인업무][취소 X] — 인플로우, 오른쪽 정렬)
    td.append(cardsArea, actionsRow);
    row.append(td);
  }

  // ---------- [개인업무] 버튼: 개인 업무 선택 모달 ----------
  // [개인업무] 클릭 → 로그인 사용자 분임조(sdwt) 소속 개인 과제(task_indi) 목록
  // 모달을 엽니다(서버 GET /api/task_dept/personal_tasks):
  //   레이아웃: [키워드 검색 인풋][선택][닫기] 줄바꿈 → 아래 목록(표).
  //   목록 컬럼: 연도(year)/담당자(owner→이름)/과제제목(subject)/
  //             과제설명(error_define)/상태(status→한글 라벨).
  // 목록 행 클릭으로 선택(단일 선택, 강조) 후 [선택] 버튼으로 확정합니다.
  // 키워드 검색: 쉼표 구분 다중 키워드(OR — 본문 필터와 같은 관례)로
  // 연도/담당자 이름/제목/설명/상태 라벨(코드 포함)을 찾습니다.
  // [선택] 확정: 선택한 개인 업무를 카드(task_no)로 카드 영역 끝에 추가합니다 —
  // 새 순번은 deptRenumberCards가 자동 부여, 과제제목/담당자(요청 상태)는
  // card_tasks 조회로 채웁니다. 과제번호는 task_items에 저장되며 같은
  // 과제번호 카드가 이미 있으면 중복 추가하지 않습니다(handlePersonalTaskPick).
  const PERSONAL_TASK_COLUMNS = [
    { key: "year", label: "연도" },
    { key: "owner", label: "담당자" },
    { key: "subject", label: "과제제목", align: "left" },
    { key: "error_define", label: "과제설명/문제점확인", align: "left" },
    { key: "status", label: "상태" },
  ];
  let personalTaskItems = []; // 모달 목록 데이터(서버 전체 조회분)
  let personalTaskPicked = null; // 현재 선택된 행(null = 미선택)
  let personalTaskModal = null; // 모달 요소 캐시(첫 오픈 시 생성)
  // 모달을 연 카드 컨텍스트: {cardsArea: 카드 영역, item: 대표 행} —
  // [선택] 확정 시 진행중인업무 카드를 이 카드 영역에 추가하고 저장하는 데 씀.
  let personalTaskContext = null;

  function buildPersonalTaskModal() {
    const dialog = document.createElement("dialog");
    dialog.className = "tm-modal tm-personal-modal";
    dialog.setAttribute("aria-label", "개인업무 선택");

    const title = document.createElement("h2");
    title.textContent = "개인업무 선택";
    dialog.append(title);

    // 상단 줄: [키워드 검색 인풋][선택][닫기] — 줄바꿈 후 아래가 목록
    const toolbar = document.createElement("div");
    toolbar.className = "tm-personal-toolbar";
    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "tm-personal-search";
    searchInput.placeholder = "쉼표(,)로 여러 키워드 검색";
    searchInput.setAttribute("aria-label", "개인업무 키워드 검색");
    searchInput.autocomplete = "off";
    const pickButton = document.createElement("button");
    pickButton.type = "button";
    pickButton.className = "button button-primary";
    pickButton.textContent = "선택";
    pickButton.disabled = true; // 행을 선택하기 전까지 비활성
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "button button-quiet";
    closeButton.textContent = "닫기";
    toolbar.append(searchInput, pickButton, closeButton);
    dialog.append(toolbar);

    // 목록: 공용 .tm-table 서식(행 클릭 선택 — .tm-personal-row/.tm-personal-picked)
    const listWrap = document.createElement("div");
    listWrap.className = "tm-personal-list-wrap";
    const table = document.createElement("table");
    table.className = "tm-table";
    const headRow = document.createElement("tr");
    for (const column of PERSONAL_TASK_COLUMNS) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = column.label;
      headRow.append(th);
    }
    const thead = document.createElement("thead");
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    listWrap.append(table);
    dialog.append(listWrap);

    searchInput.addEventListener("input", () => renderPersonalTaskList());
    pickButton.addEventListener("click", () => handlePersonalTaskPick());
    closeButton.addEventListener("click", () => dialog.close());

    root.append(dialog); // .task-manager 루트 아래 설치(dialog는 어디서든 showModal 가능)
    return { dialog, searchInput, pickButton, tbody };
  }

  // 검색 일치: 쉼표 구분 키워드 중 하나라도(OR) 표시 텍스트에 포함되면 통과.
  // 담당자는 이름으로, 상태는 한글 라벨과 코드 모두로 검색합니다.
  function personalTaskMatches(item, keywords) {
    if (keywords.length === 0) return true;
    const names = (modalMeta && modalMeta.names) || {};
    const ownerValue = String(item.owner ?? "");
    const statusCode = String(item.status ?? "");
    const texts = [
      item.year,
      ownerValue ? names[ownerValue] || ownerValue : "",
      item.subject,
      item.error_define,
      statusCode,
      (labelMaps.status || {})[statusCode] || "",
    ].map((value) => String(value ?? "").toLowerCase());
    return keywords.some((keyword) => texts.some((text) => text.includes(keyword)));
  }

  function renderPersonalTaskList() {
    if (!personalTaskModal) return;
    const { searchInput, tbody, pickButton } = personalTaskModal;
    const keywords = String(searchInput.value ?? "")
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);
    const visible = personalTaskItems.filter((item) =>
      personalTaskMatches(item, keywords),
    );
    tbody.replaceChildren();
    if (visible.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      const span = document.createElement("div");
      span.className = "tm-empty";
      span.textContent = "표시할 개인 업무가 없습니다.";
      cell.append(span);
      cell.colSpan = PERSONAL_TASK_COLUMNS.length;
      row.append(cell);
      tbody.append(row);
      return;
    }
    const names = (modalMeta && modalMeta.names) || {};
    const statusMap = labelMaps.status || {};
    for (const item of visible) {
      const row = document.createElement("tr");
      row.className = "tm-personal-row";
      for (const column of PERSONAL_TASK_COLUMNS) {
        const td = document.createElement("td");
        if (column.align === "left") td.classList.add("tm-td-left");
        if (column.key === "owner") {
          // 담당자: 저장된 id 대신 화면에 보이는 이름으로 표시합니다.
          const ownerValue = String(item.owner ?? "");
          td.textContent = ownerValue ? names[ownerValue] || ownerValue : "-";
        } else if (column.key === "status") {
          // 상태: 코드 대신 한글 라벨로 표시합니다.
          const code = String(item.status ?? "");
          td.textContent = code ? statusMap[code] || code : "-";
        } else {
          td.textContent = String(item[column.key] ?? "").trim() || "-";
        }
        row.append(td);
      }
      // 행 클릭: 단일 선택(강조) — [선택] 버튼이 활성화됩니다.
      row.addEventListener("click", () => {
        personalTaskPicked = item;
        tbody
          .querySelectorAll(".tm-personal-picked")
          .forEach((el) => el.classList.remove("tm-personal-picked"));
        row.classList.add("tm-personal-picked");
        pickButton.disabled = false;
      });
      tbody.append(row);
    }
  }

  // [선택] 확정: 모달을 닫고 선택한 개인 업무를 카드(task_no)로 카드 영역 끝에
  // 추가합니다.
  // - 새 순번: deptRenumberCards가 전체 행에 자동 재번호
  // - 행 구조: [순번][라벨(과제제목)][담당자/요청 상태][담당자 배정][수정][삭제]
  //   — 다른 저장된 카드와 동일(제목/담당자는 card_tasks 조회로 채움)
  // - 중복 방지: 같은 과제번호(taskNo) 카드가 이미 있으면 추가하지 않음
  // - 저장: 과제번호를 task_items([task_no, ...])로 대표 행에 저장 — 실패 시
  //   행 제거(오류 토스트는 deptSaveFields가 표시), 성공 후 표시 정보 조회
  function handlePersonalTaskPick() {
    if (!personalTaskPicked || !personalTaskModal) return;
    const picked = personalTaskPicked;
    personalTaskModal.dialog.close();
    const context = personalTaskContext;
    if (!context) return;
    const taskNo = String(picked.task_no ?? "").trim();
    const subject = String(picked.subject ?? "").trim() || taskNo;
    const alreadyAdded =
      taskNo !== "" &&
      Array.from(context.cardsArea.querySelectorAll(".dept-card-row")).some(
        (rowEl) => String(rowEl.dataset.taskNo || "") === taskNo,
      );
    if (alreadyAdded) {
      window.showToast("이미 추가된 진행중인업무입니다.");
      return;
    }
    const rowEl = deptCardRow(context.cardsArea, context.item, taskNo);
    context.cardsArea.append(rowEl); // 카드 영역 끝(버튼 행 바로 위)에 추가
    deptRenumberCards(context.cardsArea); // 새 순번 자동 부여
    deptSaveFields(context.item, {
      task_items: JSON.stringify(deptCollectTaskNos(context.cardsArea)),
    }).then(async (ok) => {
      if (!ok) {
        rowEl.remove(); // 저장 실패: 추가한 행 되돌림
        return;
      }
      // 표시 정보(과제제목/담당자/요청 상태)를 조회해 라벨과 상태 칸을 채움
      await refreshCardTaskInfo([taskNo]);
      fillCardLabel(rowEl);
      fillCardStatus(rowEl);
      applyCardButtons(rowEl); // owner 유무로 버튼 표시 토글(확인되면 빼기만)
      window.showToast(`진행중인업무 추가: ${subject}`);
    });
  }

  // [개인업무] 버튼 클릭: 분임조 소속 개인 업무 목록을 받아 모달을 엽니다.
  // cardsArea/item: 선택 확정 시 카드를 추가할 카드 영역과 대표 행(저장 대상).
  async function openPersonalTaskModal(cardsArea, item) {
    personalTaskContext = { cardsArea, item };
    if (!personalTaskModal) personalTaskModal = buildPersonalTaskModal();
    const { dialog, searchInput, pickButton, tbody } = personalTaskModal;
    personalTaskPicked = null;
    pickButton.disabled = true;
    searchInput.value = "";
    tbody.replaceChildren(); // 로딩 중에는 빈 목록
    try {
      const data = await window.requestJson(`${API_BASE}/personal_tasks`);
      personalTaskItems = data.items || [];
    } catch (error) {
      personalTaskItems = [];
      window.showToast(
        `개인업무 목록을 불러오지 못했습니다: ${error.message}`,
        true,
      );
    }
    renderPersonalTaskList();
    if (!dialog.open) dialog.showModal();
    searchInput.focus();
  }

  // ---------- [담당자 배정] 버튼: 분임원 과제 요청 모달 (부서 화면) ----------
  // 카드의 [담당자 배정](user-plus) → 카드 개인과제가 소속된 분임조(sdwt)의
  // 인원(본인 포함)별 개인과제 업무량 표 모달을 엽니다.
  // 서버: GET /api/task_dept/member_workload?task_no=... (인원별 집계:
  //   총과제/부서업무/진행/완료/시작전·미설정/취소·보류/협업).
  // 표 컬럼: 이름 / 총과제 / 부서업무 / 진행 / 완료 / 시작전·미설정 / 취소·보류 / 협업.
  // 행(분임원) 클릭으로 선택(강조) 후 [선택] 버튼으로 확정 —
  // POST /api/task_dept/request_task가 parameters(task_request)에 과제 요청
  // 항목([분임원 id, 과제번호, "request"])을 저장합니다. [취소]는 요청 없이 닫기.
  const MEMBER_REQUEST_COLUMNS = [
    { key: "name", label: "이름", align: "left" },
    { key: "total", label: "총과제" },
    { key: "dept_tasks", label: "부서업무" },
    { key: "doing", label: "진행" },
    { key: "comp", label: "완료" },
    { key: "ready_notset", label: "시작전·미설정" },
    { key: "hold_drop", label: "취소·보류" },
    { key: "collab", label: "협업" },
  ];
  let memberRequestItems = []; // 모달 목록 데이터(분임원 + 업무량 집계)
  let memberRequestPicked = null; // 현재 선택된 행(분임원)(null = 미선택)
  let memberRequestModal = null; // 모달 요소 캐시(첫 오픈 시 생성)
  // 모달을 연 카드 컨텍스트: {rowId: 부서 행 row_id(권한 검사용), taskNo: 카드 개인과제번호}
  let memberRequestContext = null;

  function buildMemberRequestModal() {
    const dialog = document.createElement("dialog");
    dialog.className = "tm-modal tm-memberreq-modal";
    dialog.setAttribute("aria-label", "분임원 과제 요청");

    const title = document.createElement("h2");
    title.textContent = "분임원 과제 요청";
    dialog.append(title);

    const hint = document.createElement("p");
    hint.className = "tm-memberreq-hint";
    hint.textContent =
      "분임원을 선택하고 [선택]을 누르면 이 카드의 개인과제 요청이 전달됩니다. 숫자는 해당 분임원의 개인과제 통계입니다(협업=공동작업자로 참여한 과제 수).";
    dialog.append(hint);

    // 상단 줄: [선택][취소] — 오른쪽 정렬
    const toolbar = document.createElement("div");
    toolbar.className = "tm-memberreq-toolbar";
    const pickButton = document.createElement("button");
    pickButton.type = "button";
    pickButton.className = "button button-primary";
    pickButton.textContent = "선택";
    pickButton.disabled = true; // 행을 선택하기 전까지 비활성
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "button button-quiet";
    cancelButton.textContent = "취소";
    toolbar.append(pickButton, cancelButton);
    dialog.append(toolbar);

    // 표: 공용 .tm-table 서식(행 클릭 선택 — .tm-personal-row/.tm-personal-picked)
    const listWrap = document.createElement("div");
    listWrap.className = "tm-personal-list-wrap";
    const table = document.createElement("table");
    table.className = "tm-table";
    const headRow = document.createElement("tr");
    for (const column of MEMBER_REQUEST_COLUMNS) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = column.label;
      headRow.append(th);
    }
    const thead = document.createElement("thead");
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    listWrap.append(table);
    dialog.append(listWrap);

    pickButton.addEventListener("click", () => handleMemberRequestPick());
    cancelButton.addEventListener("click", () => dialog.close());

    root.append(dialog); // .task-manager 루트 아래 설치(dialog는 어디서든 showModal 가능)
    return { dialog, pickButton, tbody };
  }

  function renderMemberRequestList() {
    if (!memberRequestModal) return;
    const { tbody, pickButton } = memberRequestModal;
    tbody.replaceChildren();
    if (memberRequestItems.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      const span = document.createElement("div");
      span.className = "tm-empty";
      span.textContent = "표시할 분임원이 없습니다.";
      cell.append(span);
      cell.colSpan = MEMBER_REQUEST_COLUMNS.length;
      row.append(cell);
      tbody.append(row);
      return;
    }
    for (const member of memberRequestItems) {
      const row = document.createElement("tr");
      row.className = "tm-personal-row";
      for (const column of MEMBER_REQUEST_COLUMNS) {
        const td = document.createElement("td");
        if (column.align === "left") td.classList.add("tm-td-left");
        td.textContent = String(member[column.key] ?? "");
        row.append(td);
      }
      row.addEventListener("click", () => {
        memberRequestPicked = member;
        tbody
          .querySelectorAll(".tm-personal-picked")
          .forEach((el) => el.classList.remove("tm-personal-picked"));
        row.classList.add("tm-personal-picked");
        pickButton.disabled = false;
      });
      tbody.append(row);
    }
  }

  // [선택] 확정: 모달을 닫고 선택한 분임원에게 과제 요청을 보냅니다.
  // POST request_task {row_id, task_no, owner} — parameters(task_request) 항목 저장.
  async function handleMemberRequestPick() {
    if (!memberRequestPicked || !memberRequestContext || !memberRequestModal) return;
    const picked = memberRequestPicked;
    const context = memberRequestContext;
    memberRequestModal.dialog.close();
    try {
      await window.requestJson(`${API_BASE}/request_task`, {
        method: "POST",
        body: JSON.stringify({
          row_id: context.rowId,
          task_no: context.taskNo,
          owner: picked.id,
        }),
      });
      window.showToast(`${picked.name} 님에게 과제 요청을 보냈습니다.`);
      // 카드 담당자/요청 상태 갱신: 배정중(요청 대상) — 재조회 + 상태 칸 채움
      await refreshCardTaskInfo([context.taskNo]);
      refillCardStatusFor(context.taskNo);
    } catch (error) {
      window.showToast(error.message, true);
    }
  }

  // [담당자 배정] 클릭: 분임원 업무량을 받아 모달을 엽니다.
  // context: {rowId: 부서 행 row_id(권한 검사용), taskNo: 카드 개인과제번호}.
  async function openMemberRequestModal(context) {
    memberRequestContext = context;
    if (!memberRequestModal) memberRequestModal = buildMemberRequestModal();
    const { dialog, pickButton, tbody } = memberRequestModal;
    memberRequestPicked = null;
    pickButton.disabled = true;
    tbody.replaceChildren(); // 로딩 중에는 빈 목록
    try {
      const data = await window.requestJson(
        `${API_BASE}/member_workload?task_no=${encodeURIComponent(context.taskNo)}`,
      );
      memberRequestItems = data.items || [];
    } catch (error) {
      memberRequestItems = [];
      window.showToast(
        `분임원 업무량을 불러오지 못했습니다: ${error.message}`,
        true,
      );
    }
    renderMemberRequestList();
    if (!dialog.open) dialog.showModal();
  }

  // 월 목표 칸(계획 행에만, 룰 10): t{월} 숫자형 입력, 변경 시 자동 저장됩니다.
  // 월 칸은 더 이상 상하 분리 셀이 아닙니다 — 목표(t)는 계획 행, 실적(v)은 실적 행.
  function appendDeptMonthTargetCell(row, item, month) {
    const td = document.createElement("td");
    td.dataset.month = String(month); // 월/분기 컬럼 토글 식별자(applyDeptColumns)
    td.dataset.col = "month"; // 컬럼 식별자(data-col)
    td.append(deptNumber(item[`t${month}`], (value) => {
      deptSaveFields(item, { [`t${month}`]: value });
    }));
    row.append(td);
  }

  // 실적 행(아래 행): rowSpan으로 덮이지 않는 칸만 채웁니다.
  // 이미 덮인 컬럼: 식별 컬럼들 + 항목별 rowSpan=2 칸
  // (단위/BM/BM기간/목표/도전/과제번호/중요도/가중치/담당자/납기/상태/진도/
  //  생성시각/최종수정시각).
  // 실적 행에 남는 것은: 구분 칸("실적" 라벨) + 월 실적(v1~v12)뿐입니다.
  function appendDeptActualCells(row, item) {
    // BM/BM기간/목표/도전/단위/진도: 계획 행의 rowSpan=2 칸이 실적 행까지 덮습니다 —
    // 실적 행에는 이 컬럼들의 칸을 만들지 않습니다. 실적 행에는
    // 구분 + 월 실적(v1~v12)만 남습니다.
    // 구분 컬럼(행 종류 표시): 실적 행(아랫칸) = "실적" 라벨.
    const execTd = document.createElement("td");
    execTd.dataset.col = "exec"; // 컬럼 식별자(data-col)
    execTd.textContent = "실적";
    row.append(execTd);
    // 월 실적(실적 행에만, 룰 10): v{월} 숫자형 입력, 변경 시 자동 저장됩니다.
    for (let month = 1; month <= 12; month += 1) {
      const td = document.createElement("td");
      td.dataset.month = String(month);
      td.dataset.col = "month";
      td.append(deptNumber(item[`v${month}`], (value) => {
        deptSaveFields(item, { [`v${month}`]: value });
      }));
      row.append(td);
    }
  }

  // ---------- 그룹 렌더링: 과제 1건 = 항목 N개 × 물리 2행(위 계획 / 아래 실적) ----------
  // DB 행 1개 = 표의 "항목" 1개 = 물리 행 2개(계획 행 + 실적 행).
  // 컬럼 병합 규칙(확정):
  // - 그룹 병합(rowSpan=그룹 행 수): 생성일/과제제목
  //   → 병합 칸은 "한 과제"를 대표하고, 파생 항목(액션아이템)이 같은 값을 공유합니다.
  // - 값 병합(rowSpan=병합 블록 행 수): 효과1/2/3(대/중/소분류) + 라인/분임조/계획년도
  //   → 정렬 후 같은 값의 인접 그룹이 한 칸으로 합쳐집니다(deptComputeMergeBlocks —
  //   사용자 지시: 위아래 컬럼이 같으면 rowSpan; 소분류는 같은 중분류 안에서의 병합).
  //   생성일은 병합하지 않음.
  // - 항목별 병합(rowSpan=2): BM/BM기간/목표/도전/단위/과제번호/중요도/가중치/
  //   담당자/납기/상태/진도/생성시각/최종수정시각 — 항목 단위 값은 2행 한 쌍에 한 칸으로
  //   묶여 표시됩니다(신규 행 모두 같은 구조로 생성됩니다).
  // - 계획 행만: 월 목표(t1~t12) + 구분 칸 "목표" 라벨
  // - 실적 행만: 월 실적(v1~v12) + 구분 칸 "실적" 라벨
  //   (구분 컬럼 = 행 종류 표시: 계획 행 "목표", 실적 행 "실적")

  // 그룹 키: group_no. 그룹 번호가 없는 구 데이터 → 독립 그룹(자기 row_id 키).
  function deptGroupKey(item) {
    const groupNo = String(item.group_no ?? "").trim();
    return groupNo || `row:${item.row_id}`;
  }

  // 그룹 안 항목 순서: 원본(과제번호=그룹번호)을 먼저, 나머지는 과제번호순.
  // (서버는 row_id 순으로 내려주어 원본이 앞서지만, 방어를 위해 정렬합니다.)
  function sortDeptGroupItems(group) {
    const groupNo = group.key;
    group.items.sort((a, b) => {
      const aNo = String(a.dept_task_no ?? "");
      const bNo = String(b.dept_task_no ?? "");
      const aOriginal = aNo === groupNo ? 0 : 1;
      const bOriginal = bNo === groupNo ? 0 : 1;
      if (aOriginal !== bOriginal) return aOriginal - bOriginal;
      return aNo.localeCompare(bNo);
    });
  }

  // 계획 행(위 행): 헤더 리프 컬럼 순서대로 칸을 채웁니다. (COL_TASK_DEPT 매핑)
  // isFirst: 그룹 첫 항목의 계획 행인지 — 식별 컬럼 병합 칸은 이때만 그립니다.
  // mergeMeta: rowSpan 병합 블록 정보(deptComputeMergeBlocks) —
  // 라인/분임조/계획년도: 시작 그룹만 칸을 그리고(블록 rowSpan), 비시작 그룹은 생략.
  // 효과1/2는 appendEffectSelects가 같은 메타로 병합(소분류/생성일은 그룹별 유지).
  function appendDeptPlanCells(row, item, group, isFirst, rowCount, options, members, mergeMeta) {
    // simpleKey: 간단히보기 컬럼 식별자(data-simple, applyDeptColumns가 토글)
    // colKey: 컬럼 이름 식별자(data-col, CSS 컬럼 너비/스타일 분기용)
    // rowSpan: 세로로 병합할 행 수(식별=그룹 행 수, 항목별=2)
    const addText = (text, simpleKey, colKey, rowSpan) => {
      const td = document.createElement("td");
      if (simpleKey) td.dataset.simple = simpleKey;
      if (colKey) td.dataset.col = colKey;
      if (rowSpan) td.rowSpan = rowSpan;
      td.textContent = text;
      row.append(td);
      return td;
    };
    const owner = String(item.dept_owner ?? "").trim();

    // 식별 컬럼(그룹 병합): 라인/분임조(툴바 필터 "전체"일 때만 표시)/계획연도
    // 라인/분임조/계획연도: 인접 그룹 같은 값이면 rowSpan 병합(mergeMeta —
    // 시작 그룹만 칸을 그리고, 비시작 그룹은 이전 칸이 덮음). 생성일(표 끝 —
    // 기존 생성시각 자리)도 그룹별 유지: 아래에서 그룹 첫 행에만 그림.
    if (isFirst) {
      const lineSpan = mergeMeta
        ? mergeMeta.lineStart
          ? mergeMeta.lineSpan
          : 0
        : rowCount;
      const sdwtSpan = mergeMeta
        ? mergeMeta.sdwtStart
          ? mergeMeta.sdwtSpan
          : 0
        : rowCount;
      const yearSpan = mergeMeta
        ? mergeMeta.yearStart
          ? mergeMeta.yearSpan
          : 0
        : rowCount;
      if (showLineSdwtColumns()) {
        if (lineSpan > 0) addText(String(item.line ?? ""), "", "line", lineSpan); // 라인(읽기 전용)
        if (sdwtSpan > 0) addText(String(item.sdwt ?? ""), "", "sdwt", sdwtSpan); // 분임조(읽기 전용 — 행 추가 시 결정)
      }
      if (yearSpan > 0) addText(String(item.year ?? ""), "year", "year", yearSpan); // 계획연도(읽기 전용)
      // (생성일: 표 끝 — 기존 생성시각 자리 — 에서 그림: 아래 생성일 칸 참조)
    }
    // 효과1/2/3(그룹 병합): 종속 셀렉트(룰 2) — 대/중/소분류 모두 값이 같으면
    // 인접 그룹과 rowSpan 병합(mergeMeta; 소분류는 같은 중분류 안).
    if (isFirst) appendEffectSelects(row, item, group, rowCount, mergeMeta);
    // BM/BM기간/목표/도전(항목별 rowSpan=2): 계획/실적 2행을 세로로 병합합니다.
    // 이 컬럼들은 "항목 단위 값"이라 2행 한 쌍에 한 칸으로 묶여 표시됩니다
    // (룰 7/8). BM기간(bm_date)은 텍스트 입력입니다.
    addDeptControlTd(row, deptNumber(item.bm_value, (value) => deptSaveFields(item, { bm_value: value })), "bm", 2);
    addDeptControlTd(row, deptText(item.bm_date, (value) => deptSaveFields(item, { bm_date: value })), "bm_date", 2);
    addDeptControlTd(row, deptNumber(item.target_value1, (value) => deptSaveFields(item, { target_value1: value })), "target", 2);
    addDeptControlTd(row, deptNumber(item.target_value2, (value) => deptSaveFields(item, { target_value2: value })), "challenge", 2);
    // 단위(항목별 rowSpan=2): param.py의 UNITS 셀렉터
    addDeptControlTd(row, deptSelect(options.unit || [], item.bm_unit, (value) => deptSaveFields(item, { bm_unit: value })), "unit", 2);
    // 과제제목(그룹 병합): 텍스트영역 + 삭제 버튼(룰 3)
    if (isFirst) appendSubjectCell(row, item, group, rowCount);
    // 중요도(항목별 rowSpan=2): priority 셀렉터(룰 5)
    addDeptControlTd(row, deptSelect(options.priority || [], item.priority, (value) => {
      deptSaveFields(item, { priority: value });
    }), "priority", 2);
    // 가중치(항목별 rowSpan=2): 숫자 입력 — 중요도 옆 가중치 값
    addDeptControlTd(row, deptNumber(item.weight, (value) => deptSaveFields(item, { weight: value })), "weight", 2);
    // 담당자(항목별 rowSpan=2): 분임조 분임원 셀렉터 — 이름 표시, id 저장(룰 6)
    addDeptControlTd(
      row,
      deptSelect(
        members.map((member) => ({ value: member.id, label: member.name || member.id })),
        owner,
        (value) => deptSaveFields(item, { dept_owner: value }),
      ),
      "owner",
      2,
    );
    // 납기(항목별 rowSpan=2): 날짜 입력(target_date — 목표 완료일)
    addDeptControlTd(row, deptDate(item.target_date, (value) => deptSaveFields(item, { target_date: value })), "target_date", 2);
    // 구분 컬럼(행 종류 표시): 계획 행(윗칸) = "목표" 라벨
    addText("목표", "", "exec");
    // 월 목표(계획 행만): t1~t12 숫자 입력(룰 10)
    for (let month = 1; month <= 12; month += 1) {
      appendDeptMonthTargetCell(row, item, month);
    }
    // 상태(항목별 rowSpan=2): STATUS 셀렉터(룰 11)
    addDeptControlTd(row, deptSelect(options.status || [], item.status, (value) => {
      deptSaveFields(item, { status: value });
    }), "status", 2);
    // 진도(항목별 rowSpan=2): 읽기 전용 라벨(룰 12) — 2행을 세로로 병합해
    // 항목 단위 값으로 한 칸에 묶여 표시됩니다(신규 행도 같은 구조).
    addText(String(item.progress ?? ""), "", "progress", 2);
    // 생성일(그룹 병합 — 계획연도 뒤에서 기존 생성시각 자리로 이동, 사용자 지시):
    // 그룹 첫 행에만 그리고 rowSpan=그룹 행 수로 병합(기존 생성일 컬럼 동작 유지).
    if (isFirst) addText(String(item.cre_date ?? ""), "cre_date", "cre_date", rowCount);
    // 최종수정시각(항목별 rowSpan=2, 읽기 전용)
    addText(String(item.updated_at ?? "").replace("T", " "), "updated_at", "updated_at", 2);
    // 과제번호(항목별 rowSpan=2): 맨 뒤 컬럼으로 이동(사용자 지시) — 과제 1건당
    // 번호 1개, 서버 자동 발급(읽기 전용). 간단히보기로 숨길 수 있음.
    addText(String(item.dept_task_no ?? ""), "task_no", "task_no", 2);
  }

  // 그룹 1개를 그립니다: 항목 N개 × 물리 2행. 식별 병합 칸은 그룹 첫 항목의
  // 계획 행에만 한 번 그리고(rowSpan=그룹 행 수), 그룹 배경 클래스(홀짝 교대)를 붙입니다.
  // mergeMeta: rowSpan 병합 블록 정보(deptComputeMergeBlocks) —
  // 시작 그룹이면 블록 rowSpan으로 칸을 그리고, 아니면 eff1/eff2/eff3 칸을 생략합니다.
  function renderDeptGroup(tbody, group, groupIndex, mergeMeta) {
    const items = group.items;
    const rowCount = items.length * 2; // 식별 병합 칸의 rowSpan
    const options = (modalMeta && modalMeta.options) || {};
    // 식별 컬럼(라인/분임조/계획연도/…/제목)은 첫 항목(원본)의 값을 씁니다 —
    // 중복 항목은 같은 값을 복사하므로 어느 것을 골라도 같습니다.
    const first = items[0];
    // 담당자 셀렉터: 그룹의 분임조에 속한 분임원(이름 표시, id 저장)
    const members =
      ((modalMeta && modalMeta.members_by_sdwt) || {})[
        String(first.sdwt ?? "").trim()
      ] || [];
    // 그룹 배경: 홀짝 교대(common.css의 행 단위 홀짝 규칙을 덮어써
    // 그룹 전체가 한 색으로 보입니다 — 병합 칸의 배경도 그룹 단위로 통일)
    const groupClass = groupIndex % 2 === 0 ? "dept-g-odd" : "dept-g-even";

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const planRow = document.createElement("tr");
      planRow.className = `dept-row-plan ${groupClass}`;
      const actualRow = document.createElement("tr");
      actualRow.className = `dept-row-actual ${groupClass}`;
      appendDeptPlanCells(planRow, item, group, index === 0, rowCount, options, members, mergeMeta);
      appendDeptActualCells(actualRow, item);
      tbody.append(planRow, actualRow);
    }
  }

  // ---------- rowSpan 병합 블록 계산(대/중/소분류 + 라인/분임조/계획년도) ----------
  // 세로 병합 + 가로 병합 표시(eff3Covered: 중분류=소분류 블록)를 계산합니다.
  // 보기모드에서만 호출됩니다(renderDeptBody — 편집모드는 병합 없이 모든 셀
  // 개별: mergeMetas 빈 배열 → 메타 undefined 폴백).
  // 정렬(대분류>중분류>소분류 우선) 후 같은 값(비어 있지 않음)의 그룹들은
  // 인접해 있습니다. 그룹별로 병합 블록 정보를 계산합니다:
  // - eff1Start/eff1Span/eff1Groups: 대분류 블록 — 시작 그룹만 칸을 그리고
  //   rowSpan = 블록 안 그룹들의 물리 행 수(항목×2) 합. eff1Groups = 블록
  //   전체 그룹(병합 칸 셀렉트 편집 시 일괄 저장 대상).
  // - eff2Start/eff2Span/eff2Groups: 중분류 서브블록 — 같은 대분류 블록 안에서
  //   같은 eff_level2의 그룹들이 이어지면 병합(서브블록 시작 그룹만 칸을 그림).
  // - eff3Start/eff3Span/eff3Groups: 소분류 서브블록 — 같은 중분류 서브블록 안에서
  //   같은 eff_level3의 그룹들이 이어지면 병합(서브블록 시작 그룹만 칸을 그림).
  // - eff3Covered(후처리 패스): 중분류 서브블록 전체 그룹의 eff_level3===eff_level2
  //   (비어 있지 않음)면 블록의 모든 메타에 true — 시작 그룹의 중분류 칸이
  //   중분류+소분류 두 컬럼을 함께 덮습니다(colSpan=2; 사용자 지시: 두 값이
  //   같으면 한 칸으로). 블록 안에 소분류가 다른 그룹이 있으면 표시하지 않습니다.
  // - lineStart/lineSpan, sdwtStart/sdwtSpan, yearStart/yearSpan: 라인/분임조/
  //   계획년도 — 독립 병합(deptComputeColMerge): 인접 그룹 같은 값이면 한 칸,
  //   시작 그룹만 칸을 그리고(span=블록 물리 행 합), 나머지는 생략.
  // 빈 값은 병합하지 않습니다(큰 빈칸 병합 방지 — 그룹별 칸 유지).
  // groups와 평행한 meta 배열을 반환합니다.
  function deptComputeMergeBlocks(groups) {
    const metas = [];
    let eff1Owner = null; // 대분류 블록의 시작 meta(span/그룹 누적 대상)
    let eff2Owner = null; // 중분류 서브블록의 시작 meta
    let eff3Owner = null; // 소분류 서브블록의 시작 meta
    let prevEff1 = "";
    let prevEff2 = "";
    let prevEff3 = "";
    let prevScopeKey = ""; // 이전 그룹의 라인|분임조 범위(다르면 병합 금지)
    for (const group of groups) {
      const first = group.items[0] || {};
      const eff1 = String(first.eff_level1 ?? "").trim();
      const eff2 = String(first.eff_level2 ?? "").trim();
      const eff3 = String(first.eff_level3 ?? "").trim();
      // 효과파악 옵션은 라인/분임조별로 다르므로, 범위가 다른 그룹끼리는
      // 대/중분류 칸을 병합하지 않습니다(각자 자기 범위의 셀렉트를 가짐).
      const scopeKey = `${String(first.line ?? "").trim()}|${String(first.sdwt ?? "").trim()}`;
      const rowCount = group.items.length * 2; // 물리 행 수(항목당 계획+실적)
      const meta = {
        eff1Start: true,
        eff1Span: rowCount,
        eff1Groups: [group],
        eff2Start: true,
        eff2Span: rowCount,
        eff2Groups: [group],
        eff3Start: true,
        eff3Span: rowCount,
        eff3Groups: [group],
      };
      if (eff1Owner && eff1 && eff1 === prevEff1 && scopeKey === prevScopeKey) {
        // 같은 대분류(비어 있지 않음) + 같은 라인/분임조 범위: 이전 블록에 합류
        // — 이 그룹은 칸을 그리지 않음
        meta.eff1Start = false;
        meta.eff1Groups = eff1Owner.eff1Groups; // 블록 공유 참조(일괄 저장 방어)
        eff1Owner.eff1Span += rowCount;
        eff1Owner.eff1Groups.push(group);
        if (eff2Owner && eff2 && eff2 === prevEff2) {
          // 같은 대분류 블록 안 같은 중분류: 이전 서브블록에 합류
          meta.eff2Start = false;
          meta.eff2Groups = eff2Owner.eff2Groups;
          eff2Owner.eff2Span += rowCount;
          eff2Owner.eff2Groups.push(group);
          if (eff3Owner && eff3 && eff3 === prevEff3) {
            // 같은 중분류 서브블록 안 같은 소분류: 이전 소분류 서브블록에 합류
            // (인접 그룹의 소분류 값이 같으면 세로 병합 — 칸은 그룹별 소분류 셀렉트)
            meta.eff3Start = false;
            meta.eff3Groups = eff3Owner.eff3Groups; // 블록 공유 참조(일괄 저장 방어)
            eff3Owner.eff3Span += rowCount;
            eff3Owner.eff3Groups.push(group);
          } else {
            eff3Owner = meta; // 새 소분류 서브블록(이 그룹이 시작)
          }
        } else {
          eff2Owner = meta; // 새 중분류 서브블록(이 그룹이 시작)
          eff3Owner = meta; // 소분류 블록도 이 그룹부터 시작
        }
      } else {
        eff1Owner = meta; // 새 대분류 블록(이 그룹이 시작)
        eff2Owner = meta; // 새 중분류 서브블록
        eff3Owner = meta; // 새 소분류 서브블록
      }
      metas.push(meta);
      prevEff1 = eff1;
      prevEff2 = eff2;
      prevEff3 = eff3;
      prevScopeKey = scopeKey;
    }
    // 라인/분임조/계획년도: 독립 컬럼 병합(대/중분류와 별개 — 각 컬럼은 자체
    // 인접 같은 값 기준으로 병합; 읽기 전용 텍스트라 일괄 저장 대상이 필요 없음).
    const colMetas = {
      line: deptComputeColMerge(groups, (item) => String(item.line ?? "").trim()),
      sdwt: deptComputeColMerge(groups, (item) => String(item.sdwt ?? "").trim()),
      year: deptComputeColMerge(groups, (item) => String(item.year ?? "").trim()),
    };
    for (let index = 0; index < metas.length; index += 1) {
      metas[index].lineStart = colMetas.line[index].start;
      metas[index].lineSpan = colMetas.line[index].span;
      metas[index].sdwtStart = colMetas.sdwt[index].start;
      metas[index].sdwtSpan = colMetas.sdwt[index].span;
      metas[index].yearStart = colMetas.year[index].start;
      metas[index].yearSpan = colMetas.year[index].span;
    }
    // 가로 병합 표시(사용자 지시: 중분류와 소분류 값이 같으면 한 칸으로):
    // 중분류 서브블록의 모든 그룹이 eff_level3 === eff_level2(비어 있지 않음)이면
    // 블록의 모든 메타에 eff3Covered=true를 표시합니다 — 시작 그룹의 중분류 칸이
    // 중분류+소분류 두 컬럼을 함께 덮고(colSpan=2), 블록 안 그룹은 소분류 칸을
    // 그리지 않습니다(appendEffectSelects). 블록 안에 소분류가 다른 그룹이 하나라도
    // 있으면 병합하지 않습니다(소분류 칸을 개별 그림 — 컬럼 어긋남 방지).
    const metaByGroup = new Map();
    for (let index = 0; index < metas.length; index += 1) {
      metaByGroup.set(groups[index], metas[index]);
    }
    for (const meta of metas) {
      if (!meta.eff2Start) continue;
      const blockFirst = (meta.eff2Groups[0].items[0] || {});
      const eff2 = String(blockFirst.eff_level2 ?? "").trim();
      if (!eff2) continue; // 빈 중분류는 병합 대상 아님(기존 정책)
      const allSame = meta.eff2Groups.every((blockGroup) => {
        const item = blockGroup.items[0] || {};
        return String(item.eff_level3 ?? "").trim() === eff2;
      });
      if (!allSame) continue;
      for (const blockGroup of meta.eff2Groups) {
        const blockMeta = metaByGroup.get(blockGroup);
        if (blockMeta) blockMeta.eff3Covered = true;
      }
    }
    return metas;
  }

  // 범용 독립 컬럼 병합 블록: 정렬 후 인접한 같은 값(비어 있지 않음) 그룹들은
  // 한 블록으로 묶습니다. groups와 평행한 { start, span } 배열을 반환합니다 —
  // 시작 그룹만 칸을 그리고(span=블록 그룹들의 물리 행 수 합), 비시작 그룹은
  // 생략(이전 병합 칸이 덮음). 라인/분임조/계획년도 같은 읽기 전용 텍스트
  // 컬럼용(값이 이미 동일하므로 일괄 저장 대상이 필요 없음).
  function deptComputeColMerge(groups, getValue) {
    const metas = [];
    let owner = null; // 현재 블록의 시작 meta(span 누적 대상)
    let prev = "";
    for (const group of groups) {
      const value = getValue(group.items[0] || {});
      const rowCount = group.items.length * 2; // 물리 행 수(항목당 계획+실적)
      const meta = { start: true, span: rowCount };
      if (owner && value && value === prev) {
        // 같은 값(비어 있지 않음): 이전 블록에 합류 — 이 그룹은 칸을 그리지 않음
        meta.start = false;
        owner.span += rowCount;
      } else {
        owner = meta; // 새 블록(이 그룹이 시작)
      }
      metas.push(meta);
      prev = value;
    }
    return metas;
  }

  // ---------- 보기모드 분류 블록 수동 정렬 (▲/▼ 재배열) ----------
  // sort_order: 그룹별 저장 정렬 번호(그룹 내 모든 행 같은 값, ''=미설정).
  // 저장이 있는 그룹은 앞쪽부터 오름차순, 미설정 그룹은 자동정렬(첫 등장) 순서
  // 유지 — deptSortGroupsByOrder가 renderDeptBody에서 적용합니다.
  // ▲/▼ 버튼(보기모드에서만, 병합된 대/중/소분류 셀 왼쪽 위아래 세로 스택)은
  // 같은 레벨의 인접 형제 블록(연속 그룹 구간)과 자리를 바꿉니다: 대분류는
  // 대분류끼리, 중분류는 같은 대분류 안에서만, 소분류는 같은 중분류 안에서만
  // (사용자 지시). 이동 결과를 sort_order로 renumber해 변경분만 POST /reorder로
  // 저장합니다.
  // 최근 렌더의 그룹 순서(재배열의 기준 — 같은 배열 참조).
  let deptRenderGroups = [];
  let deptReordering = false; // 중복 제출 방지

  function deptGroupOrderValue(group) {
    const raw = String((group.items[0] || {}).sort_order ?? "").trim();
    if (raw === "") return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : null;
  }

  // 그룹 배열을 sort_order 순으로 제자리 정렬(안정): 저장된 그룹 우선(오름차순),
  // 미설정 그룹은 첫 등장(자동정렬) 순서 유지.
  function deptSortGroupsByOrder(groups) {
    const autoIndex = new Map();
    groups.forEach((group, i) => autoIndex.set(group, i));
    groups.sort((a, b) => {
      const oa = deptGroupOrderValue(a);
      const ob = deptGroupOrderValue(b);
      const ia = autoIndex.get(a);
      const ib = autoIndex.get(b);
      if (oa !== null && ob !== null) return oa !== ob ? oa - ob : ia - ib;
      if (oa !== null) return -1;
      if (ob !== null) return 1;
      return ia - ib;
    });
  }

  // 블록 식별 키: level별 "그 레벨과 그 부모 레벨들의 eff 값 + 라인/분임조 scope".
  // scope를 포함하는 이유는 시각적 병합(deptComputeMergeBlocks)이 eff 값과 scope가
  // 모두 같은 인접 그룹만 합치기 때문 — 재배열 블록도 보이는 병합 칸과
  // 일치해야 합니다(같은 eff1이라도 scope가 다르면 별개 칸·별개 블록).
  function deptEffScope(group) {
    const first = (group && group.items && group.items[0]) || {};
    return `${String(first.line ?? "").trim()}|${String(first.sdwt ?? "").trim()}`;
  }
  function deptEffBlockKey(group, level) {
    const first = (group && group.items && group.items[0]) || {};
    const scope = deptEffScope(group);
    const eff1 = String(first.eff_level1 ?? "").trim();
    const eff2 = String(first.eff_level2 ?? "").trim();
    const eff3 = String(first.eff_level3 ?? "").trim();
    if (level <= 1) return `1|${eff1}|${scope}`;
    if (level === 2) return `2|${eff1}|${eff2}|${scope}`;
    return `3|${eff1}|${eff2}|${eff3}|${scope}`;
  }
  function deptEffParentKey(group, level) {
    const first = (group && group.items && group.items[0]) || {};
    const scope = deptEffScope(group);
    const eff1 = String(first.eff_level1 ?? "").trim();
    const eff2 = String(first.eff_level2 ?? "").trim();
    if (level <= 1) return `1|${scope}`;
    if (level === 2) return `2|${eff1}|${scope}`;
    return `3|${eff1}|${eff2}|${scope}`;
  }

  // startIndex 그룹이 속한 level 블록(같은 키의 연속 그룹 구간) { start, end }.
  function deptFindBlock(groups, startIndex, level) {
    if (startIndex < 0 || startIndex >= groups.length) return null;
    const key = deptEffBlockKey(groups[startIndex], level);
    let start = startIndex;
    let end = startIndex;
    while (start - 1 >= 0 && deptEffBlockKey(groups[start - 1], level) === key) start -= 1;
    while (end + 1 < groups.length && deptEffBlockKey(groups[end + 1], level) === key) end += 1;
    return { start, end };
  }

  // 같은 레벨·같은 부모 분류의 인접 형제 블록(direction: -1 위, +1 아래). 없으면 null.
  function deptFindSiblingBlock(groups, block, level, direction) {
    const parentKey = deptEffParentKey(groups[block.start], level);
    if (direction < 0) {
      let i = block.start - 1;
      if (i < 0) return null;
      const runEnd = i;
      while (i - 1 >= 0 && deptEffBlockKey(groups[i - 1], level) === deptEffBlockKey(groups[i], level)) i -= 1;
      if (deptEffParentKey(groups[i], level) !== parentKey) return null;
      return { start: i, end: runEnd };
    }
    let j = block.end + 1;
    if (j >= groups.length) return null;
    const runStart = j;
    while (j + 1 < groups.length && deptEffBlockKey(groups[j + 1], level) === deptEffBlockKey(groups[j], level)) j += 1;
    if (deptEffParentKey(groups[runStart], level) !== parentKey) return null;
    return { start: runStart, end: j };
  }

  // ▲/▼ 클릭: 블록과 인접 형제 자리맞춤(swap) → sort_order renumber → 변경 그룹만 저장 → 재렌더.
  async function deptReorderBlock(level, groupKey, direction) {
    if (deptReordering) return;
    const groups = deptRenderGroups;
    if (!groups.length) return;
    let index = -1;
    for (let i = 0; i < groups.length; i += 1) {
      if (groups[i].key === groupKey) { index = i; break; }
    }
    if (index < 0) return;
    const block = deptFindBlock(groups, index, level);
    if (!block) return;
    const sibling = deptFindSiblingBlock(groups, block, level, direction);
    if (!sibling) {
      window.showToast(direction < 0 ? "이미 맨 앞입니다." : "이동할 블록이 없습니다.");
      return;
    }
    // 새 순서: 두 블록(연속 구간) 자리맞춤 — 인접해 있으므로 before+second+first+after.
    const first = block.start < sibling.start ? block : sibling;
    const second = block.start < sibling.start ? sibling : block;
    const order = groups
      .slice(0, first.start)
      .concat(groups.slice(second.start, second.end + 1))
      .concat(groups.slice(first.start, first.end + 1))
      .concat(groups.slice(second.end + 1));
    // renumber + 변경분만 수집(미설정→설정 포함): 행 sort_order 메모리 갱신도 함께.
    const updates = [];
    order.forEach((group, i) => {
      if (deptGroupOrderValue(group) !== i) {
        for (const item of group.items) item.sort_order = String(i);
        updates.push({ row_ids: group.items.map((it) => it.row_id), sort_order: i });
      }
    });
    if (!updates.length) return;
    deptReordering = true;
    try {
      await window.requestJson(`${API_BASE}/reorder`, {
        method: "POST",
        body: JSON.stringify({ updates }),
      });
      render(); // 재렌더: 그룹 재정렬이 새 sort_order를 반영(버튼도 새 순서에 재생성)
    } catch (error) {
      window.showToast(`순서를 저장하지 못했습니다: ${error.message}`, true);
      await loadItems(); // 실패 시 서버 값으로 되돌림
    } finally {
      deptReordering = false;
    }
  }

  // 병합된 분류 셀 왼쪽 위아래(▲ 위·▼ 아래 세로 스택) 삼각형 버튼(보기모드 전용).
  // level(1/2/3)·그룹 키를 실어 클릭 시 deptReorderBlock이 블록을 찾게 합니다.
  function deptAddReorderButtons(td, level, group) {
    if (!td || !group) return;
    td.classList.add("dept-reorder-cell"); // position:relative 기준(삼각형 버튼 absolute)
    const make = (dir, glyph, label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `dept-reorder-btn dept-reorder-${dir}`;
      btn.dataset.reorderLevel = String(level);
      btn.dataset.reorderDir = dir === "up" ? "-1" : "1";
      btn.dataset.reorderKey = group.key;
      btn.setAttribute("aria-label", label);
      btn.title = label;
      btn.textContent = glyph;
      return btn;
    };
    td.append(make("up", "▲", "위로 정렬"), make("down", "▼", "아래로 정렬"));
  }

  // 부서 표 본문: group_no로 그룹핑 → 항목당 물리 2행 렌더 → 맨 아래 템플릿 행([새로운 업무 추가하기]).
  // 필터로 그룹이 쪼개지면 일치하는 항목만 그려집니다(그룹 병합 rowSpan도
  // 그려진 행 수에 맞춰 조절됩니다). 그룹 번호가 없는 구 데이터는 독립 그룹입니다.
  // rowSpan 병합: 정렬 후 같은 값의 인접 그룹은 한 칸으로 합칩니다
  // (deptComputeMergeBlocks — 대/중/소분류 + 라인/분임조/계획년도; 시작 그룹만
  // 칸을 그리고, 나머지는 이전 칸이 덮음).
  function renderDeptBody() {
    if (!deptTbody) return;
    deptTbody.replaceChildren();
    // 그룹핑: 첫 등장 순서 유지(서버는 row_id 순으로 내려주므로 원본이 파생 항목보다 앞섬)
    const groups = [];
    const groupByKey = new Map();
    for (const item of getCurrentPageItems()) {
      const key = deptGroupKey(item);
      let group = groupByKey.get(key);
      if (!group) {
        group = { key, items: [] };
        groupByKey.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    for (const group of groups) sortDeptGroupItems(group);
    // 분류 블록 수동 정렬(sort_order): 저장된 그룹 우선(오름차순), 미설정은 자동
    // 순서(첫 등장) 유지. ▲/▼ 재배열(deptReorderBlock)이 이 순서를 저장·복원합니다.
    deptSortGroupsByOrder(groups);
    deptRenderGroups = groups; // 재배열 기준(같은 배열 참조 — 버튼 클릭 시 사용)
    // 모드별 병합(사용자 지시: 병합 기능은 보기모드에서만 적용):
    // - 보기모드: deptComputeMergeBlocks로 병합 블록 계산 — 세로 rowSpan
    //   (대/중/소분류 + 라인/분임조/계획년도) + 중분류=소분류 가로 병합(eff3Covered).
    // - 편집모드: 빈 배열 → 그룹별 메타가 undefined → 모든 칸을 그룹별 개별 칸으로
    //   그립니다(appendDeptPlanCells/appendEffectSelects의 mergeMeta 폴백 경로).
    const mergeMetas = deptEditMode ? [] : deptComputeMergeBlocks(groups);
    let groupIndex = 0;
    for (const group of groups) {
      renderDeptGroup(deptTbody, group, groupIndex, mergeMetas[groupIndex]);
      groupIndex += 1;
    }
    if (deptTemplateRow) deptTbody.append(deptTemplateRow);
    deptDDEnhanceAll(); // 새 행 셀렉터 → 커스텀 드롭다운 강화(트리거+팝업)
    applyDeptEditLock(); // 새 컨트롤에 보기모드 잠금 반영(편집모드=전부 활성화)
  }

  // [새로운 업무 추가하기] 버튼: 부서 과제 1건 추가 후 목록을 다시 불러옵니다.
  // 계획년도는 목표년도 저장값(parameters target_year — 기준정보에서 관리),
  // 분임조는 툴바 선택값(있으면), 상태는 미설정.
  // 과제번호(계획년도+생성일+분임조+일련3자리)/라인/과제주인은 서버가 채웁니다.
  async function addDeptRow(button) {
    if (deptAdding) return;
    deptAdding = true;
    if (button) button.disabled = true;
    const goalYear = await fetchTargetYear();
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
    // [업무 추가] 버튼·분류 정렬(▲/▼) 버튼 클릭은 tbody에 이벤트 위임으로 처리합니다.
    deptTbody.addEventListener("click", (event) => {
      const reorderBtn = event.target.closest(".dept-reorder-btn");
      if (reorderBtn) {
        const level = Number(reorderBtn.dataset.reorderLevel);
        const dir = Number(reorderBtn.dataset.reorderDir);
        const key = reorderBtn.dataset.reorderKey;
        if (level && key) deptReorderBlock(level, key, dir);
        return;
      }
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
  // 우선순위: 협업 범위 > 분임원 선택(관리자 모드) > 전체(관리자 모드 칸1)
  // > 개인 모드 범위/버킷. 버킷(상태 칸) 필터는 어떤 범위와도 조합됩니다.
  function thumbListQuery() {
    const params = new URLSearchParams();
    // 상태 버킷 필터: 범위 칸1/협업이 선택된 상태에서 상태 칸을 눌렀을 때만 값이 있습니다.
    const bucketValue =
      thumbFilter !== "none" && THUMB_STATUS_KEYS.includes(thumbFilter)
        ? thumbFilter
        : "";
    const memberValue = sdwtMemberSelect ? sdwtMemberSelect.value : "";
    if (thumbScope === "collab") {
      // 협업 범위: 내가 공동 작업자인 과제(+ 버킷)
      params.set("scope", "collab");
      if (bucketValue) params.set("bucket", bucketValue);
    } else if (memberValue) {
      // 분임원 선택(관리자 모드): 선택한 분임원이 과제주인인 업무(+ 버킷)
      params.set("member", memberValue);
      if (bucketValue) params.set("bucket", bucketValue);
    } else if (sdwtMemberSelect) {
      // 관리자 모드 칸1 범위('전체'): 모든 과제(+ 버킷) — 옛 '관리자 보기' 체크와 동일
      params.set("admin_view", "1");
      if (bucketValue) params.set("bucket", bucketValue);
    } else if (thumbFilter !== "none") {
      // 개인 모드: 내 업무/협업 범위 토글 또는 상태 버킷 필터(기본 scope=thumbScope)
      if (thumbFilter === "mine" || thumbFilter === "collab") {
        params.set("scope", thumbFilter);
      } else {
        params.set("scope", thumbScope);
        params.set("bucket", thumbFilter);
      }
    }
    // 개인 모드 + 필터 없음: 빈 쿼리 → 서버 기본(담당/협력 범위)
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
    // 부서 화면: 조회된 목록의 카드.task_no를 모으아 render() 전에 표시 정보
    // (과제제목/담당자/요청 상태)를 조회합니다 — 캐시 적중으로 라벨/담당자 칸이
    // 깜빡임 없이 그려집니다(개인 화면 no-op).
    if (TABLE === "task_dept") {
      const taskNos = [];
      for (const item of items) taskNos.push(...deptParseTaskNos(item));
      await refreshCardTaskInfo(taskNos);
    }
    // 계획연도 필터: 조회된 목록의 year 컬럼 기준으로 옵션을 다시 만들고 기본
    // 선택(오늘이 속한 해)을 적용합니다. render() 전에 만들어야 필터된 목록이 그려집니다.
    fillToolbarYearOptions();
    render();
    refreshThumbs();
  }

  // ---------- 제목줄 요약 썸네일 (개인 화면) ----------
  // 칸1/협업 칸은 범위 선택 버튼입니다: 클릭하면 세 상태 칸(진행중/시작전·
  // 미설정/보류·취소)이 0으로 리셋된 뒤 1씩 카운트업해 선택한 범위의 값으로
  // 세팅됩니다. 색으로 현재 범위를 구분합니다(칸1=그린, 협업=바이올렛: 활성
  // 버튼 배경+상태 칸 숫자 색). summary API가 범위를 한 번에 주므로 클릭 시에는
  // 재조회하지 않습니다. 협업 개수는 목록 API가 일반 사용자에게 본인 과제만
  // 주는 것과 달리 서버가 전체 과제에서 계산하므로 별도 조회가 필요합니다.
  // 칸1 범위는 모드에 따라 다릅니다: 개인 모드='내 업무'(owner=나), 관리자
  // 모드=조회 범위 셀렉터 기준('전체'=모든 과제, 분임원 선택=그 사람 담당
  // 업무) — 라벨·개수·버킷 카운트가 셀렉터에 따라 갱신됩니다.
  // 스트립 요소는 개인 화면(task_indi.html)에만 있으므로 없으면 건너뜁니다.
  const THUMB_STATUS_KEYS = ["doing", "ready_notset", "hold_drop", "comp"];
  // 현재 범위: mine(칸1 — 관리자 모드에서는 '전체/분임원' 의미) | collab
  let thumbScope = "mine";
  // 최근 summary 응답 {mine: {...}, collab: {...}, all: {...}, member?: {...}}
  // (member는 관리자 모드에서 분임원 선택 시 refreshThumbs가 요청해 채웁니다)
  let thumbData = null;
  const thumbTimers = new Map(); // 칸 키 -> 카운트업 인터벌

  // 목록 필터 상태: none | mine | collab | doing | ready_notset | hold_drop | comp
  // 썸네일 버튼 클릭 시 list API의 scope/member/admin_view·bucket 파라미터로
  // 재조회합니다. 필터는 토글로 해제하지 않습니다(같은 버튼 재클릭도 필터 유지).
  let thumbFilter = "none";

  // 범위별 summary 그룹: collab → collab; 칸1 범위 → 개인 모드=mine,
  // 관리자 모드=분임원 선택 시 member, '전체'면 all. 데이터 없으면 null.
  function scopeGroup(scope) {
    if (!thumbData) return null;
    if (scope === "collab") return thumbData.collab || null;
    if (sdwtMemberSelect) {
      const memberValue = sdwtMemberSelect.value;
      if (memberValue) return thumbData.member || null;
      return thumbData.all || null;
    }
    return thumbData.mine || null;
  }

  // 칸1 라벨/타이틀 갱신(관리자 모드 전용 — 셀렉터가 있으면 동작):
  // '전체' → '전체 업무', 분임원 이름 선택 → 'ooo 업무'(이름은 modalMeta의
  // coworkers에서 찾고, 없으면 id 표시). 개인 모드에서는 셀렉터가 없어 no-op.
  function updatePrimaryThumbLabel() {
    if (!sdwtMemberSelect) return;
    const label = document.getElementById("tm-thumb-mine-label");
    const memberValue = sdwtMemberSelect.value;
    let text = "전체 업무";
    if (memberValue) {
      const members = (modalMeta && modalMeta.coworkers) || [];
      const found = members.find((item) => item.id === memberValue);
      text = `${found ? found.name || found.id : memberValue} 업무`;
    }
    if (label) label.textContent = text;
    const button = label ? label.closest("button") : null;
    if (button) button.title = `클릭: ${text} 기준 상태 집계 보기`;
  }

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
      // 칸1 범위(개인=내 업무, 관리자=전체/분임원)=그린, 협업=바이올렛
      strip.classList.toggle("tm-scope-mine", scope !== "collab");
      strip.classList.toggle("tm-scope-collab", scope === "collab");
    }
    for (const button of document.querySelectorAll(".tm-thumb-scope")) {
      const active = button.dataset.scope === scope;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    // 합계 칸: 칸1 = 칸1 범위의 전체 개수(개인=mine, 관리자=선택 범위),
    // 협업 = 협업 전체 개수 — 활성 범위와 무관하게 항상 각 칸의 범위를 표시.
    const primaryGroup = scopeGroup("mine") || {};
    setThumbCell("mine", primaryGroup.total || 0);
    setThumbCell("collab", thumbData && thumbData.collab ? thumbData.collab.total : 0);
    // 상태 칸: 선택한 범위의 값으로 리셋/카운트업 또는 바로 세팅합니다.
    for (const key of THUMB_STATUS_KEYS) {
      const group = scopeGroup(scope) || {};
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
    updatePrimaryThumbLabel();
    try {
      // 관리자 모드 + 분임원 선택: member 그룹도 함께 요청(칸1 'ooo 업무' 집계).
      // 서버는 개인 모드에서 member 파라미터를 무시하므로 개인 화면에는 영향 없음.
      const memberValue = sdwtMemberSelect ? sdwtMemberSelect.value : "";
      const query = memberValue ? `?member=${encodeURIComponent(memberValue)}` : "";
      thumbData = await window.requestJson(`${API_BASE}/summary${query}`);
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

  // 계획연도 필터 옵션: 조회된 목록의 year 컬럼 유니크 값 + 오늘이 속한 해.
  // "전체" 옵션 없이 항상 특정 연도가 선택됩니다(4자리 연도 문자열: 사전순=숫자순).
  // 첫 진입(또는 선택된 연도가 목록에서 사라진 경우): 오늘이 속한 해를 기본 선택합니다.
  // loadItems()마다 호출 — 옵션은 최신 데이터에 맞춰지고, 선택은 유지됩니다.
  function fillToolbarYearOptions() {
    if (!yearFilterSelect) return;
    const today = String(new Date().getFullYear());
    const values = new Set(items.map((row) => String(row.year ?? "").trim()).filter(Boolean));
    values.add(today); // 목록에 없어도 오늘이 속한 해는 옵션에 포함
    const sorted = [...values].sort();
    yearFilterSelect.replaceChildren();
    for (const value of sorted) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      yearFilterSelect.append(option);
    }
    if (!filterYear || !values.has(filterYear)) filterYear = today;
    yearFilterSelect.value = filterYear;
    updateGoalHeadCell(); // 헤더 "목표" 칸에 선택 연도 뒷자리 2자를 반영합니다
  }

  // 표 헤더 "목표" 그룹 칸에 선택된 계획연도의 뒷자리 2개를 보여줍니다("27 목표" 형식).
  // (출처 = 툴바 계획연도 필터. 연도가 없거나 YYYY 형식이 아니면 "목표"만 표시)
  function updateGoalHeadCell() {
    if (!goalHeadCell) return;
    const year = String(filterYear ?? "").trim();
    const suffix = /^\d{4}$/.test(year) ? year.slice(-2) : "";
    goalHeadCell.textContent = suffix ? `${suffix} 목표` : "목표";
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

  // 모달 안의 효과파악 범위: 폼에서 선택된 라인/분임조로 좁힙니다.
  // (효과파악 분류는 라인/분임조별로 따로 설정되어 있음)
  // 선택이 비어 있으면 전체 조합 대상(구동작 유지).
  function modalEffScope() {
    const lineSelect = document.getElementById("tm-field-line");
    const sdwtSelect = document.getElementById("tm-field-sdwt");
    return {
      line: lineSelect ? String(lineSelect.value ?? "").trim() : "",
      sdwt: sdwtSelect ? String(sdwtSelect.value ?? "").trim() : "",
    };
  }

  // 효과파악 소분류 옵션: effTree 조합에서 유니크 소분류 값만 뽑습니다.
  // 모달에서 선택된 라인/분임조 범위의 조합만 대상으로 삼습니다.
  // 값의 앞뒤 공백을 제거합니다: 시드 정의에 공백이 섞인 값이 있어 저장값
  // (서버에서 strip됨)과 정확히 일치하지 않아 수정 모달에서 체크가
  // 보이지 않는 문제를 방지합니다. (공백 제거 후 중복도 함께 제거)
  function effAllLevel3Values() {
    const scope = modalEffScope();
    const out = [];
    for (const combo of effTree) {
      if (!effComboInScope(combo, scope)) continue;
      const value = String(combo.eff_level3 ?? "").trim();
      if (!value || out.some((option) => option.value === value)) continue;
      out.push({ value, label: value });
    }
    return out;
  }

  // 모달에서 라인/분임조가 바뀌면: 새 범위의 효과파악 선택 상자를 다시 만듭니다.
  // 기존에 체크된 소분류가 새 옵션에 없으면 체크는 풀립니다(값 확인은 저장 시).
  function refreshEffBoxForScope() {
    const box = document.getElementById("tm-field-eff_level3");
    const checked = box
      ? box.querySelector('input[type="checkbox"]:checked')
      : null;
    fillEffBox(checked ? String(checked.value).trim() : "");
    syncEffPath();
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
    const scope = modalEffScope();
    const combo = effTree.find(
      (item) =>
        effComboInScope(item, scope) &&
        String(item.eff_level3 ?? "").trim() === value,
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

  // 필드별 부가 이벤트: 라인->분임조 옵션, 년도->과제번호,
  // 라인/분임조->효과파악 옵션(각 라인/분임조만의 분류로 다시 좁힘).
  function wireFieldEvents(key, input) {
    if (key === "line") {
      input.addEventListener("change", () => {
        fillSdwtOptions(input.value, "");
        refreshEffBoxForScope(); // 바뀐 라인 범위의 효과파악 옵션으로 재구성
      });
    } else if (key === "sdwt") {
      input.addEventListener("change", () => refreshEffBoxForScope());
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

  // 부서과제 표시 필드(개인 화면 모달, 생성일자 오른쪽):
  // 라벨 "부서과제" + 아래에 dept_flag 값 표시(Y→Yes, 나머지→No).
  // 읽기전용 표시 — dept_flag는 부서과제 승인(dept_sign) 흐름으로 바뀌므로
  // 이 모달에서는 편집하지 않는다.
  function buildDeptFlagField() {
    const wrapper = document.createElement("div");
    wrapper.className = "tm-form-field tm-fw-dept_flag";
    const caption = document.createElement("span");
    caption.textContent = "부서과제";
    const value = document.createElement("span");
    value.className = "tm-deptflag-value";
    value.id = "tm-deptflag-value";
    value.textContent = "No"; // 추가 모드 기본값(저장값은 fillForm이 덮어씀)
    wrapper.append(caption, value);
    return wrapper;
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
    // 개인 화면: 생성일자 오른쪽에 부서과제 표시 필드(읽기전용 Yes/No)
    if (TABLE === "task_indi") {
      row1Left.append(buildDeptFlagField());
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

  function fillForm(row, goalYear = "") {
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

    // 부서과제 표시(개인 화면 모달): Y→Yes, 나머지(N/빈값/추가 모드)→No
    const deptFlagValue = document.getElementById("tm-deptflag-value");
    if (deptFlagValue) {
      deptFlagValue.textContent =
        row && String(row.dept_flag ?? "") === "Y" ? "Yes" : "No";
    }

    if (!row) {
      // 추가 모드 기본값: 생성일자는 오늘(비활성), 계획년도는 목표년도 저장값(없으면 올해)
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
      // goalYear: openFormModal이 기준정보에 저장된 목표년도를 받아 전달합니다.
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
        // 조합은 모달에서 선택된 라인/분임조 범위 안에서 찾습니다
        // (같은 소분류라도 라인/분임조마다 다른 대/중분류일 수 있음).
        // 소분류 선택이 없으면 세 항목 모두 빈 값으로 저장됩니다.
        const scope = modalEffScope();
        const combo = value3
          ? effTree.find(
              (item) =>
                effComboInScope(item, scope) &&
                String(item.eff_level3 ?? "").trim() === value3,
            )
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

  // 조회 범위 셀렉터 채움(개인 화면, 관리자 모드 전용 — 요소가 있을 때만 동작):
  // 첫 옵션 '전체'(기본) = 모든 과제 조회, 이후 modal_options의 coworkers =
  // 로그인 사용자와 동일 분임조 소속 사용자(본인 제외)를 이름으로 나열하고,
  // 이름 선택 시 그 사람이 과제주인인 업무만 조회합니다. 분임원이 없으면
  // 셀렉터는 숨김 상태로 유지(값은 '전체' — 전체 조회). applyModalMeta가
  // 호출될 때마다 멱등하게 다시 채우며, 아직 유효한 선택값은 보존합니다.
  function fillSdwtMemberSelect() {
    if (!sdwtMemberSelect || !modalMeta) return;
    const members = modalMeta.coworkers || [];
    const current = sdwtMemberSelect.value; // 재구성 전에 현재 선택을 기억
    sdwtMemberSelect.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "전체";
    sdwtMemberSelect.append(empty);
    for (const member of members) {
      const option = document.createElement("option");
      option.value = member.id;
      option.textContent = member.name || member.id;
      sdwtMemberSelect.append(option);
    }
    // 다시 채운 뒤에도 선택한 분임원이 목록에 있으면 선택을 유지합니다.
    if (current && members.some((member) => member.id === current)) {
      sdwtMemberSelect.value = current;
    }
    sdwtMemberSelect.hidden = members.length === 0;
    updatePrimaryThumbLabel(); // 썸네일 칸1 라벨('전체 업무'/'ooo 업무') 맞춤
  }

  // modalMeta를 폼 옵션과 코드->라벨 표시 매핑에 반영합니다.
  function applyModalMeta() {
    if (!modalMeta) return;
    fillSdwtMemberSelect();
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

  // requestCtx: 받은 과제 요청 컨텍스트 {taskNo} — 전달하면 거절 버튼이 표시되고
  // 저장이 "수락"이 됩니다(handleFormSubmit이 가로채 accept_request 호출).
  // null(기본) = 일반 추가/수정 모달(과제추가 버튼/행 수정 버튼 — 기존 동작).
  async function openFormModal(row, requestCtx = null) {
    try {
      await ensureModalData();
    } catch (error) {
      window.showToast(`모달 옵션을 불러오지 못했습니다: ${error.message}`, true);
    }
    editingRowId = row ? row.row_id : null;
    requestContext = requestCtx;
    if (formRejectButton) formRejectButton.hidden = !requestCtx;
    formTitle.textContent = row ? "과제 수정" : "과제 추가";
    applyModalMeta();
    fillToolbarOrgOptions(); // 옵션 재시도 성공 시 툴바 셀렉터도 맞춥니다.
    applyToolbarOrgDefaults(); // 첫 진입 필터가 아직 미적용이면 접속자 소속으로 채웁니다.
    // 추가 모드 계획년도 기본값으로 쓸 목표년도를 조회합니다(실패 시 빈 값 → 올해).
    const goalYear = await fetchTargetYear();
    fillForm(row || null, goalYear);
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
    // 요청 컨텍스트 해제(거절 버튼 표시는 다음 openFormModal 호출 때 재설정)
    requestContext = null;
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    // 받은 과제 요청 컨텍스트: 저장=수락(나의 과제로 등록) — accept_request가
    // 처리합니다(폼 값 + owner=나/dept_sign=Y/dept_flag=Y + 요청 항목 삭제).
    if (requestContext) {
      await acceptTaskRequest();
      return;
    }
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

  // ---------- 받은 과제 요청 (개인 화면 배너 / 제목 리스트 모달 / 수락·거절) ----------
  // 부서 카드 [담당자 배정] → 분임원 요청 → parameters(task_request) 항목 →
  // 이 화면을 열 때 나에게 온 수락 대기 요청이 있으면 툴바 가운데 빨간 배너
  // 버튼("새로 배정 받은 TASK가 N개 있습니다.")이 표시됩니다.
  // 배너 클릭 → 받은 과제 제목 리스트 모달 → 제목 클릭 → 과제 폼 모달
  // (openFormModal의 요청 컨텍스트 — 거절 버튼 포함):
  //   저장 = 수락(accept_request: owner=나, dept_sign=Y, dept_flag=Y, 항목 삭제)
  //   거절 = reject_request(항목 상태 "reject"로 변경, 과제는 그대로)
  //   취소 = 보류(닫기만 — 항목 유지)
  // 서버: GET /api/task_indi/task_requests (내 수락 대기 요청 과제 행 목록).
  let taskRequests = []; // 내 수락 대기 요청 과제 행(배너 개수/리스트 모달 데이터)

  async function refreshRequestBanner() {
    if (!requestBanner) return; // 개인 화면 전용(부서 화면에서는 null)
    try {
      const data = await window.requestJson(`${API_BASE}/task_requests`);
      taskRequests = data.items || [];
    } catch (error) {
      taskRequests = [];
    }
    if (taskRequests.length > 0) {
      requestBanner.hidden = false;
      requestBanner.textContent = `새로 배정 받은 TASK가 ${taskRequests.length}개 있습니다.`;
    } else {
      requestBanner.hidden = true;
      requestBanner.textContent = "";
    }
  }

  // 수락(저장): POST accept_request {task_no, values} — 폼 값 저장 +
  // owner=나/dept_sign=Y/dept_flag=Y + 요청 항목 삭제. 성공 시 목록/배너 갱신.
  async function acceptTaskRequest() {
    if (!requestContext) return;
    const taskNo = requestContext.taskNo;
    const values = collectFormValues();
    const submitButton = document.getElementById("tm-form-submit");
    if (submitButton) submitButton.disabled = true;
    try {
      await window.requestJson(`${API_BASE}/accept_request`, {
        method: "POST",
        body: JSON.stringify({ task_no: taskNo, values }),
      });
      window.showToast("과제를 수락했습니다. 나의 과제로 등록했습니다.");
      closeFormModal();
      await loadItems();
      await refreshRequestBanner();
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  }

  // 거절: POST reject_request {task_no} — 요청 항목의 상태만 "reject"로
  // 변경(과제는 그대로). 성공 시 배너만 갱신(내 목록에는 어차피 없음).
  async function rejectTaskRequest() {
    if (!requestContext || !formRejectButton) return;
    const taskNo = requestContext.taskNo;
    formRejectButton.disabled = true;
    try {
      await window.requestJson(`${API_BASE}/reject_request`, {
        method: "POST",
        body: JSON.stringify({ task_no: taskNo }),
      });
      window.showToast("과제 요청을 거절했습니다.");
      closeFormModal();
      await refreshRequestBanner();
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      formRejectButton.disabled = false;
    }
  }

  // 받은 과제 제목 리스트 모달(배너 클릭): 제목 클릭 → 과제 폼 모달
  // (openFormModal의 요청 컨텍스트 — 거절 버튼 포함)이 열립니다.
  let requestListModal = null; // 모달 요소 캐시(첫 오픈 시 생성)

  function buildRequestListModal() {
    const dialog = document.createElement("dialog");
    dialog.className = "tm-modal tm-reqlist-modal";
    dialog.setAttribute("aria-label", "받은 과제 요청");

    const title = document.createElement("h2");
    title.textContent = "받은 과제 요청";
    dialog.append(title);

    const hint = document.createElement("p");
    hint.className = "tm-memberreq-hint";
    hint.textContent =
      "과제 제목을 클릭하면 상세를 볼 수 있습니다 — [저장]은 수락(나의 과제로 등록), [거절]은 거부, [취소]는 보류입니다.";
    dialog.append(hint);

    const listWrap = document.createElement("div");
    listWrap.className = "tm-personal-list-wrap";
    const table = document.createElement("table");
    table.className = "tm-table";
    const tbody = document.createElement("tbody");
    table.append(tbody);
    listWrap.append(table);
    dialog.append(listWrap);

    root.append(dialog); // .task-manager 루트 아래 설치
    return { dialog, tbody };
  }

  function renderRequestList() {
    if (!requestListModal) return;
    const { tbody } = requestListModal;
    tbody.replaceChildren();
    if (taskRequests.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      const span = document.createElement("div");
      span.className = "tm-empty";
      span.textContent = "받은 과제 요청이 없습니다.";
      cell.append(span);
      row.append(cell);
      tbody.append(row);
      return;
    }
    for (const task of taskRequests) {
      const row = document.createElement("tr");
      row.className = "tm-personal-row";
      const cell = document.createElement("td");
      cell.classList.add("tm-td-left");
      const subject = String(task.subject || "").trim();
      cell.textContent = subject || String(task.task_no || "");
      cell.title = `${subject || "(제목 없음)"} (${task.task_no || ""})`;
      row.append(cell);
      // 제목 클릭: 리스트 모달을 닫고 과제 폼 모달(요청 컨텍스트)을 엽니다.
      row.addEventListener("click", () => {
        requestListModal.dialog.close();
        openFormModal(task, { taskNo: String(task.task_no || "") });
      });
      tbody.append(row);
    }
  }

  function openRequestListModal() {
    if (!requestListModal) requestListModal = buildRequestListModal();
    renderRequestList();
    if (!requestListModal.dialog.open) requestListModal.dialog.showModal();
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

  // ---------- 목표년도(parameters 테이블 target_year) 조회 ----------
  // 수정 UI는 기준정보 관리 화면(tool_kit)으로 이동했습니다. 과제 화면에서는
  // 저장값을 읽어 과제추가 모달 계획년도 기본값/부서 과제 추가 연도로만 씁니다.
  const TARGET_YEAR_API = "/task_manager/api/params/target_year";
  let targetYearCache = null;

  // 저장된 목표년도를 조회합니다. 한 번 조회한 값은 캐시하고, 실패 시에는
  // 캐시하지 않고 빈 문자열을 돌려줍니다(다음 호출에서 다시 시도).
  async function fetchTargetYear() {
    if (targetYearCache !== null) return targetYearCache;
    try {
      const data = await window.requestJson(TARGET_YEAR_API);
      targetYearCache = String(data.value ?? "").trim();
    } catch (error) {
      return "";
    }
    return targetYearCache;
  }

  // ---------- 이벤트 등록 ----------
  // 간트 차트 생성기에서 날짜 저장 시 목록 캐시를 맞춰 갱신합니다.
  document.addEventListener("tm:gantt-saved", () => {
    loadItems();
  });

  addButton.addEventListener("click", (event) => {
    if (TABLE === "task_dept") {
      // 슬라이드 토글: 세그먼트("보기"/"편집") 클릭으로 모드를 바로 설정
      // (이미 활성인 세그먼트 클릭 = 변화 없음). thumb/트랙 가장자리 클릭은 무시.
      const opt = event.target.closest(".tm-mode-opt");
      if (!opt) return;
      if ((opt.dataset.mode === "edit") !== deptEditMode) toggleDeptEditMode();
    } else {
      // 개인 화면: 과제추가 모달 열기(기존 동작).
      openFormModal(null);
    }
  });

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
  // 받은 과제 요청: 배너 클릭 → 제목 리스트 모달, 폼 모달 거절 버튼 → 요청 거절.
  if (requestBanner) {
    requestBanner.addEventListener("click", openRequestListModal);
  }
  if (formRejectButton) {
    formRejectButton.addEventListener("click", rejectTaskRequest);
  }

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

  // 계획연도 필터 셀렉터(부서 화면에만 요소가 존재): 연도를 바꾸면
  // 표 헤더 "목표" 칸의 뒷자리 2자와 목록(해당 연도 과제만)을 갱신합니다.
  if (yearFilterSelect) {
    yearFilterSelect.addEventListener("change", () => {
      filterYear = yearFilterSelect.value;
      currentPage = 1;
      updateGoalHeadCell(); // 헤더 "목표" 칸에 선택 연도 뒷자리 2자를 반영
      render();
    });
  }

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

  // 요약 썸네일 버튼: 칸1/협업은 집계 범위를 전환하고, 네 상태 칸은 해당
  // 상태 그룹으로 목록을 필터합니다. 필터는 토글로 해제하지 않습니다.
  // (개인 화면에만 존재)
  // 칸1 클릭은 관리자 모드에서 분임원 선택을 유지합니다 — 칸1 자체가 셀렉터
  // 범위('전체' 또는 선택된 분임원)의 업무 목록이므로 별도 해제가 불필요.
  for (const button of document.querySelectorAll(".tm-thumb-scope")) {
    button.addEventListener("click", () => {
      const scope = button.dataset.scope || "";
      const filter = scope || button.dataset.bucket || "";
      if (scope) applyThumbScope(scope, true);
      setThumbFilter(filter);
    });
  }

  // 조회 범위 셀렉터(관리자 모드 전용): '전체'(기본) = 모든 과제(옛 관리자
  // 보기 체크와 동일), 분임원 이름 선택 = 그 사람이 과제주인인 업무 조회.
  // 선택 변경 시: 칸1 라벨('전체 업무'/'ooo 업무')을 갱신하고, 협업 범위로
  // 지정된 상태였다면 칸1 범위로 복귀시킨 뒤, 버킷 필터를 해제하고 재조회합니다
  // (setThumbFilter의 "none"이 툴바 필터 정리 + is-filtered 강조 해제 +
  // loadItems → refreshThumbs가 member 그룹 summary를 다시 받아 개수를 채움).
  if (sdwtMemberSelect) {
    sdwtMemberSelect.addEventListener("change", () => {
      updatePrimaryThumbLabel();
      if (thumbScope !== "mine") applyThumbScope("mine", false);
      setThumbFilter("none");
    });
  }

  // ---------- 초기화 ----------
  function init() {
    buildFormFields();
    renderFieldOptions();
    setMode("view");
    applyDeptEditMode(); // 부서 화면: 초기 상태(보기모드)를 클래스+버튼 문구에 반영(개인 화면 no-op)
    updatePrimaryThumbLabel(); // 관리자 모드: 썸네일 칸1 라벨을 '전체 업무'로(개인 화면 no-op)
    loadItems();
    refreshRequestBanner(); // 개인 화면: 받은 과제 요청 확인 → 배너 표시(부서 화면 no-op)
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
