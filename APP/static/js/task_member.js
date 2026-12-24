// 구성원 과제 상세: 한 명을 골라 그 사람의 담당 과제 현황을 봅니다.
// 관리자는 구성원 셀렉터로 다른 사람을 볼 수 있고, 구성원은 본인만 봅니다.
// 데이터는 /task_manager/api/board의 member 파라미터(담당 과제 범위)를 씁니다.
(() => {
  "use strict";

  // 상태 코드별 이름/색(대시보드·칸반과 같은 체계)
  const STATUS_META = {
    notset: { name: "미설정", color: "#94a3b8" },
    ready: { name: "시작전", color: "#60a5fa" },
    doing: { name: "진행중", color: "#2563eb" },
    comp: { name: "완료", color: "#16a34a" },
    hold: { name: "보류", color: "#f59e0b" },
    drop: { name: "취소", color: "#ef4444" },
  };

  const memberSelect = document.getElementById("tmd-member");
  const memberLabel = document.getElementById("tmd-member-label");
  const yearSelect = document.getElementById("tmd-year");
  const refreshButton = document.getElementById("tmd-refresh");
  const errorBox = document.getElementById("tmd-error");
  const scopeNote = document.getElementById("tmd-scope-note");

  const userId = document.body.dataset.userId || "";
  const userLevel = document.body.dataset.userLevel || "";
  const isAdmin = userLevel !== "general" && userLevel !== "";

  let currentYear = "";
  let memberListLoaded = false;

  // 대시보드에서 이름 클릭으로 넘어온 경우의 대상 구성원(?user=...)
  const initialMember =
    new URLSearchParams(window.location.search).get("user") || "";

  function formatRange(start, end) {
    if (!start && !end) return "-";
    return `${start || "…"} ~ ${end || "…"}`;
  }

  function statusChip(code) {
    const chip = document.createElement("span");
    const key = code in STATUS_META ? code : "notset";
    chip.className = `tb-chip tb-chip-${key}`;
    chip.textContent = (STATUS_META[key] || {}).name || code || "-";
    return chip;
  }

  function makeCell(text) {
    const cell = document.createElement("td");
    cell.textContent = text;
    return cell;
  }

  // ---------- 조회 ----------

  async function load() {
    try {
      if (isAdmin && !memberListLoaded) {
        await loadMemberOptions();
      }
      const params = new URLSearchParams();
      if (currentYear) params.set("year", currentYear);
      // 관리자: 선택한 구성원(기본=본인), 구성원: 본인
      const target = isAdmin ? (memberSelect.value || userId) : userId;
      params.set("member", target);
      const data = await window.requestJson(`/task_manager/api/board?${params.toString()}`);
      errorBox.hidden = true;
      if (isAdmin && data.years.length) applyYears(data);
      renderScopeNote(data);
      renderKpis(data);
      renderStatusBar(data);
      renderRisks(data);
      renderUpcoming(data);
    } catch (error) {
      errorBox.textContent = `상세를 불러오지 못했습니다: ${error.message}`;
      errorBox.hidden = false;
    }
  }

  // 관리자 전용: 구성원 셀렉터 채우기(과제 0건 구성원도 포함) + 연도 옵션 반영
  async function loadMemberOptions() {
    const data = await window.requestJson("/task_manager/api/board");
    applyYears(data);
    memberSelect.replaceChildren();
    for (const member of data.members) {
      const option = document.createElement("option");
      option.value = member.id;
      option.textContent = `${member.name || member.id} (${member.id})`;
      if (member.id === (initialMember || userId)) option.selected = true;
      memberSelect.append(option);
    }
    memberSelect.hidden = false;
    memberLabel.hidden = false;
    memberListLoaded = true;
  }

  function applyYears(data) {
    const years = data.years.length ? data.years : (data.year ? [data.year] : []);
    if (!currentYear || !years.includes(currentYear)) {
      currentYear = data.year || (years.length ? years[years.length - 1] : "");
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

  function renderScopeNote(data) {
    const who = data.member_name || data.member_id || "나";
    const prefix = isAdmin ? `${who} 담당 과제` : "내 담당 과제";
    scopeNote.textContent =
      `${prefix}: ${data.kpis.total}건 · ${data.year}년 · 오늘 ${data.today}`;
  }

  // ---------- 핵심 지표(대시보드와 같은 카드) ----------

  function renderKpis(data) {
    const k = data.kpis;
    document.getElementById("tmd-kpi-total").textContent = String(k.total);
    document.getElementById("tmd-kpi-total-sub").textContent =
      k.total ? `완료율 ${k.comp_rate}%` : "과제 없음";
    document.getElementById("tmd-kpi-notset").textContent = String(k.notset + k.ready);
    document.getElementById("tmd-kpi-notset-sub").textContent =
      `미설정 ${k.notset} · 시작전 ${k.ready}`;
    document.getElementById("tmd-kpi-doing").textContent = String(k.doing);
    document.getElementById("tmd-kpi-doing-sub").textContent =
      k.doing ? "실행 중" : "—";
    document.getElementById("tmd-kpi-comp").textContent = String(k.comp);
    document.getElementById("tmd-kpi-comp-sub").textContent =
      `서브아이템 완료율 ${k.sub_rate}% (${k.sub_comp}/${k.sub_total})`;
    document.getElementById("tmd-kpi-holddrop").textContent = String(k.hold + k.drop);
    document.getElementById("tmd-kpi-holddrop-sub").textContent =
      `보류 ${k.hold} · 취소 ${k.drop}`;
    document.getElementById("tmd-kpi-risk").textContent = String(k.risk);
    document.getElementById("tmd-kpi-risk-sub").textContent =
      k.risk ? "신호 확인 필요" : "모두 양호";
  }

  // ---------- 상태 구성 막대 ----------

  function renderStatusBar(data) {
    const bar = document.getElementById("tmd-status-bar");
    const legend = document.getElementById("tmd-status-legend");
    bar.replaceChildren();
    legend.replaceChildren();

    const total = data.kpis.total || 0;
    if (!total) {
      const empty = document.createElement("span");
      empty.className = "tmd-status-empty";
      empty.textContent = "과제가 없어 상태 구성을 보여줄 수 없습니다.";
      bar.append(empty);
    }
    for (const item of data.status_dist) {
      // 막대: 개수가 있는 상태만 비율대로 배치
      if (item.count && total) {
        const seg = document.createElement("span");
        seg.className = "tmd-status-seg";
        seg.style.width = `${((item.count * 100) / total).toFixed(2)}%`;
        seg.style.background = (STATUS_META[item.code] || {}).color;
        seg.title = `${item.name} ${item.count}건`;
        bar.append(seg);
      }
      // 범례: 0건 상태도 표시해 전체 상태를 한눈에
      const chip = document.createElement("span");
      chip.className = "tmd-legend-chip";
      const dot = document.createElement("i");
      dot.style.background = (STATUS_META[item.code] || {}).color;
      chip.append(dot, document.createTextNode(`${item.name} ${item.count}`));
      legend.append(chip);
    }
  }

  // ---------- 살펴볼 과제 ----------

  function renderRisks(data) {
    const body = document.getElementById("tmd-risk-body");
    const count = document.getElementById("tmd-risk-count");
    count.textContent = data.kpis.risk ? `총 ${data.kpis.risk}건` : "";
    body.replaceChildren();

    if (!data.risks.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "empty-state";
      cell.textContent = "위험 신호가 걸린 과제가 없습니다. 현재 모두 양호합니다.";
      row.append(cell);
      body.append(row);
      return;
    }

    for (const risk of data.risks) {
      const row = document.createElement("tr");

      const subjectCell = document.createElement("td");
      const subject = document.createElement("strong");
      subject.textContent = risk.subject || "(제목 없음)";
      const no = document.createElement("span");
      no.className = "table-subtitle tb-cell-sub";
      no.textContent = risk.task_no;
      subjectCell.append(subject, no);
      row.append(subjectCell);

      const statusCell = document.createElement("td");
      statusCell.append(statusChip(risk.status));
      row.append(statusCell);

      row.append(makeCell(risk.progress ? `${risk.progress}%` : "-"));
      row.append(makeCell(formatRange(risk.target_sDate, risk.target_eDate)));

      const reasonCell = document.createElement("td");
      for (const reason of risk.reasons) {
        const chip = document.createElement("span");
        chip.className = `tb-risk-chip tb-risk-${reason.code}`;
        chip.textContent =
          reason.code === "sub_overdue" && reason.count
            ? `${reason.name} ${reason.count}건`
            : reason.name;
        reasonCell.append(chip);
      }
      row.append(reasonCell);

      body.append(row);
    }
  }

  // ---------- 앞으로 예정된 일정 ----------

  function renderUpcoming(data) {
    const list = document.getElementById("tmd-upcoming");
    list.replaceChildren();

    if (!data.upcoming.length) {
      const item = document.createElement("li");
      item.className = "tb-empty";
      item.textContent =
        "예정된 일정이 없습니다. 과제/서브아이템의 목표 시작일을 입력하면 여기에 표시됩니다.";
      list.append(item);
      return;
    }

    for (const entry of data.upcoming) {
      const item = document.createElement("li");

      const date = document.createElement("span");
      date.className = "tb-up-date";
      date.textContent = entry.date;
      item.append(date);

      const dday = document.createElement("span");
      dday.className = "tb-dday";
      if (entry.d_day <= 7) dday.classList.add("is-urgent");
      else if (entry.d_day <= 14) dday.classList.add("is-soon");
      dday.textContent = `D-${entry.d_day}`;
      item.append(dday);

      const type = document.createElement("span");
      type.className = "tb-up-type";
      type.textContent = entry.type === "task" ? "과제" : "서브아이템";
      item.append(type);

      const name = document.createElement("span");
      name.className = "tb-up-name";
      name.textContent = entry.name;
      name.title = entry.name;
      if (entry.type === "sub" && entry.parent) {
        const parent = document.createElement("span");
        parent.className = "tb-up-parent";
        parent.textContent = `${entry.parent} › `;
        name.insertBefore(parent, name.firstChild);
      }
      item.append(name);

      const status = document.createElement("span");
      status.append(statusChip(entry.status));
      item.append(status);

      list.append(item);
    }
  }

  // ---------- 이벤트 ----------

  refreshButton.addEventListener("click", () => load());
  yearSelect.addEventListener("change", () => {
    currentYear = yearSelect.value;
    load();
  });
  memberSelect.addEventListener("change", () => load());

  load();
})();