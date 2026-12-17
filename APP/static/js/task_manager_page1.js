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

  // 표에 보여줄 컬럼(가독성을 위한 핵심 컬럼만 표시, 전체 편집은 모달에서)
  const TABLE_COLUMNS = [
    { key: "task_no", label: "과제번호" },
    { key: "line", label: "라인" },
    { key: "sdwt", label: "분임조" },
    { key: "year", label: "연도" },
    { key: "owner", label: "제주인" },
    { key: "co-worker", label: "공동작업자" },
    { key: "subject", label: "과제목제" },
    { key: "priority", label: "우선순위" },
    { key: "status", label: "상태" },
    { key: "process", label: "진행률" },
    { key: "start_date", label: "시작일" },
    { key: "end_date", label: "종료일" },
  ];

  // 필터 검색 대상 컬럼(8개)
  const SEARCH_FIELDS = [
    { key: "line", label: "라인" },
    { key: "sdwt", label: "분임조" },
    { key: "subject", label: "과제목제" },
    { key: "owner", label: "제주인" },
    { key: "co-worker", label: "공동작업자" },
    { key: "description", label: "과제설명" },
    { key: "error_define", label: "오류정의" },
    { key: "howto", label: "해결방법" },
  ];

  // 추가/수정 모달 폼: 사용자 입력 가능 컬럼을 그룹으로 묶음
  const FORM_GROUPS = [
    {
      title: "기본 정보",
      fields: [
        { key: "task_no", label: "과제 번호", required: true },
        { key: "line", label: "라인" },
        { key: "sdwt", label: "분임조" },
        { key: "year", label: "계획연도", placeholder: "2026" },
        { key: "cre_date", label: "생성일자", type: "date" },
        { key: "owner", label: "과제주인" },
        { key: "co-worker", label: "공동작업자" },
        { key: "subject", label: "과제목제" },
      ],
    },
    {
      title: "오류 및 해결",
      fields: [
        { key: "description", label: "과제 설명", type: "textarea" },
        { key: "error_define", label: "오류 정의", type: "textarea" },
        { key: "howto", label: "오류 해결 방법", type: "textarea" },
      ],
    },
    {
      title: "효과악 및 분류",
      fields: [
        { key: "eff_level1", label: "효과악 대분류", datalist: "tm-eff1" },
        { key: "eff_level2", label: "효과악 중분류", datalist: "tm-eff2" },
        { key: "eff_level3", label: "효과악 소분류", datalist: "tm-eff3" },
        { key: "priority", label: "우선순위", type: "select", options: ["상", "중", "하"] },
        { key: "status", label: "상태", type: "select", options: ["시작전", "진행중", "완료", "보류", "취소"] },
        { key: "use_tool", label: "사용 도구" },
      ],
    },
    {
      title: "진행 관리",
      fields: [
        { key: "step_subject", label: "단계별 제목" },
        { key: "step_progress", label: "단계별 진행(%)", type: "number", min: 0, max: 100 },
        { key: "process", label: "총 진행률(%)", type: "number", min: 0, max: 100 },
        { key: "start_date", label: "시작일", type: "date" },
        { key: "end_date", label: "종료일", type: "date" },
        { key: "remarks", label: "비고", type: "textarea" },
      ],
    },
  ];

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
  let currentPage = 1;
  let pageSize = 20;
  let editingRowId = null; // null=추가, 숫자=수정
  let filterTimer = null;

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
  function keywordMatchesRow(keyword, row) {
    const lower = keyword.toLowerCase();
    for (const field of filterFields) {
      if (String(row[field] ?? "").toLowerCase().includes(lower)) {
        return true;
      }
    }
    return false;
  }

  // 필터가 적용된 전체 목록(OR: 하나 이상 일치, AND: 모두 일치)
  function getVisibleItems() {
    if (filterKeywords.length === 0) {
      return items;
    }
    return items.filter((row) => {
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
    for (const column of TABLE_COLUMNS) {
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
      span.textContent = filterKeywords.length > 0
        ? "검색 조건에 맞는 과제가 없습니다."
        : "등록된 과제가 없습니다. 과제추가를 눌러 새 과제를 등록하세요.";
      cell.append(span);
      // 두 모드 모두 열 수가 13(컬럼 12 + 체크박스 또는 관리)로 동일하다.
      cell.colSpan = TABLE_COLUMNS.length + 1;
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
    for (const column of TABLE_COLUMNS) {
      const td = document.createElement("td");
      const value = item[column.key];
      td.textContent = value === null || value === undefined || value === "" ? "-" : String(value);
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
  function buildFormFields() {
    formFields.replaceChildren();
    for (const group of FORM_GROUPS) {
      const section = document.createElement("fieldset");
      section.className = "tm-form-group";
      const legend = document.createElement("legend");
      legend.textContent = group.title;
      section.append(legend);

      const grid = document.createElement("div");
      grid.className = "tm-form-grid";
      for (const field of group.fields) {
        const wrapper = document.createElement("label");
        wrapper.className = "tm-form-field";
        if (field.type === "textarea") {
          wrapper.classList.add("tm-form-field-wide");
        }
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
          input.rows = 3;
        } else if (field.type === "select") {
          input = document.createElement("select");
          const empty = document.createElement("option");
          empty.value = "";
          empty.textContent = "- 선택 -";
          input.append(empty);
          for (const option of field.options || []) {
            const optionEl = document.createElement("option");
            optionEl.value = option;
            optionEl.textContent = option;
            input.append(optionEl);
          }
        } else {
          input = document.createElement("input");
          input.type = field.type || "text";
          if (field.placeholder) input.placeholder = field.placeholder;
          if (field.min !== undefined) input.min = String(field.min);
          if (field.max !== undefined) input.max = String(field.max);
          if (field.datalist) input.setAttribute("list", field.datalist);
        }
        input.id = `tm-field-${field.key}`;
        input.dataset.fieldKey = field.key;
        if (field.required) input.required = true;
        wrapper.append(input);
        grid.append(wrapper);
      }
      section.append(grid);
      formFields.append(section);
    }
  }

  function fillForm(row) {
    for (const group of FORM_GROUPS) {
      for (const field of group.fields) {
        const input = document.getElementById(`tm-field-${field.key}`);
        if (!input) continue;
        if (row) {
          input.value = row[field.key] ?? "";
        } else {
          input.value = "";
        }
      }
    }
    if (!row) {
      // 추가 모드 기본값: 작성일을 오늘로, 과제주인을 로그인 사용자로
      const today = new Date();
      const iso = today.toISOString().slice(0, 10);
      const creDate = document.getElementById("tm-field-cre_date");
      const year = document.getElementById("tm-field-year");
      const owner = document.getElementById("tm-field-owner");
      if (creDate && !creDate.value) creDate.value = iso;
      if (year && !year.value) year.value = String(today.getFullYear());
      if (owner && !owner.value && userId) owner.value = userId;
    }
  }

  function collectFormValues() {
    const values = {};
    for (const group of FORM_GROUPS) {
      for (const field of group.fields) {
        const input = document.getElementById(`tm-field-${field.key}`);
        if (!input) continue;
        values[field.key] = String(input.value ?? "").trim();
      }
    }
    return values;
  }

  function openFormModal(row) {
    editingRowId = row ? row.row_id : null;
    formTitle.textContent = row ? "과제 수정" : "과제 추가";
    fillForm(row || null);
    clearMessage();
    formModal.showModal();
    const firstInput = formFields.querySelector("input, select, textarea");
    if (firstInput) firstInput.focus();
  }

  function closeFormModal() {
    formModal.close();
    editingRowId = null;
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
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

  // 효과파악 대/중/소분류 자동완성 후보를 서버에서 불러옵니다.
  async function loadEffLevelOptions() {
    try {
      const data = await window.requestJson("/task_manager/api/eff_levels");
      const options = data.options || [];
      const buckets = { "tm-eff1": new Set(), "tm-eff2": new Set(), "tm-eff3": new Set() };
      for (const option of options) {
        if (option.eff_level1) buckets["tm-eff1"].add(option.eff_level1);
        if (option.eff_level2) buckets["tm-eff2"].add(option.eff_level2);
        if (option.eff_level3) buckets["tm-eff3"].add(option.eff_level3);
      }
      for (const [id, values] of Object.entries(buckets)) {
        let list = document.getElementById(id);
        if (!list) {
          list = document.createElement("datalist");
          list.id = id;
          document.body.append(list);
        }
        list.replaceChildren();
        for (const value of values) {
          const optionEl = document.createElement("option");
          optionEl.value = value;
          list.append(optionEl);
        }
      }
    } catch (error) {
      // 자동완성 실패는 화면 동작에 영향을 주지 않습니다.
    }
  }

  // ---------- 초기화 ----------
  function init() {
    buildFormFields();
    renderFieldOptions();
    setMode("view");
    loadEffLevelOptions();
    loadItems();
  }

  init();
})();
