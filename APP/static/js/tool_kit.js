// 기준정보 관리 화면: dept_list / eff_level 두 카드의
// 조회·삭제, 컬럼 헤더 정렬, 부서/라인/분임조(종속) 필터를 처리합니다.
// 행 추가는 표 맨 위의 인라인 임시 행, 행 편집은 해당 행의 셀을 입력 컨트롤로
// 바꾸는 인라인 방식으로 처리하며 모달을 사용하지 않습니다.
(() => {
  // 카드별로 표시할 컬럼을 정의합니다.
  // 입력 필드는 컬럼과 같은 순서/같은 이름을 씁니다.
  // selectColumns에 들어 있는 컬럼만 Select로 그리고, 나머지는 INPUT입니다.
  const TABLE_DEFS = {
    dept: {
      name: "부서/라인/분임조",
      api: "/tool_kit/api/dept_list",
      columns: ["dept", "line", "sdwt"],
      selectColumns: [],
    },
    eff: {
      name: "효과파악 분류",
      api: "/tool_kit/api/eff_level",
      columns: ["line", "sdwt", "eff_level1", "eff_level2", "eff_level3"],
      selectColumns: ["line", "sdwt"],
    },
  };

  // 컬럼 이름 -> 화면에 표시할 한글 라벨입니다.
  const LABELS = {
    dept: "부서",
    line: "라인",
    sdwt: "분임조",
    eff_level1: "대분류",
    eff_level2: "중분류",
    eff_level3: "소분류",
  };

  const deptFilter = document.querySelector("#tk-filter-dept");
  const lineFilter = document.querySelector("#tk-filter-line");
  const sdwtFilter = document.querySelector("#tk-filter-sdwt");

  // 임시 행을 구분하는 번호입니다.
  let draftIdCounter = 0;

  // 부서/라인/분임조 필터의 현재 선택(빈 문자열 = 전체/라벨 상태)입니다.
  const filterState = { dept: "", line: "", sdwt: "" };

  // 부서/라인/분임조 종속 관계의 원천이 되는 dept_list 행들입니다.
  let deptRows = [];

  // 카드별 상태입니다.
  // { tableKey, def, card, rows(저장된 데이터), drafts(임시 행), edit(편집 중인 행),
  //   sortKey, sortDir, saving }
  // sortKey가 빈 문자열이면 서버가 정렬해 준 기본 순서를 씁니다.
  const cardStates = {};

  function getCardState(tableKey) {
    if (!cardStates[tableKey]) {
      cardStates[tableKey] = {
        tableKey,
        def: TABLE_DEFS[tableKey],
        card: document.querySelector(`.tk-card[data-table="${tableKey}"]`),
        rows: [],
        drafts: [],
        edit: null,
        sortKey: "",
        sortDir: 1,
        saving: false,
      };
    }
    return cardStates[tableKey];
  }

  function compareText(a, b) {
    return String(a ?? "").localeCompare(String(b ?? ""), "ko");
  }

  // ---------- 부서/라인/분임조 필터 ----------

  function uniqueValues(rows, key) {
    const values = [];
    for (const row of rows) {
      const value = row[key];
      if (value && !values.includes(value)) {
        values.push(value);
      }
    }
    values.sort(compareText);
    return values;
  }

  function fillSelect(select, values, selected, allLabel) {
    select.textContent = "";
    const allOption = document.createElement("option");
    allOption.value = "";
    allOption.textContent = allLabel;
    select.appendChild(allOption);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    // 이전에 선택했던 값이 새 옵션에 없으면 라벨(전체) 상태로 되돌립니다.
    select.value = values.includes(selected) ? selected : "";
    // 라벨 상태(값 "")이면 is-empty 클래스를 켜서 옅은 색으로 표시합니다.
    select.classList.toggle("is-empty", !select.value);
    return select.value;
  }

  // dept_list 행을 기준으로 셀렉터 옵션을 다시 만듭니다.
  // 라인 옵션은 선택된 부서에 속한 라인만, 분임조 옵션은 선택된 부서+라인에 속한 것만 보여줍니다.
  function rebuildFilterOptions() {
    fillSelect(deptFilter, uniqueValues(deptRows, "dept"), filterState.dept, "부서");
    const lineRows = filterState.dept
      ? deptRows.filter((row) => row.dept === filterState.dept)
      : deptRows;
    fillSelect(lineFilter, uniqueValues(lineRows, "line"), filterState.line, "라인");
    const sdwtRows = filterState.line
      ? lineRows.filter((row) => row.line === filterState.line)
      : lineRows;
    fillSelect(sdwtFilter, uniqueValues(sdwtRows, "sdwt"), filterState.sdwt, "분임조");
    // fillSelect가 선택을 되돌렸을 수 있으므로 상태를 맞춥니다.
    filterState.dept = deptFilter.value;
    filterState.line = lineFilter.value;
    filterState.sdwt = sdwtFilter.value;
  }

  // 행이 필터 선택과 맞으면 true입니다.
  // eff 카드에는 부서 컬럼이 없기 때문에: 라인을 선택하면 라인으로 직접 걸르고,
  // 부서만 선택하면 그 부서에 속한 라인들로 좁혀서 걸릅니다.
  function rowMatchesFilter(tableKey, row) {
    if (tableKey === "dept") {
      if (filterState.dept && row.dept !== filterState.dept) {
        return false;
      }
      if (filterState.line && row.line !== filterState.line) {
        return false;
      }
      if (filterState.sdwt && row.sdwt !== filterState.sdwt) {
        return false;
      }
      return true;
    }
    if (filterState.line) {
      if (row.line !== filterState.line) {
        return false;
      }
    } else if (filterState.dept) {
      const lines = uniqueValues(
        deptRows.filter((item) => item.dept === filterState.dept),
        "line"
      );
      if (!lines.includes(row.line)) {
        return false;
      }
    }
    if (filterState.sdwt && row.sdwt !== filterState.sdwt) {
      return false;
    }
    return true;
  }

  // 부서를 바꾸면 종속된 라인/분임조 선택은 무의미해지므로 라벨(전체) 상태로 되돌립니다.
  deptFilter.addEventListener("change", () => {
    filterState.dept = deptFilter.value;
    filterState.line = "";
    filterState.sdwt = "";
    rebuildFilterOptions();
    renderAll();
  });

  // 라인을 바꾸면 종속된 분임조 선택을 라벨(전체) 상태로 되돌립니다.
  lineFilter.addEventListener("change", () => {
    filterState.line = lineFilter.value;
    filterState.sdwt = "";
    rebuildFilterOptions();
    renderAll();
  });

  sdwtFilter.addEventListener("change", () => {
    filterState.sdwt = sdwtFilter.value;
    renderAll();
  });

  // ---------- 인라인 입력 행 (임시 행 / 편집 행) ----------

  // 모든 컬럼에 값(앞뒤 공백 제거 후)이 채워졌는지 확인합니다.
  function hasAllValues(def, values) {
    return def.columns.every((key) => String(values[key] ?? "").trim() !== "");
  }

  // "행 추가"를 누르면 표 맨 위에 임시 행 하나를 추가하고 첫 입력 칸에 포커스를 줍니다.
  function addDraft(state) {
    const values = {};
    for (const key of state.def.columns) {
      values[key] = "";
    }
    state.drafts.unshift({
      id: ++draftIdCounter,
      values,
      sdwtSelect: null,
    });
    renderCard(state);
    const firstControl = state.card.querySelector(
      ".tk-draft-row .tk-row-control"
    );
    if (firstControl) {
      firstControl.focus();
    }
  }

  // 효과파악 분류 카드의 라인/분임조 Select 후보:
  // dept_list(종속 관계의 원천)와 기존 eff_level 행에 있는 값을 함께 모읍니다.
  function effLineOptions() {
    const values = new Set();
    for (const row of deptRows) {
      if (row.line) {
        values.add(row.line);
      }
    }
    const effState = cardStates.eff;
    if (effState) {
      for (const row of effState.rows) {
        if (row.line) {
          values.add(row.line);
        }
      }
    }
    return [...values].sort(compareText);
  }

  function effSdwtOptions(line) {
    const values = new Set();
    const matches = (row) => !line || row.line === line;
    for (const row of deptRows) {
      if (row.sdwt && matches(row)) {
        values.add(row.sdwt);
      }
    }
    const effState = cardStates.eff;
    if (effState) {
      for (const row of effState.rows) {
        if (row.sdwt && matches(row)) {
          values.add(row.sdwt);
        }
      }
    }
    return [...values].sort(compareText);
  }

  // 입력 행 안의 Select 옵션을 채웁니다. 실제로 선택된 값을 돌려줍니다.
  function fillRowSelect(select, values, selected, allLabel) {
    select.textContent = "";
    const allOption = document.createElement("option");
    allOption.value = "";
    allOption.textContent = allLabel;
    select.appendChild(allOption);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = values.includes(selected) ? selected : "";
    return select.value;
  }

  // 한 행의 셀들을 INPUT/Select 컨트롤로 만듭니다. (임시 행과 편집 행이 함께 사용)
  // values: 입력 값이 저장될 객체, holder: sdwtSelect 속성을 가진 객체(분임조 종속에 사용)
  function buildCellControls(state, values, tr, holder) {
    const def = state.def;
    for (const key of def.columns) {
      const td = document.createElement("td");
      let control;
      if (def.selectColumns.includes(key)) {
        control = document.createElement("select");
        control.dataset.field = key;
        if (key === "line") {
          values.line = fillRowSelect(control, effLineOptions(), values.line, "라인");
        } else if (key === "sdwt") {
          values.sdwt = fillRowSelect(
            control,
            effSdwtOptions(values.line),
            values.sdwt,
            "분임조"
          );
          holder.sdwtSelect = control;
        }
        control.addEventListener("change", () => {
          values[key] = control.value;
          // 라인을 바꾸면 그 라인에 속한 분임조만 남도록 분임조 Select를 다시 채웁니다.
          if (key === "line" && holder.sdwtSelect) {
            values.sdwt = fillRowSelect(
              holder.sdwtSelect,
              effSdwtOptions(control.value),
              values.sdwt,
              "분임조"
            );
          }
        });
      } else {
        control = document.createElement("input");
        control.type = "text";
        control.maxLength = 100;
        control.dataset.field = key;
        control.value = String(values[key] ?? "");
      }
      control.className = "tk-row-control";
      control.addEventListener("input", () => {
        values[key] = control.value;
      });
      td.appendChild(control);
      tr.appendChild(td);
    }
  }

  // 관리 칸에 저장/취소 버튼을 만듭니다. (임시 행과 편집 행이 함께 사용)
  function buildRowActions(saveHandler, cancelHandler) {
    const actionTd = document.createElement("td");
    actionTd.className = "tk-actions-cell";
    const actions = document.createElement("div");
    actions.className = "tk-actions";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.className = "button button-primary button-small";
    saveButton.textContent = "저장";
    saveButton.addEventListener("click", saveHandler);

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "button button-quiet button-small";
    cancelButton.textContent = "취소";
    cancelButton.addEventListener("click", cancelHandler);

    actions.append(saveButton, cancelButton);
    actionTd.appendChild(actions);
    return actionTd;
  }

  // 임시 행: 셀마다 INPUT/Select(100% 폭) + 관리 칸에 저장/취소 버튼
  function buildDraftRow(state, draft) {
    const tr = document.createElement("tr");
    tr.className = "tk-draft-row";
    buildCellControls(state, draft.values, tr, draft);
    tr.appendChild(
      buildRowActions(
        () => saveDrafts(state),
        () => {
          // 이 임시 행을 목록에서 제거하고 표를 다시 그립니다. (저장하지 않고 폐기)
          state.drafts = state.drafts.filter((item) => item !== draft);
          renderCard(state);
        }
      )
    );
    return tr;
  }

  // 편집 중인 행: 해당 행의 셀을 INPUT/Select로 바꾸고 관리 칸에 저장/취소 버튼을 놓습니다.
  function buildEditRow(state, row) {
    const tr = document.createElement("tr");
    tr.className = "tk-edit-row";
    buildCellControls(state, state.edit.values, tr, state.edit);
    tr.appendChild(
      buildRowActions(
        () => saveEdit(state),
        () => {
          // 저장하지 않고 편집을 종료시키고 원래 표시 형태로 되돌립니다.
          state.edit = null;
          renderCard(state);
        }
      )
    );
    return tr;
  }

  // 임시 행 저장: 임시 행 전체를 검증해 정보가 완전히 찬 행만 저장합니다.
  // (앞뒤 공백은 저장 전에 제거하고, 부실한 행은 건너뜁니다.)
  async function saveDrafts(state) {
    if (state.saving || !state.drafts.length) {
      return;
    }
    state.saving = true;

    const completeDrafts = state.drafts.filter((draft) =>
      hasAllValues(state.def, draft.values)
    );
    const skipped = state.drafts.length - completeDrafts.length;
    let saved = 0;
    const failedMessages = [];
    const savedDrafts = new Set();

    for (const draft of completeDrafts) {
      const payload = {};
      for (const key of state.def.columns) {
        payload[key] = String(draft.values[key] ?? "").trim();
      }
      try {
        await window.requestJson(state.def.api, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        saved += 1;
        savedDrafts.add(draft);
      } catch (error) {
        failedMessages.push(error.message);
      }
    }

    // 저장에 성공한 임시 행만 제거합니다. 부실하거나 저장에 실패한 행은 남깁니다.
    state.drafts = state.drafts.filter((draft) => !savedDrafts.has(draft));
    state.saving = false;
    renderCard(state);

    let message = `${saved}개 저장, ${skipped}개는 정보 부실로 저장하지 않음`;
    if (failedMessages.length) {
      message += `, ${failedMessages.length}개 저장 실패(${failedMessages[0]})`;
    }
    window.showToast(message, failedMessages.length > 0);

    if (saved > 0) {
      await loadTable(state);
    }
  }

  // 편집 행 저장: 정보가 완전히 찼는지 검증하고 앞뒤 공백을 제거해 편집(PUT)합니다.
  async function saveEdit(state) {
    const edit = state.edit;
    if (!edit || state.saving) {
      return;
    }
    const payload = {};
    const missing = [];
    for (const key of state.def.columns) {
      payload[key] = String(edit.values[key] ?? "").trim();
      if (!payload[key]) {
        missing.push(LABELS[key] || key);
      }
    }
    if (missing.length) {
      window.showToast(`${missing.join(", ")} 이(가) 비어 있습니다. 입력해 주세요.`, true);
      return;
    }
    state.saving = true;
    try {
      await window.requestJson(`${state.def.api}/${edit.rowId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      window.showToast(`${state.def.name} 행을 편집했습니다.`);
      state.edit = null;
      state.saving = false;
      await loadTable(state);
    } catch (error) {
      // 저장 실패(예: 분임조 중복) 시에는 편집 상태를 유지해 값을 지우지 않습니다.
      state.saving = false;
      window.showToast(error.message, true);
    }
  }

  // "편집"을 누른 행: 해당 행의 값을 INPUT/Select에 넣고 편집을 시작합니다.
  // 다른 행을 편집 중이었다면 그 행의 저장되지 않은 변경은 사라집니다.
  function openEdit(state, row) {
    const values = {};
    for (const key of state.def.columns) {
      values[key] = String(row[key] ?? "");
    }
    state.edit = { rowId: row.row_id, values, sdwtSelect: null };
    renderCard(state);
    const firstControl = state.card.querySelector(
      ".tk-edit-row .tk-row-control"
    );
    if (firstControl) {
      firstControl.focus();
    }
  }

  // ---------- 표 그리기 ----------

  function appendMessageRow(tbody, def, message) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.className = "empty-state";
    td.colSpan = def.columns.length + 1;
    td.textContent = message;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function appendDataRow(tbody, row, state) {
    const def = state.def;
    const tr = document.createElement("tr");
    for (const key of def.columns) {
      const td = document.createElement("td");
      td.textContent = row[key] || "";
      tr.appendChild(td);
    }

    // 편집/삭제 버튼 칸
    const actionTd = document.createElement("td");
    actionTd.className = "tk-actions-cell";
    const actions = document.createElement("div");
    actions.className = "tk-actions";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "button button-quiet button-small";
    editButton.textContent = "편집";
    editButton.addEventListener("click", () => openEdit(state, row));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "button button-danger button-small";
    deleteButton.textContent = "삭제";
    deleteButton.addEventListener("click", () => removeRow(def, row));

    actions.append(editButton, deleteButton);
    actionTd.appendChild(actions);
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  }

  // 필터와 정렬을 적용해 카드 표를 다시 그립니다.
  // 임시 행은 필터/정렬과 관계없이 표 맨 위에 항상 표시되고,
  // 편집 중인 행은 그 자리에 (필터에 걸러졌다면 임시 행 바로 아래에) 표시합니다.
  function renderCard(state) {
    // 편집 중인 행이 다른 곳에서 삭제되었다면 편집 상태를 정리합니다.
    if (
      state.edit &&
      !state.rows.some((row) => row.row_id === state.edit.rowId)
    ) {
      state.edit = null;
    }
    const tbody = state.card.querySelector(".tk-tbody");
    tbody.textContent = "";
    for (const draft of state.drafts) {
      tbody.appendChild(buildDraftRow(state, draft));
    }

    const visible = state.rows.filter((row) =>
      rowMatchesFilter(state.tableKey, row)
    );
    if (state.sortKey) {
      visible.sort(
        (a, b) =>
          compareText(a[state.sortKey], b[state.sortKey]) * state.sortDir
      );
    }

    // 편집 중인 행이 필터 결과에서 빠졌다면 진행 중인 편집을 잃지 않도록
    // 임시 행 바로 아래에 따로 그립니다.
    let editShown = false;
    if (state.edit && !visible.some((row) => row.row_id === state.edit.rowId)) {
      const editingRow = state.rows.find(
        (row) => row.row_id === state.edit.rowId
      );
      if (editingRow) {
        tbody.appendChild(buildEditRow(state, editingRow));
        editShown = true;
      }
    }

    if (!visible.length) {
      if (!editShown) {
        appendMessageRow(
          tbody,
          state.def,
          state.rows.length ? "필터 조건에 맞는 데이터가 없습니다." : "데이터가 없습니다."
        );
      }
      return;
    }
    for (const row of visible) {
      if (state.edit && row.row_id === state.edit.rowId) {
        tbody.appendChild(buildEditRow(state, row));
      } else {
        appendDataRow(tbody, row, state);
      }
    }
  }

  function renderAll() {
    for (const tableKey of Object.keys(TABLE_DEFS)) {
      renderCard(getCardState(tableKey));
    }
  }

  // ---------- 컬럼 헤더 정렬 ----------

  function updateSortIndicators(state) {
    for (const th of state.card.querySelectorAll("th[data-sort-key]")) {
      th.classList.remove("is-sorted-asc", "is-sorted-desc");
      if (th.dataset.sortKey === state.sortKey) {
        th.classList.add(
          state.sortDir === 1 ? "is-sorted-asc" : "is-sorted-desc"
        );
      }
    }
  }

  // 헤더를 클릭하면 해당 컬럼 기준으로 정렬하고, 같은 헤더를 다시 누르면 방향을 바꿉니다.
  function setupSorting(state) {
    for (const th of state.card.querySelectorAll("th[data-sort-key]")) {
      const key = th.dataset.sortKey;
      th.classList.add("tk-sortable");
      th.setAttribute("role", "button");
      th.tabIndex = 0;
      th.title = "클릭하여 정렬";
      const activate = () => {
        if (state.sortKey === key) {
          state.sortDir = -state.sortDir;
        } else {
          state.sortKey = key;
          state.sortDir = 1;
        }
        updateSortIndicators(state);
        renderCard(state);
      };
      th.addEventListener("click", activate);
      th.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      });
    }
    updateSortIndicators(state);
  }

  // ---------- 목록 조회 ----------

  async function loadTable(state) {
    const tbody = state.card.querySelector(".tk-tbody");
    try {
      const data = await window.requestJson(state.def.api);
      state.rows = data.rows || [];
      if (state.tableKey === "dept") {
        // dept_list가 부서/라인/분임조 종속 관계의 원천 — 셀렉터 옵션을 갱신합니다.
        deptRows = state.rows;
        rebuildFilterOptions();
      }
      renderCard(state);
    } catch (error) {
      tbody.textContent = "";
      appendMessageRow(tbody, state.def, "목록을 불러오지 못했습니다.");
      window.showToast(error.message, true);
    }
  }

  async function loadAll() {
    // 필터의 원천(dept)을 먼저 갱신한 뒤 eff 카드를 그립니다.
    await loadTable(getCardState("dept"));
    await loadTable(getCardState("eff"));
  }

  async function removeRow(def, row) {
    const summary = def.columns.map((key) => row[key] || "-").join(" / ");
    if (!window.confirm(`"${summary}" 행을 삭제할까요?`)) {
      return;
    }
    try {
      await window.requestJson(`${def.api}/${row.row_id}`, { method: "DELETE" });
      window.showToast("행을 삭제했습니다.");
      await loadAll();
    } catch (error) {
      window.showToast(error.message, true);
    }
  }

  // ---------- 목표년도(parameters 테이블 target_year) ----------
  // 과제 부서/개인 화면 툴바에 있던 목표년도 수정 폼이 이 화면으로 이동했습니다.
  // 저장값은 전역 parameters 테이블에 보관되고, 과제 페이지의 과제추가 모달
  // 계획년도 기본값/부서 과제 추가 연도로 사용됩니다.
  const TARGET_YEAR_API = "/task_manager/api/params/target_year";
  const goalYearGroup = document.getElementById("tk-goal-year-group");
  const goalYearLabel = document.getElementById("tk-goal-year-label");
  const goalYearValue = document.getElementById("tk-goal-year-value");
  const goalYearInput = document.getElementById("tk-goal-year");
  const goalYearSaveButton = document.getElementById("tk-goal-year-save");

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

  // ---------- 초기 연결 ----------

  for (const tableKey of Object.keys(TABLE_DEFS)) {
    const state = getCardState(tableKey);
    setupSorting(state);
    state.card
      .querySelector(".tk-refresh")
      .addEventListener("click", () => loadTable(state));
    // 행 추가: 모달 없이 표 맨 위에 임시 행을 하나씩 추가합니다.
    state.card
      .querySelector(".tk-add")
      .addEventListener("click", () => addDraft(state));
  }

  loadAll();
  loadTargetYear();
})();