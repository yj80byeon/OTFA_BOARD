// 과제 칸반 보드: 상태별 컬럼에 과제 카드를 배치합니다.
// 데이터는 개인 과제 목록 API(범위 규칙 동일: 관리자=전체, 구성원=담당/협력)와
// 모달 옵션 API(이름 매핑)를 함께 사용합니다. 카드 클릭 시 상세 모달을 엽니다.
(() => {
  "use strict";

  // 상태 코드별 이름/색(대시보드와 같은 체계)
  const STATUS_META = {
    notset: { name: "미설정", color: "#94a3b8" },
    ready: { name: "시작전", color: "#60a5fa" },
    doing: { name: "진행중", color: "#2563eb" },
    comp: { name: "완료", color: "#16a34a" },
    hold: { name: "보류", color: "#f59e0b" },
    drop: { name: "취소", color: "#ef4444" },
  };
  // 컬럼 배치 순서( param.py의 STATUS 정의 순서와 동일)
  const STATUS_ORDER = ["notset", "ready", "doing", "comp", "hold", "drop"];
  const PRIORITY_NAMES = { high: "상", mid: "중", low: "하" };

  const board = document.getElementById("tk-board");
  const yearSelect = document.getElementById("tk-year");
  const searchInput = document.getElementById("tk-search");
  const refreshButton = document.getElementById("tk-refresh");
  const errorBox = document.getElementById("tk-error");
  const modalBackdrop = document.getElementById("tk-modal-backdrop");
  const modalTitle = document.getElementById("tk-modal-title");
  const modalBody = document.getElementById("tk-modal-body");
  const modalClose = document.getElementById("tk-modal-close");

  const userId = document.body.dataset.userId || "";
  const userLevel = document.body.dataset.userLevel || "";
  const isAdmin = userLevel !== "general" && userLevel !== "";
  // 보기 모드(개인/관리자): admin_view(전체 조회)는 관리자 모드에서만 보냅니다.
  // 개인 모드에서는 서버가 admin_view를 무시하므로 담당/협력 범위만 보입니다.
  const viewMode = document.body.dataset.viewMode || "personal";
  const scopeAdmin = isAdmin && viewMode === "admin";

  // 오늘 날짜(로컬 기준, ISO 문자열): 기한 초과 표시 비교용
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  let items = []; // 로드된 전체 과제(연도/키워드 필터는 화면에서)
  let names = {}; // 사용자 id -> 이름
  let currentYear = ""; // 선택 연도(빈 값이면 데이터의 최댓값)
  let searchTimer = null;

  function formatRange(start, end) {
    if (!start && !end) return "-";
    return `${start || "…"} ~ ${end || "…"}`;
  }

  // ---------- 데이터 로드 ----------

  async function load() {
    try {
      // 관리자 모드면 전체 과제를, 구성원·개인 모드면 담당/협력 과제를
      // 받습니다(목록 API 규칙).
      const params = new URLSearchParams();
      if (scopeAdmin) params.set("admin_view", "1");
      const query = params.toString() ? `?${params.toString()}` : "";
      const [listData, metaData] = await Promise.all([
        window.requestJson(`/task_manager/api/task_indi/list${query}`),
        window.requestJson("/task_manager/api/task_indi/modal_options"),
      ]);
      items = listData.items || [];
      names = (metaData && metaData.names) || {};
      errorBox.hidden = true;
      buildYearOptions();
      render();
    } catch (error) {
      errorBox.textContent = `칸반 보드를 불러오지 못했습니다: ${error.message}`;
      errorBox.hidden = false;
    }
  }

  // 연도 셀렉터: 데이터에 있는 연도만 넣고, 선택 연도를 유지합니다.
  function buildYearOptions() {
    const years = [
      ...new Set(
        items.map((item) => String(item.year ?? "").trim()).filter(Boolean)
      ),
    ].sort();
    if (!currentYear || !years.includes(currentYear)) {
      currentYear = years.length ? years[years.length - 1] : "";
    }
    yearSelect.replaceChildren();
    for (const year of years) {
      const option = document.createElement("option");
      option.value = year;
      option.textContent = `${year}년`;
      if (year === currentYear) option.selected = true;
      yearSelect.append(option);
    }
  }

  // ---------- 보드 렌더링 ----------

  // 선택 연도 + 검색 키워드(제목/담당자/과제번호)로 걸러낸 과제 목록
  function filteredItems() {
    const keyword = searchInput.value.trim().toLowerCase();
    return items.filter((item) => {
      if (currentYear && String(item.year ?? "").trim() !== currentYear) return false;
      if (!keyword) return true;
      const owner = String(item.owner ?? "");
      const haystack =
        `${item.subject ?? ""} ${names[owner] || owner} ${item.task_no ?? ""}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }

  function render() {
    const visible = filteredItems();
    const byStatus = {};
    for (const code of STATUS_ORDER) byStatus[code] = [];
    for (const item of visible) {
      // 빈 값/알 수 없는 상태는 미설정 컬럼에 모읍니다.
      const code = STATUS_ORDER.includes(item.status) ? item.status : "notset";
      byStatus[code].push(item);
    }

    board.replaceChildren();
    for (const code of STATUS_ORDER) {
      const column = document.createElement("section");
      column.className = "tk-column";
      column.style.setProperty("--tk-color", STATUS_META[code].color);

      const head = document.createElement("header");
      head.className = "tk-column-head";
      const title = document.createElement("span");
      title.className = "tk-column-title";
      title.textContent = STATUS_META[code].name;
      const count = document.createElement("span");
      count.className = "tk-column-count";
      count.textContent = String(byStatus[code].length);
      head.append(title, count);
      column.append(head);

      const listWrap = document.createElement("div");
      listWrap.className = "tk-column-list";
      if (!byStatus[code].length) {
        const empty = document.createElement("p");
        empty.className = "tk-empty";
        empty.textContent = "과제 없음";
        listWrap.append(empty);
      }
      for (const item of byStatus[code]) {
        listWrap.append(renderCard(item));
      }
      column.append(listWrap);
      board.append(column);
    }
  }

  // 카드: 제목 + 담당자/우선순위/서브갯수 + 진행률 바 + 목표 종료일
  function renderCard(item) {
    const card = document.createElement("article");
    card.className = "tk-card";
    card.tabIndex = 0;

    const subject = document.createElement("strong");
    subject.className = "tk-card-subject";
    subject.textContent = item.subject || "(제목 없음)";
    card.append(subject);

    const meta = document.createElement("div");
    meta.className = "tk-card-meta";
    const ownerName = names[String(item.owner ?? "")] || String(item.owner ?? "");
    const owner = document.createElement("span");
    owner.className = "tk-card-owner";
    owner.textContent = ownerName || "-";
    meta.append(owner);
    if (item.priority) {
      const pri = document.createElement("span");
      pri.className = `tk-card-pri tk-card-pri-${item.priority}`;
      pri.textContent = PRIORITY_NAMES[item.priority] || item.priority;
      meta.append(pri);
    }
    const subCount = Number.parseInt(item.sub_item_count, 10) || 0;
    if (subCount > 0) {
      const sub = document.createElement("span");
      sub.className = "tk-card-sub";
      sub.textContent = `서브 ${subCount}`;
      meta.append(sub);
    }
    card.append(meta);

    // 진행률 바(값이 있을 때만): 컬럼 색으로 채움
    const progress = Number.parseFloat(item.progress);
    if (!Number.isNaN(progress)) {
      const bar = document.createElement("div");
      bar.className = "tk-card-progress";
      const fill = document.createElement("span");
      fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
      bar.append(fill);
      card.append(bar);
      const progressText = document.createElement("span");
      progressText.className = "tk-card-progress-text";
      progressText.textContent = `${Math.round(progress)}%`;
      card.append(progressText);
    }

    // 목표 종료일: 지났는데 완료/취소가 아니면 기한 초과로 강조
    const due = document.createElement("span");
    due.className = "tk-card-due";
    const dueDate = String(item.target_eDate ?? "");
    if (dueDate) {
      due.textContent = `기한 ${dueDate}`;
      if (!["comp", "drop"].includes(item.status) && dueDate < today) {
        due.classList.add("is-overdue");
      }
    } else {
      due.textContent = "기한 미정";
      due.classList.add("is-none");
    }
    card.append(due);

    const open = () => openDetail(item);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    return card;
  }

  // ---------- 상세 모달 ----------

  function closeModal() {
    modalBackdrop.hidden = true;
  }

  async function openDetail(item) {
    modalTitle.textContent = item.subject || "(제목 없음)";
    modalBody.replaceChildren();
    modalBackdrop.hidden = false;

    // 기본 정보
    const info = document.createElement("dl");
    info.className = "tk-detail-info";
    const fields = [
      ["과제번호", item.task_no],
      ["담당자", names[String(item.owner ?? "")] || item.owner || "-"],
      ["상태", (STATUS_META[item.status] || {}).name || item.status || "미설정"],
      ["우선순위", PRIORITY_NAMES[item.priority] || item.priority || "-"],
      ["진행률", item.progress ? `${item.progress}%` : "-"],
      ["목표 기간", formatRange(item.target_sDate, item.target_eDate)],
      ["실적 기간", formatRange(item.result_sDate, item.result_eDate)],
      ["사용도구", item.use_tool || "-"],
    ];
    for (const [label, value] of fields) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = String(value ?? "");
      info.append(dt, dd);
    }
    modalBody.append(info);

    // 과제설명/해결방법(값이 있을 때만)
    for (const [label, key] of [["과제설명/문제점", "error_define"], ["해결방법(아이디어)", "howto"]]) {
      const text = String(item[key] ?? "").trim();
      if (!text) continue;
      const section = document.createElement("div");
      section.className = "tk-detail-section";
      const heading = document.createElement("h3");
      heading.textContent = label;
      const body = document.createElement("p");
      body.textContent = text;
      section.append(heading, body);
      modalBody.append(section);
    }

    // 서브아이템: 조회 권한(관리자/과제 담당자)이 있을 때만 서버가 데이터를 줌
    const subHeading = document.createElement("h3");
    subHeading.className = "tk-detail-subheading";
    subHeading.textContent = "서브아이템";
    modalBody.append(subHeading);
    const subList = document.createElement("div");
    subList.className = "tk-detail-subs";
    subList.textContent = "불러오는 중...";
    modalBody.append(subList);
    try {
      const data = await window.requestJson(
        `/task_manager/api/task_indi/sub_items/${item.row_id}`
      );
      renderSubItems(data.items || [], subList);
    } catch (error) {
      subList.textContent =
        error.status === 403
          ? "서브아이템을 볼 권한이 없습니다(과제 담당자/관리자만 가능)."
          : `서브아이템을 불러오지 못했습니다: ${error.message}`;
    }
  }

  function renderSubItems(subs, container) {
    container.replaceChildren();
    if (!subs.length) {
      const empty = document.createElement("p");
      empty.className = "tk-empty";
      empty.textContent = "서브아이템이 없습니다.";
      container.append(empty);
      return;
    }
    const table = document.createElement("table");
    table.className = "tk-detail-table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const label of ["번호", "항목", "상태", "목표 기간", "실적 기간"]) {
      const th = document.createElement("th");
      th.textContent = label;
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    for (const sub of subs) {
      const row = document.createElement("tr");
      const no = document.createElement("td");
      no.textContent = sub.item_no || "-";
      const name = document.createElement("td");
      name.textContent = sub.item_name || "-";
      const status = document.createElement("td");
      const chip = document.createElement("span");
      const code = sub.item_status in STATUS_META ? sub.item_status : "notset";
      chip.className = `tb-chip tb-chip-${code}`;
      chip.textContent = (STATUS_META[code] || {}).name;
      status.append(chip);
      const target = document.createElement("td");
      target.textContent = formatRange(sub.target_sDate, sub.target_eDate);
      const result = document.createElement("td");
      result.textContent = formatRange(sub.result_sDate, sub.result_eDate);
      row.append(no, name, status, target, result);
      tbody.append(row);
    }
    table.append(thead, tbody);
    container.append(table);
  }

  // ---------- 이벤트 ----------

  refreshButton.addEventListener("click", () => load());
  yearSelect.addEventListener("change", () => {
    currentYear = yearSelect.value;
    render();
  });
  // 검색은 타이핑 중 디바운스로 다시 그립니다(데이터 재조회 없음).
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(render, 200);
  });
  modalClose.addEventListener("click", closeModal);
  modalBackdrop.addEventListener("click", (event) => {
    if (event.target === modalBackdrop) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modalBackdrop.hidden) closeModal();
  });

  load();
})();