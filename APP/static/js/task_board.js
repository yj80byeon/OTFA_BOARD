// 과제 대시보드: /task_manager/api/board 집계 데이터를 받아
// 핵심 지표, 차트(ECharts), 위험 과제, 예정 일정, 구성원별 현황을 그립니다.
// 관리자는 전체/구성원별 패널까지, 구성원은 본인 범위 데이터만 받습니다.
(() => {
  "use strict";

  const API_BASE = "/task_manager/api/board";

  // 상태 코드별 이름/색(도넛 차트·상태 칩에 함께 사용)
  const STATUS_META = {
    notset: { name: "미설정", color: "#94a3b8" },
    ready: { name: "시작전", color: "#60a5fa" },
    doing: { name: "진행중", color: "#2563eb" },
    comp: { name: "완료", color: "#16a34a" },
    hold: { name: "보류", color: "#f59e0b" },
    drop: { name: "취소", color: "#ef4444" },
  };

  const yearSelect = document.getElementById("tb-year");
  const refreshButton = document.getElementById("tb-refresh");
  const errorBox = document.getElementById("tb-error");
  const scopeNote = document.getElementById("tb-scope-note");
  const charts = {};

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function clearError() {
    errorBox.hidden = true;
  }

  function statusName(code) {
    return (STATUS_META[code] || {}).name || code || "-";
  }

  // 상태 칩: tint 배경 + 상태 색 글자(개인 과제 화면의 상태 표시와 같은 계열)
  function statusChip(code) {
    const chip = document.createElement("span");
    const key = code in STATUS_META ? code : "notset";
    chip.className = `tb-chip tb-chip-${key}`;
    chip.textContent = statusName(code);
    return chip;
  }

  function makeCell(text) {
    const cell = document.createElement("td");
    cell.textContent = text;
    return cell;
  }

  function formatRange(start, end) {
    if (!start && !end) return "-";
    return `${start || "…"} ~ ${end || "…"}`;
  }

  // ---------- 제목줄/필터 ----------

  function renderScopeNote(data) {
    if (data.role === "admin") {
      scopeNote.textContent =
        `관리자 기준: ${data.year}년 전체 과제 ${data.kpis.total}건 · 오늘 ${data.today}`;
    } else {
      scopeNote.textContent =
        `내 기준: 담당/협력 과제 ${data.kpis.total}건 · 오늘 ${data.today}`;
    }
  }

  function renderYearOptions(data) {
    const years = data.years.length ? data.years : (data.year ? [data.year] : []);
    yearSelect.replaceChildren();
    for (const year of years) {
      const option = document.createElement("option");
      option.value = year;
      option.textContent = `${year}년`;
      if (year === data.year) option.selected = true;
      yearSelect.append(option);
    }
  }

  // ---------- 핵심 지표 ----------

  function renderKpis(data) {
    const k = data.kpis;
    document.getElementById("tb-kpi-total").textContent = String(k.total);
    document.getElementById("tb-kpi-total-sub").textContent =
      k.total ? `완료율 ${k.comp_rate}%` : "과제 없음";
    document.getElementById("tb-kpi-notset").textContent = String(k.notset + k.ready);
    document.getElementById("tb-kpi-notset-sub").textContent =
      `미설정 ${k.notset} · 시작전 ${k.ready}`;
    document.getElementById("tb-kpi-doing").textContent = String(k.doing);
    document.getElementById("tb-kpi-doing-sub").textContent =
      k.doing ? "실행 중" : "—";
    document.getElementById("tb-kpi-comp").textContent = String(k.comp);
    document.getElementById("tb-kpi-comp-sub").textContent =
      `서브아이템 완료율 ${k.sub_rate}% (${k.sub_comp}/${k.sub_total})`;
    document.getElementById("tb-kpi-holddrop").textContent = String(k.hold + k.drop);
    document.getElementById("tb-kpi-holddrop-sub").textContent =
      `보류 ${k.hold} · 취소 ${k.drop}`;
    document.getElementById("tb-kpi-risk").textContent = String(k.risk);
    document.getElementById("tb-kpi-risk-sub").textContent =
      k.risk ? "신호 확인 필요" : "모두 양호";
  }

  // ---------- 차트(ECharts) ----------

  function ensureChart(id) {
    const element = document.getElementById(id);
    if (!element || !window.echarts) return null;
    if (!charts[id]) {
      charts[id] = window.echarts.init(element, null, { renderer: "canvas" });
    }
    return charts[id];
  }

  function renderStatusChart(data) {
    const chart = ensureChart("tb-status-chart");
    if (!chart) return;
    chart.setOption({
      tooltip: { trigger: "item", formatter: "{b}: {c}건 ({d}%)" },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
      series: [{
        type: "pie",
        radius: ["42%", "66%"],
        center: ["50%", "44%"],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: "#fff", borderWidth: 2 },
        label: { formatter: "{b} {c}", fontSize: 11 },
        data: data.status_dist.map((item) => ({
          name: item.name,
          value: item.count,
          itemStyle: { color: (STATUS_META[item.code] || {}).color },
        })),
      }],
    }, true);
  }

  function renderCategoryChart(data) {
    const chart = ensureChart("tb-category-chart");
    if (!chart) return;
    // 가로 막대는 아래 항목이 먼저 그려지므로 많은 개수가 위 오도록 역순 정렬
    const rows = [...data.category_dist].reverse();
    chart.setOption({
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
      grid: { left: 8, right: 24, top: 8, bottom: 28, containLabel: true },
      xAxis: { type: "value", minInterval: 1, splitLine: { lineStyle: { color: "#eef1f6" } } },
      yAxis: {
        type: "category",
        data: rows.map((row) => row.name),
        axisLabel: { fontSize: 11 },
      },
      series: [
        {
          name: "완료",
          type: "bar",
          stack: "total",
          barMaxWidth: 18,
          itemStyle: { color: "#16a34a" },
          data: rows.map((row) => row.comp),
        },
        {
          name: "미완",
          type: "bar",
          stack: "total",
          barMaxWidth: 18,
          itemStyle: { color: "#cbd5e1", borderRadius: [0, 3, 3, 0] },
          data: rows.map((row) => row.total - row.comp),
        },
      ],
    }, true);
  }

  function renderMonthlyChart(data) {
    const chart = ensureChart("tb-monthly-chart");
    if (!chart) return;
    chart.setOption({
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: "{b}: {c}건",
      },
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      xAxis: {
        type: "category",
        data: data.monthly_comp.map((item) => `${Number(item.month.slice(5, 7))}월`),
        axisLabel: { fontSize: 10, interval: 0 },
      },
      yAxis: { type: "value", minInterval: 1, splitLine: { lineStyle: { color: "#eef1f6" } } },
      series: [{
        type: "bar",
        barMaxWidth: 22,
        itemStyle: { color: "#16a34a", borderRadius: [3, 3, 0, 0] },
        data: data.monthly_comp.map((item) => item.count),
      }],
    }, true);
  }

  // ---------- 살펴볼 과제(위험 신호) ----------

  function renderRisks(data) {
    const body = document.getElementById("tb-risk-body");
    const count = document.getElementById("tb-risk-count");
    count.textContent = data.kpis.risk ? `총 ${data.kpis.risk}건` : "";
    body.replaceChildren();

    if (!data.risks.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 6;
      cell.className = "empty-state";
      cell.textContent = "위험 신호가 걸린 과제가 없습니다. 현재 모두 양호합니다.";
      row.append(cell);
      body.append(row);
      return;
    }

    for (const risk of data.risks) {
      const row = document.createElement("tr");

      // 과제: 제목 + 과제번호(작은 글자)
      const subjectCell = document.createElement("td");
      const subject = document.createElement("strong");
      subject.textContent = risk.subject || "(제목 없음)";
      const no = document.createElement("span");
      no.className = "table-subtitle tb-cell-sub";
      no.textContent = risk.task_no;
      subjectCell.append(subject, no);
      row.append(subjectCell);

      row.append(makeCell(risk.owner_name || risk.owner || "-"));

      const statusCell = document.createElement("td");
      statusCell.append(statusChip(risk.status));
      row.append(statusCell);

      row.append(makeCell(risk.progress ? `${risk.progress}%` : "-"));
      row.append(makeCell(formatRange(risk.target_sDate, risk.target_eDate)));

      // 위험 신호 칩(서브아이템 기한 초과는 건수 표시)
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
    const list = document.getElementById("tb-upcoming");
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

      // D-값: 7일 이하 임박(빨강), 14일 이하 다가옴(호박), 그 외 차분한 색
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
        // 서브아이템은 소속 과제 제목을 앞에 붙여 맥락을 보여줍니다.
        const parent = document.createElement("span");
        parent.className = "tb-up-parent";
        parent.textContent = `${entry.parent} › `;
        name.insertBefore(parent, name.firstChild);
      }
      item.append(name);

      const owner = document.createElement("span");
      owner.className = "tb-up-owner";
      owner.textContent = entry.owner_name || entry.owner || "-";
      item.append(owner);

      const status = document.createElement("span");
      status.append(statusChip(entry.status));
      item.append(status);

      list.append(item);
    }
  }

  // ---------- 구성원별 업무 현황(관리자 전용) ----------

  function renderMembers(data) {
    const body = document.getElementById("tb-member-body");
    if (!body || data.role !== "admin") return;
    body.replaceChildren();

    if (!data.members.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 10;
      cell.className = "empty-state";
      cell.textContent = "표시할 구성원이 없습니다.";
      row.append(cell);
      body.append(row);
      return;
    }

    const totals = { total: 0, readyNotset: 0, doing: 0, comp: 0, holdDrop: 0, risk: 0 };
    for (const member of data.members) {
      const row = document.createElement("tr");

      // 이름 + 아이디(작은 글자): 이름 클릭 시 구성원 과제 상세로 이동
      const nameCell = document.createElement("td");
      const link = document.createElement("a");
      link.className = "tb-member-link";
      link.href = `/task_manager/member?user=${encodeURIComponent(member.id)}`;
      link.textContent = member.name || member.id;
      const id = document.createElement("span");
      id.className = "table-subtitle tb-cell-sub";
      id.textContent = member.id;
      nameCell.append(link, id);
      row.append(nameCell);

      row.append(makeCell(String(member.total)));
      row.append(makeCell(String(member.notset + member.ready)));
      row.append(makeCell(String(member.doing)));
      row.append(makeCell(String(member.comp)));
      row.append(makeCell(String(member.hold + member.drop)));
      row.append(makeCell(member.avg_progress ? `${member.avg_progress}%` : "-"));
      row.append(makeCell(member.collab ? String(member.collab) : "-"));

      // 위험 개수는 칩으로 강조(코칭 대상 구분용)
      const riskCell = document.createElement("td");
      if (member.risk > 0) {
        const chip = document.createElement("span");
        chip.className = "tb-risk-chip tb-risk-any";
        chip.textContent = `${member.risk}건`;
        riskCell.append(chip);
      } else {
        riskCell.textContent = "-";
      }
      row.append(riskCell);

      row.append(makeCell(member.last_updated || "-"));
      body.append(row);

      totals.total += member.total;
      totals.readyNotset += member.notset + member.ready;
      totals.doing += member.doing;
      totals.comp += member.comp;
      totals.holdDrop += member.hold + member.drop;
      totals.risk += member.risk;
    }

    // 합계 행: 조직 전체 부하를 한눈에
    const totalRow = document.createElement("tr");
    totalRow.className = "tb-total-row";
    const totalLabel = document.createElement("td");
    totalLabel.textContent = "합계";
    totalRow.append(totalLabel);
    for (const value of [
      totals.total,
      totals.readyNotset,
      totals.doing,
      totals.comp,
      totals.holdDrop,
      "—",
      "—",
      totals.risk,
      "—",
    ]) {
      totalRow.append(makeCell(String(value)));
    }
    body.append(totalRow);
  }

  // ---------- 조회 ----------

  async function load() {
    try {
      const params = new URLSearchParams();
      if (yearSelect.value) params.set("year", yearSelect.value);
      const query = params.toString() ? `?${params.toString()}` : "";
      const data = await window.requestJson(`${API_BASE}${query}`);
      clearError();
      renderYearOptions(data);
      renderScopeNote(data);
      renderKpis(data);
      renderStatusChart(data);
      renderCategoryChart(data);
      renderMonthlyChart(data);
      renderRisks(data);
      renderUpcoming(data);
      renderMembers(data);
    } catch (error) {
      showError(`대시보드를 불러오지 못했습니다: ${error.message}`);
    }
  }

  refreshButton.addEventListener("click", () => load());
  yearSelect.addEventListener("change", () => load());
  window.addEventListener("resize", () => {
    for (const chart of Object.values(charts)) chart.resize();
  });

  load();
})();