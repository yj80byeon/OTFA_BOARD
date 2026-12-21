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
  // 개인 화면(task_indi)은 라인/분임조를 툴바 셀렉터로 필터링하므로
  // 검색 컬럼 체크박스에서 제외합니다.
  const SEARCH_FIELDS_ALL = [
    { key: "line", label: "라인" },
    { key: "sdwt", label: "분임조" },
    { key: "subject", label: "과제목제" },
    { key: "owner", label: "제주인" },
    { key: "co-worker", label: "공동작업자" },
    { key: "description", label: "과제설명" },
    { key: "error_define", label: "오류정의" },
    { key: "howto", label: "해결방법" },
  ];
  const SEARCH_FIELDS = TABLE === "task_indi"
    ? SEARCH_FIELDS_ALL.filter((field) => field.key !== "line" && field.key !== "sdwt")
    : SEARCH_FIELDS_ALL;

  // 추가/수정 모달 폼: 입력 필드 정의(값 채우기/수집에 쓰이는 키와 속성)
  // 레이아웃 배치는 buildFormFields()에서 구성합니다.
  // 위젯: select=동기 옵션 채움, radio=세로 라디오 목록,
  //       usetool=옵션 라디오+"기타" 선택 자유 입력창(상시 표시, 평시 disabled),
  //       owner/coworker=이름 표시·id 저장, effbox=효과파악 소분류 체크박스 상자
  // 참고: description 컬럼은 error_define/howto로 대체했고, 해결방법/비고/단위/
  //       효과파악 대·중분류/예상 시작일·종료일/총 진행률은 요청에 따라 모달에서
  //       제외했습니다(기존 저장값은 DB에 보존되고, 모달에 없는 키는 저장 시
  //       본문에 포함되지 않아 덮어써지지 않습니다).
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
    status: { label: "과제상태", widget: "radio", optionsKey: "status", default: "ready" },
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

  const MODE_LABELS = {
    view: "조회 모드",
    delete: "삭제 모드 - 삭제할 행을 체크하고 저장을 누르세요",
  };

  // ---------- DOM 참조 ----------
  const addButton = document.getElementById("tm-add");
  const deleteButton = document.getElementById("tm-delete");
  const saveButton = document.getElementById("tm-save");
  const cancelButton = document.getElementById("tm-cancel");
  const modeLabel = document.getElementById("tm-mode");
  const messageBox = document.getElementById("tm-message");
  const rowCount = document.getElementById("tm-row-count");
  const tableHead = document.getElementById("tm-table-head");
  const tableBody = document.getElementById("tm-table-body");
  const filterInput = document.getElementById("tm-filter-input");
  const filterClear = document.getElementById("tm-filter-clear");
  // 개인 화면 전용 요소(부서 화면에는 없으므로 null): 라인/분임조 필터, 목표년도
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
  let filterLine = ""; // 라인 필터(개인 화면 전용 셀렉터)
  let filterSdwt = ""; // 분임조 필터(선택된 라인의 하위 옵션만)
  let currentPage = 1;
  let pageSize = 20;
  let editingRowId = null; // null=추가, 숫자=수정
  let filterTimer = null;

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
    return isAdmin || String(row.owner || "") === userId;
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

  function showModeError(text) {
    modeLabel.textContent = text;
    modeLabel.classList.add("mode-error");
  }

  // ---------- 모드 ----------
  function setMode(nextMode, message) {
    mode = nextMode;
    addButton.disabled = mode !== "view";
    deleteButton.disabled = mode !== "view";
    saveButton.disabled = mode === "view";
    cancelButton.disabled = mode === "view";
    modeLabel.classList.remove("mode-error");
    modeLabel.textContent = MODE_LABELS[mode];
    setMessage(message || "");
  }

  // ---------- 필터 ----------
  // 쉼표로 구분한 키워드를 배열로 정리합니다.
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
    }
    return false;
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
    if (filterKeywords.length === 0) {
      return list;
    }
    return list.filter((row) => {
      const results = filterKeywords.map((keyword) => keywordMatchesRow(keyword, row));
      if (filterLogic === "and") {
        return results.every(Boolean);
      }
      return results.some(Boolean);
    });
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
  // (개인 화면에만 셀렉터가 있으며, 행 데이터는 각 행의 line/sdwt 필드에서 가져옵니다.)
  const LINE_SDWT_COLUMNS = [
    { key: "line", label: "라인" },
    { key: "sdwt", label: "분임조" },
  ];

  // 라인/분임조 컬럼 표시 여부:
  // - 셀렉터 중 하나라도 "전체"이면 표시 (행마다 소속 라인/분임조를 확인해야 하므로)
  // - 둘 다 특정 값으로 선택하면 미표시 (모든 행이 같은 값이라 볼 필요가 없으므로)
  // - 셀렉터가 없는 화면(부서)은 표시하지 않습니다.
  function showLineSdwtColumns() {
    if (!lineFilterSelect && !sdwtFilterSelect) return false;
    return filterLine === "" || filterSdwt === "";
  }

  function effectiveTableColumns() {
    return showLineSdwtColumns()
      ? [...LINE_SDWT_COLUMNS, ...TABLE_COLUMNS]
      : TABLE_COLUMNS;
  }

  function updateCount() {
    if (rowCount) rowCount.textContent = `${getVisibleItems().length}rows`;
  }

  function render() {
    updateCount();
    clampCurrentPage();
    renderHead();
    renderBody();
    renderPager();
  }

  function renderHead() {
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
      th.textContent = column.label;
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
    for (const column of effectiveTableColumns()) {
      const td = document.createElement("td");
      // 컬럼 정의에 align이 있으면 내용 정렬을 적용(제목행은 가운데 유지)
      if (column.align === "left") td.classList.add("tm-td-left");
      td.textContent = displayCellText(column.key, item[column.key]);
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
    return row;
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
  async function loadItems() {
    try {
      const data = await window.requestJson(`${API_BASE}/list`);
      items = data.items || [];
    } catch (error) {
      items = [];
      setMessage(`과제 목록을 불러오지 못했습니다: ${error.message}`, true);
    }
    render();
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

  // 툴바 라인/분임조 셀렉터(개인 화면 전용): 모달과 같은 옵션 데이터를 사용합니다.
  // 부서 화면에는 이 요소가 없으므로 아무 일도 하지 않습니다.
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
    render(); // 소속 라인/분임조로 필터링된 표를 다시 그립니다.
  }

  // 효과파악 대/중/소분류 계층 옵션: effTree 조합에서 유니크 값을 뽑습니다.
  // 상위 분류가 없으면 하위 분류는 계층상 선택할 수 없으므로 빈 옵션을 반환합니다.
  function effDistinct(level, level1, level2) {
    if (level >= 2 && !level1) return [];
    if (level === 3 && !level2) return [];
    const out = [];
    for (const combo of effTree) {
      const value = combo[`eff_level${level}`];
      if (!value) continue;
      if (level >= 2 && combo.eff_level1 !== level1) continue;
      if (level === 3 && combo.eff_level2 !== level2) continue;
      if (!out.includes(value)) out.push(value);
    }
    return out.map((value) => ({ value, label: value }));
  }

  // 모달에 대/중분류 필드가 없이 소분류만 쓸 경우: 전체 트리에서 유니크 소분류 값을 뽑습니다.
  function effAllLevel3Values() {
    const out = [];
    for (const combo of effTree) {
      const value = combo.eff_level3;
      if (!value || out.some((option) => option.value === value)) continue;
      out.push({ value, label: value });
    }
    return out;
  }

  // 상위 분류가 바뀌면 하위 분류 옵션을 다시 만들고 선택을 해제합니다.
  function rebuildEffOptions(fromLevel) {
    const level1 = document.getElementById("tm-field-eff_level1");
    const level2 = document.getElementById("tm-field-eff_level2");
    const level3 = document.getElementById("tm-field-eff_level3");
    if (!level1 || !level2 || !level3) return;
    if (fromLevel <= 2) {
      fillSelectOptions(level2, effDistinct(2, level1.value), "");
    }
    if (fromLevel <= 3) {
      fillSelectOptions(level3, effDistinct(3, level1.value, level2.value), "");
    }
  }

  // ---------- 라디오/체크박스 위젯 ----------
  // 세로 라디오 목록: 옵션은 applyModalMeta에서 나중 채웁니다.
  function buildRadioGroupField(key, wrapper) {
    wrapper.classList.add("tm-radio-field");
    const group = document.createElement("div");
    group.className = "tm-radio-group";
    group.id = `tm-field-${key}`;
    group.dataset.fieldKey = key;
    wrapper.append(group);
  }

  // 옵션으로 라디오 목록을 다시 만들고 선택값을 체크합니다.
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
    wrapper.classList.add("tm-eff-field");
    const box = document.createElement("div");
    box.className = "tm-eff-box";
    box.id = "tm-field-eff_level3";
    box.dataset.fieldKey = "eff_level3";
    // 단일 선택: 하나를 체크하면 나머지는 체크 해제되고,
    // 체크된 것을 다시 클릭하면 선택이 해제됩니다(빈 선택 허용).
    box.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.matches('input[type="checkbox"]') || !target.checked) return;
      for (const other of box.querySelectorAll('input[type="checkbox"]')) {
        if (other !== target) other.checked = false;
      }
    });
    wrapper.append(box);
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
      input.checked = item.value === String(checkedValue ?? "");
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

  // 공동작업자 복수 선택 패널(동일 분임조 사용자 체크박스)
  // 과제 제목 행과 설명 행 사이에 두는 히든 박스로, buildFormFields에서
  // fieldset에 직접 삽입됩니다. 공동작업자 입력창 클릭 시 열리고 외부 클릭 시 닫힙니다.
  // 닫힘/열림은 .tm-picker-open 클래스로 토글하며 CSS 트랜지션으로 부드럽게 애니메이션됩니다.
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

  // 선택된 공동작업자 id를 이름 목록으로 입력창에 표시합니다.
  // 3명을 초과하면 앞의 3명만 이름으로 보여주고 "외 N명"으로 나머지를 요약합니다.
  // (예: 5명 선택 시 "111, 222, 333 외 2명") 저장값은 전체 id 목록 그대로입니다.
  const COWORKER_DISPLAY_MAX = 3; // 입력창에 나열할 이름 최대 개수
  function syncCoworkerDisplay() {
    const input = document.getElementById("tm-field-co-worker");
    if (!input) return;
    const names = (modalMeta && modalMeta.names) || {};
    const allNames = coworkerIds.map((id) => names[id] || id);
    if (allNames.length > COWORKER_DISPLAY_MAX) {
      input.value =
        allNames.slice(0, COWORKER_DISPLAY_MAX).join(", ") +
        ` 외 ${allNames.length - COWORKER_DISPLAY_MAX}명`;
    } else {
      input.value = allNames.join(", ");
    }
  }

  // 코드 저장 컬럼(우선순위/상태/사용도구 등)은 한글 라벨로 표시합니다.
  function displayCellText(key, value) {
    if (value === null || value === undefined || value === "") return "-";
    const map = labelMaps[key];
    if (map && map[value]) return map[value];
    return String(value);
  }

  // ISO 날짜(yyyy-mm-dd)에 일수를 더한 같은 형식 문자열을 반환합니다.
  // UTC 계산으로 타임존/서머타임 밀림을 방지합니다.
  function addDaysToIsoDate(isoDate, days) {
    const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").trim());
    if (!matched) return "";
    const date = new Date(
      Date.UTC(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3])),
    );
    if (Number.isNaN(date.getTime())) return "";
    date.setUTCDate(date.getUTCDate() + days);
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }

  // 어떤 행의 납기가 바뀌면 그 행 이후 모든 행의 납기를 같은 날짜로 맞춥니다.
  function cascadeStepDueDates(fromRow) {
    const listbox = document.getElementById("tm-step-listbox");
    if (!listbox) return;
    const rows = [...listbox.querySelectorAll(".tm-step-row:not(.tm-step-head)")];
    const index = rows.indexOf(fromRow);
    if (index < 0) return;
    // 행에서 첫 번째 날짜 input이 납기(두 번째가 완료일)입니다.
    const due = fromRow.querySelector("input.tm-step-date");
    if (!due) return;
    for (let i = index + 1; i < rows.length; i += 1) {
      const laterDue = rows[i].querySelector("input.tm-step-date");
      if (laterDue) laterDue.value = due.value;
    }
  }

  // 필드별 부가 이벤트(라인->분임조, 년도->과제번호, 효과파악 연쇄)를 연결합니다.
  function wireFieldEvents(key, input) {
    if (key === "line") {
      input.addEventListener("change", () => fillSdwtOptions(input.value, ""));
    } else if (key === "start_date") {
      // 예산 시작일이 바뀌면:
      //  1) 예상 종료일 = 시작일 + 30일
      //  2) 단계별 계획의 모든 납기 = 시작일
      input.addEventListener("change", () => {
        const start = String(input.value ?? "").trim();
        if (!start) return;
        const endDate = document.getElementById("tm-field-end_date");
        if (endDate) endDate.value = addDaysToIsoDate(start, 30);
        for (const row of document.querySelectorAll(
          "#tm-step-listbox .tm-step-row:not(.tm-step-head)",
        )) {
          const due = row.querySelector("input.tm-step-date"); // 첫 날짜 input = 납기
          if (due) due.value = start;
        }
      });
    } else if (key === "year") {
      input.addEventListener("change", () => {
        if (editingRowId === null) refreshTaskNo();
      });
    } else if (key === "eff_level1") {
      input.addEventListener("change", () => rebuildEffOptions(2));
    } else if (key === "eff_level2") {
      input.addEventListener("change", () => rebuildEffOptions(3));
    } else if (key === "unit") {
      input.addEventListener("change", () => syncStepGoalUnits());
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
    wrapper.className = widthClass ? `tm-form-field ${widthClass}` : "tm-form-field";
    const caption = document.createElement("span");
    caption.textContent = field.label;
    if (field.required) {
      const requiredMark = document.createElement("em");
      requiredMark.className = "tm-required";
      requiredMark.textContent = " *";
      caption.append(requiredMark);
    }
    wrapper.append(caption);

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
    } else if (field.widget === "select" || field.widget === "eff") {
      input = makeEmptySelect();
    } else {
      input = document.createElement("input");
      input.type = field.type || "text";
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      if (field.disabled) input.disabled = true;
      if (field.readonly) input.readOnly = true;
      // 자동 생성되는 과제번호는 길이가 길어 글꼴을 줄여 잘림을 막습니다.
      if (field.readonly) input.classList.add("tm-long-readonly");
    }
    input.id = `tm-field-${key}`;
    input.dataset.fieldKey = key;
    if (field.required) input.required = true;
    wrapper.append(input);
    wireFieldEvents(key, input);
    return wrapper;
  }

  // 저장 기능 없이 레이아웃 자리만 채우는 단축 spacer
  function buildSpacer(direction) {
    const spacer = document.createElement("div");
    spacer.className = direction === "v" ? "tm-spacer-v" : "tm-spacer-h";
    return spacer;
  }

  // ---------- 단계별 계획 리스트박스 ----------
  // No 컬럼은 1,2,3 형식이고, 목표 컬럼 접미사는 선택된 단위를 따릅니다.
  // 추가/삭제 버튼으로 항목을 관리하고, 리스트박스는 크기가 고정되어
  // 행이 많아지면 스크롤됩니다(CSS .tm-step-listbox).
  const STEP_MAX_ROWS = 12; // 단계별 계획 추가 상한
  const STEP_DEFAULT_ROWS = 3; // 저장된 계획이 없을 때 보여주는 빈 행 수
  let stepPlanToken = 0; // 모달을 다시 열면 진행 중인 계획 조회를 무효화하는 토큰

  function stepRows() {
    const listbox = document.getElementById("tm-step-listbox");
    if (!listbox) return [];
    return [...listbox.querySelectorAll(".tm-step-row:not(.tm-step-head)")];
  }

  // 삭제 등으로 행이 바뀌면 No(1,2,3...)를 다시 계산합니다.
  function refreshStepNumbers() {
    stepRows().forEach((row, index) => {
      const no = row.querySelector(".tm-step-no");
      if (no) no.textContent = String(index + 1);
    });
  }

  // 목표 접미사: 선택된 단위의 라벨을 표시(미선택이나 "-"이면 숨김)
  function syncStepGoalUnits() {
    const unitSelect = document.getElementById("tm-field-unit");
    if (!unitSelect) return;
    const value = unitSelect.value;
    let label = "";
    if (value && value !== "0") {
      const options = (modalMeta && modalMeta.options && modalMeta.options.unit) || [];
      const found = options.find((option) => option.value === value);
      label = found ? found.label : value;
    }
    for (const span of document.querySelectorAll(".tm-step-unit-label")) {
      span.textContent = label;
    }
  }

  // data가 있으면 저장된 단계 값을 input에 채웁니다(수정 모드 복원용).
  function createStepRow(index, data) {
    const step = data || {};
    const stepRow = document.createElement("div");
    stepRow.className = "tm-step-row";

    const no = document.createElement("div");
    no.className = "tm-step-no";
    no.textContent = String(index + 1);

    const titleCell = document.createElement("div");
    const titleInput = document.createElement("input");
    titleInput.type = "text";
    // 단계제목 input 전용 스타일 클래스(넓이/패딩은 CSS .tm-step-title에서 조정)
    titleInput.className = "tm-step-title";
    titleInput.setAttribute("aria-label", `${no.textContent} 단계제목`);
    titleInput.value = String(step.title ?? "");
    titleCell.append(titleInput);

    const dueCell = document.createElement("div");
    const dueInput = document.createElement("input");
    dueInput.type = "date";
    // 날짜 선택기 전용 스타일 클래스(넓이/패딩은 CSS .tm-step-date에서 조정)
    dueInput.className = "tm-step-date";
    dueInput.setAttribute("aria-label", `${no.textContent} 납기`);
    dueInput.value = String(step.due ?? "");
    // 이 행의 납기를 바꾸면 이후 행들의 납기가 모두 같은 날짜로 따라옵니다.
    dueInput.addEventListener("change", () => cascadeStepDueDates(stepRow));
    dueCell.append(dueInput);

    const goalCell = document.createElement("div");
    goalCell.className = "tm-step-goal";
    const goalInput = document.createElement("input");
    goalInput.type = "text";
    // 목표 input 전용 스타일 클래스(넓이는 CSS .tm-step-goal-input에서 조정)
    goalInput.className = "tm-step-goal-input";
    goalInput.setAttribute("aria-label", `${no.textContent} 목표`);
    goalInput.value = String(step.goal ?? "");
    goalCell.append(goalInput);

    const actualCell = document.createElement("div");
    const actualInput = document.createElement("input");
    actualInput.type = "text";
    // 실적 input 전용 스타일 클래스(넓이는 CSS .tm-step-actual에서 조정)
    actualInput.className = "tm-step-actual";
    actualInput.setAttribute("aria-label", `${no.textContent} 실적`);
    actualInput.value = String(step.actual ?? "");
    actualCell.append(actualInput);

    // 단위 컬럼: 선택된 단위의 라벨을 표시
    const unitCell = document.createElement("div");
    unitCell.className = "tm-step-unit-cell";
    const unitLabel = document.createElement("span");
    unitLabel.className = "tm-step-unit-label";
    unitCell.append(unitLabel);

    // 완료일 컬럼: 납기와 동일한 날짜 입력기(같은 클래스/컬럼 폭 사용)
    const completeCell = document.createElement("div");
    const completeInput = document.createElement("input");
    completeInput.type = "date";
    completeInput.className = "tm-step-date";
    completeInput.setAttribute("aria-label", `${no.textContent} 완료일`);
    completeInput.value = String(step.complete ?? "");
    completeCell.append(completeInput);

    stepRow.append(no, titleCell, dueCell, completeCell, goalCell, actualCell, unitCell);
    // 행을 클릭하면 선택됩니다(삭제 버튼의 대상 항목).
    stepRow.addEventListener("click", () => {
      for (const row of stepRows()) row.classList.remove("tm-step-selected");
      stepRow.classList.add("tm-step-selected");
    });
    return stepRow;
  }

  // 단계별 계획 행을 다시 만듭니다.
  //  - steps 배열이 있으면 그 목록대로(수정 모드 복원), 없으면 기본 빈 행들.
  function rebuildStepRows(steps) {
    const listbox = document.getElementById("tm-step-listbox");
    if (!listbox) return;
    for (const row of [...listbox.querySelectorAll(".tm-step-row:not(.tm-step-head)")]) {
      row.remove();
    }
    const list = Array.isArray(steps)
      ? steps.filter((step) => step && typeof step === "object")
      : [];
    if (list.length) {
      list.forEach((step, index) => listbox.append(createStepRow(index, step)));
    } else {
      for (let index = 0; index < STEP_DEFAULT_ROWS; index += 1) {
        listbox.append(createStepRow(index));
      }
    }
    syncStepGoalUnits(); // 행마다 현재 선택된 단위 라벨을 반영합니다.
  }

  // 저장된 단계별 계획(sub_task)을 가져와 리스트에 복원합니다.
  async function loadStepPlan(taskNo) {
    const token = ++stepPlanToken;
    let steps = null;
    try {
      const data = await window.requestJson(
        `${API_BASE}/steps?task_no=${encodeURIComponent(taskNo)}`,
      );
      steps = data.steps || [];
    } catch (error) {
      steps = null; // 실패하면 기본 빈 행으로 둡니다.
    }
    if (token !== stepPlanToken) return; // 그 사이 모달을 다시 열면 무시합니다.
    rebuildStepRows(steps);
  }

  function addStepRow() {
    const listbox = document.getElementById("tm-step-listbox");
    if (!listbox) return;
    // 최대 12개까지 추가할 수 있습니다.
    if (stepRows().length >= STEP_MAX_ROWS) {
      window.showToast("단계별 계획은 최대 12개까지 추가할 수 있습니다.", true);
      return;
    }
    listbox.append(createStepRow(stepRows().length));
    syncStepGoalUnits(); // 새 행에도 현재 선택된 단위를 반영합니다.
    listbox.scrollTop = listbox.scrollHeight; // 추가 후 최신 행이 보이도록 스크롤
  }

  function deleteStepRow() {
    const selected = document.querySelector(".tm-step-row.tm-step-selected");
    if (!selected) {
      window.showToast("삭제할 항목을 선택하세요.", true);
      return;
    }
    selected.remove();
    refreshStepNumbers();
  }

  function buildStepPlan() {
    const wrap = document.createElement("div");
    wrap.className = "tm-form-field";
    const caption = document.createElement("span");
    caption.textContent = "단계별 계획 추가";
    wrap.append(caption);

    // 리스트박스(좌) + 오른쪽 세로배치 추가/삭제 버튼
    const row = document.createElement("div");
    row.className = "tm-row tm-row-start";

    const listbox = document.createElement("div");
    listbox.id = "tm-step-listbox";
    listbox.className = "tm-step-listbox";

    const head = document.createElement("div");
    head.className = "tm-step-row tm-step-head";
    for (const text of ["No", "단계제목", "납기", "완료일", "목표", "실적", "단위"]) {
      const cell = document.createElement("div");
      cell.textContent = text;
      head.append(cell);
    }
    listbox.append(head);
    for (let index = 0; index < STEP_DEFAULT_ROWS; index += 1) {
      listbox.append(createStepRow(index));
    }

    const side = document.createElement("div");
    side.className = "tm-step-side";
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "button button-quiet button-small";
    addButton.textContent = "추가";
    addButton.addEventListener("click", addStepRow);
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "button button-quiet button-small";
    deleteButton.textContent = "삭제";
    deleteButton.addEventListener("click", deleteStepRow);
    side.append(addButton, deleteButton);

    row.append(listbox, side);
    wrap.append(row);
    syncStepGoalUnits();
    return wrap;
  }

  // myTemp.html 목업 레이아웃:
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
      ["line", "tm-w60"],
      ["sdwt", "tm-w110"],
      ["year", "tm-w110"],
      ["cre_date", "tm-w110"],
    ]) {
      row1Left.append(buildField(key, width));
    }
    const row1Right = document.createElement("div");
    row1Right.className = "tm-inline-group";
    // 자동 생성 과제번호(년+월일+id+일련 3자리)가 잘리지 않도록 넉넉한 폭
    row1Right.append(buildField("task_no", "tm-w200"));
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
    row2Right.append(buildField("owner", "tm-w110"), buildField("co-worker", "tm-w160"));
    row2.append(subjectWrap, buildSpacer("h"), row2Right);
    fieldset.append(row2);

    // 공동작업자 선택 히든 박스: 제목 행과 설명 행 사이에 배치
    fieldset.append(buildCoworkerPanel());

    fieldset.append(buildSpacer("v"));

    // ---- 3행 ----
    // 상단: 과제설명/문제점확인, 해결방법(아이디어) 텍스트영역을 가로로 배치
    // 하단: 우선순위/과제상태/사용도구 라디오 + 효과파악 선택 상자를 가로로 배치
    // 두 행은 그룹 간 간격을 행별로 따로 조정할 수 있게 스타일을 분기합니다.
    const taRow = document.createElement("div");
    taRow.className = "tm-row tm-row-start tm-mb tm-ta-row";
    for (const key of ["error_define", "howto"]) {
      taRow.append(buildField(key, "tm-grow", "tm-ta-sm"));
    }

    const codeRow = document.createElement("div");
    codeRow.className = "tm-row tm-row-start tm-code-row";
    for (const key of ["priority", "status", "use_tool"]) {
      codeRow.append(buildField(key, "tm-w110"));
    }
    // 사용도구와 효과파악 선택 사이: 간격 조절용 spacer div
    // (.tm-code-spacer 클래스의 폭을 별도로 조정하며, 행 gap에 더해집니다)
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

    // 효과파악 선택: 전체 트리의 유니크 소분류로 체크박스를 만들고 저장값을 체크합니다.
    fillEffBox(row ? String(row.eff_level3 ?? "") : "");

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

    // 단계별 계획 목표 접미사를 채워진 단위 값에 맞춥니다.
    syncStepGoalUnits();
  }

  function collectFormValues() {
    const values = {};
    for (const key of Object.keys(FORM_FIELDS)) {
      // 과제주인/공동작업자는 id로, 사용도구는 라디오/텍스트 모드에 따라,
      // 우선순위/과제상태는 체크된 라디오 값으로 모읍니다.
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
        const value3 = checked ? String(checked.value) : "";
        values[key] = value3;
        // 저장 시 선택된 소분류에 해당하는 대/중분류도 함께 조회해 저장합니다.
        // 소분류 선택이 없으면 세 항목 모두 빈 값으로 저장됩니다.
        const combo = value3
          ? effTree.find((item) => String(item.eff_level3 ?? "") === value3)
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

  // 단계별 계획 리스트를 컬럼 순서대로 수집합니다.
  // 모든 칸이 빈 행은 건너뛰고, 남은 행은 컬럼별 문자열 리스트로 저장됩니다.
  function collectStepValues() {
    const listbox = document.getElementById("tm-step-listbox");
    if (!listbox) return [];
    const steps = [];
    for (const row of listbox.querySelectorAll(".tm-step-row:not(.tm-step-head)")) {
      const dates = row.querySelectorAll("input.tm-step-date");
      const step = {
        title: (row.querySelector("input.tm-step-title")?.value ?? "").trim(),
        due: (dates[0]?.value ?? "").trim(), // 납기
        complete: (dates[1]?.value ?? "").trim(), // 완료일
        goal: (row.querySelector("input.tm-step-goal-input")?.value ?? "").trim(),
        actual: (row.querySelector("input.tm-step-actual")?.value ?? "").trim(),
      };
      if (Object.values(step).some((value) => value !== "")) steps.push(step);
    }
    return steps;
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
    // 우선순위/과제상태: 세로 라디오 목록을 채웁니다.
    // 사용도구: 라디오(기타 포함)를 채우고 입력창 활성 상태를 맞춥니다.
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
    render(); // 코드 컬럼을 한글 라벨로 다시 그립니다.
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
      // 단계별 계획: 입력된 행이 있으면 sub_task에 과제번호 단위로 저장합니다.
      const steps = collectStepValues();
      if (steps.length) {
        await window.requestJson(`${API_BASE}/save_steps`, {
          method: "POST",
          body: JSON.stringify({
            task_no: values.task_no,
            unit: values.unit || "",
            steps,
          }),
        });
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
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      goalYearSaveButton.disabled = false;
    }
  }

  // ---------- 이벤트 등록 ----------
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

  pageSizeSelect.addEventListener("change", () => {
    pageSize = Number(pageSizeSelect.value) || 20;
    currentPage = 1;
    render();
  });

  pageFirstButton.addEventListener("click", () => goToPage(1));
  pagePrevButton.addEventListener("click", () => goToPage(currentPage - 1));
  pageNextButton.addEventListener("click", () => goToPage(currentPage + 1));
  pageLastButton.addEventListener("click", () => goToPage(getTotalPages()));

  // ---------- 초기화 ----------
  function init() {
    buildFormFields();
    renderFieldOptions();
    setMode("view");
    loadItems();
    loadTargetYear(); // 저장된 목표년도를 입력창에 채웁니다(개인 화면).
    // 표의 코드 컬럼을 한글 라벨로 그리기 위해 옵션을 미리 받아 둡니다.
    ensureModalData()
      .then(() => {
        applyModalMeta();
        fillToolbarOrgOptions(); // 툴바 라인/분임조 셀렉터 옵션 채움(개인 화면)
        applyToolbarOrgDefaults(); // 접속자 소속 라인/분임조를 필터 기본값으로(첫 1회)
      })
      .catch(() => {
        // 실패하면 모달을 열 때 다시 시도합니다.
      });
  }

  init();
})();
