// 칸반 테이블 생성기: task_no 목록을 인자로 받아
// "과제 제목(서브항목 포함) / 상태 / 날짜정보 / 차트" 행으로 구성하는
// 읽기 전용 칸반 테이블 HTML 태그를 만들어 주는 함수 모음입니다.
//
// 개인 과제 화면(task_indi)의 "아이템 스케쥴링" 섹션(간트 차트 생성기)에서
// 차트 그리는 부분만 발췌해 재활용합니다. 차트 기하학은 task_gantt.js와
// 동일합니다 — 하루 칸 2px 고정, 기준년도는 task_no 앞 4자리,
// 계획(파랑)·실행(붉은색) 바, 미설정(시작일/종료일이 모두 해의 첫날)은
// 맨 좌측의 회색 파선 블록, 보류/취소 상태는 바 채도를 무채색으로 낮춥니다.
// 월/주차 표시줄은 매 행마다 반복하지 않고 컬럼제목(thead) 부분에 한 번만
// 만들어 상단에 고정합니다(주차 표시줄은 월요일 시작 주 기준 교차 블록 +
// 월요일 눈금 — 간트 차트의 주 눈금줄과 같은 규칙). 본문 행의 차트 셀에는
// 바(계획/실행)와 본문 그리드만 남습니다.
// 헤더 기준년도는 목록 과제 중 최다 연도(동률이면 목록상 앞쪽 연도)입니다.
// 연도가 다른 행은 자기 task_no의 연도 축을 그대로 사용합니다.
// 이 모듈은 표시 전용입니다(드래그/편집 없음) — 순수 HTML 태그로 출력합니다.
//
// [사용법]
//   base.html이 common.js(requestJson)를 전역 로드하므로, 사용할 화면에
//   아래 두 줄만 추가합니다.
//   <link rel="stylesheet" href="/static/css/task_kanban_table.css">
//   <script src="/static/js/task_kanban_table.js" defer></script>
//
//   // 1) HTML 문자열 받기: task_no 목록 + 옵션(서브항목 표시 여부 플래그)
//   const html = await window.buildKanbanTableHtml(
//     ["20260115u123456789001", "20260115u123456789002"],
//     { showSubItems: false }, // false: 과제 제목과 메인 스케쥴만 표시
//   );
//   container.innerHTML = html;
//
//   // 2) 또는 컨테이너 요소에 바로 삽입
//   await window.renderKanbanTable(document.querySelector("#대상"), taskNos);
//
// [옵션] options.showSubItems — 서브항목 표시 여부 플래그(기본값: true)
//   - true(Yes): 과제 제목 아래에 서브항목 행을 함께 표시
//                (각 행: 제목/상태/날짜정보/차트 — 메인 행과 같은 해 기준)
//   - false(No): 과제 제목과 메인 스케쥴만 칸반 차트로 표시(서브항목 행 없음)
//   불리언 값 또는 문자열("Y"/"N", "true"/"false", "1"/"0", "on"/"off")을 받습니다.
//
// [데이터] /task_manager/api/task_indi/kanban_rows API를 사용합니다.
//   조회 범위는 과제 목록 API와 동일합니다(관리자=전체, 구성원=담당/협력).
//   찾지 못한 task_no는 "과제를 찾을 수 없음" 행으로 표시됩니다.
(() => {
  "use strict";

  const API_KANBAN_ROWS = "/task_manager/api/task_indi/kanban_rows";

  // ---------- 차트 기하학(간트 차트 생성기와 동일 체계) ----------
  const DAY_W = 2; // 하루 칸 폭(px): 원래 픽셀 사이즈 고정
  const IDLE_DAYS = 5; // 미설정 블록 폭(일 수, 최소 MIN_BAR_W)
  const MIN_BAR_W = 18; // 바의 초기(최소) 폭(px)
  const MONTH_H = 22; // 월 표시줄 높이(px)
  const LANE_H = 22; // 계획/실행 레인 높이(px)
  const BODY_H = LANE_H * 2; // 차트 본문 높이(px): 레인 2개
  const BAR_H = 14; // 바(직사각형) 높이(px)
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  // 상태 코드별 이름(칸반 보드 task_kanban.js와 같은 체계)
  const STATUS_META = {
    notset: "미설정",
    ready: "시작전",
    doing: "진행중",
    comp: "완료",
    hold: "보류",
    drop: "취소",
  };

  // ---------- 유틸 ----------
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function daysInMonth(y, m) {
    return (Date.UTC(y, m + 1, 1) - Date.UTC(y, m, 1)) / 86400000;
  }

  function daysInYear(year) {
    let days = 0;
    for (let m = 0; m < 12; m += 1) days += daysInMonth(year, m);
    return days;
  }

  // task_no에서 차트 기준년도(앞 4자리)를 추출합니다.(task_gantt.js와 동일)
  // 해석할 수 없으면 올해를 씁니다.
  function yearOfTask(taskNo) {
    const match = /^(\d{4})/.exec(String(taskNo ?? "").trim());
    if (match) {
      const value = Number.parseInt(match[1], 10);
      if (Number.isFinite(value) && value >= 1900) return value;
    }
    return new Date().getFullYear();
  }

  function parseDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    if (m < 1 || m > 12 || d < 1) return null;
    if (d > daysInMonth(y, m - 1)) return null;
    return Date.UTC(y, m - 1, d);
  }

  // 빈 값/잘못된 값은 미설정(해의 첫날)으로 봅니다.(task_gantt.js 규칙)
  function normalizeDate(value, year) {
    const raw = String(value ?? "").trim();
    const leftmost = `${year}-01-01`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw.startsWith("0000")) {
      return leftmost;
    }
    return parseDate(raw) === null ? leftmost : raw;
  }

  // 행(과제/서브항목)의 날짜 4종 정규화: 미설정 처리 + 종료일 순서 정합.
  function normalizeDates(dates, year) {
    const store = {
      "plan-s": normalizeDate(dates["plan-s"], year),
      "plan-e": normalizeDate(dates["plan-e"], year),
      "exec-s": normalizeDate(dates["exec-s"], year),
      "exec-e": normalizeDate(dates["exec-e"], year),
    };
    if (store["plan-e"] < store["plan-s"]) store["plan-e"] = store["plan-s"];
    if (store["exec-e"] < store["exec-s"]) store["exec-s"] = store["exec-s"];
    return store;
  }

  // 날짜 문자열을 차트 일 인덱스로 변환합니다.(범위 밖은 가장자리에 고정)
  function posIndex(value, year, rangeDays) {
    const ms = parseDate(value);
    if (ms === null) return 0;
    const idx = Math.round((ms - Date.UTC(year, 0, 1)) / 86400000);
    return Math.min(Math.max(0, idx), rangeDays - 1);
  }

  // 상태 코드 정규화: 알 수 없는 값/빈 값은 미설정(notset)으로 봅니다.
  function statusCode(value) {
    const code = String(value ?? "").trim();
    return STATUS_META[code] ? code : "notset";
  }

  // 과제/서브항목 행의 날짜 필드 -> 저장소 키 매핑
  function rowDates(row) {
    return {
      "plan-s": row.target_sDate,
      "plan-e": row.target_eDate,
      "exec-s": row.result_sDate,
      "exec-e": row.result_eDate,
    };
  }

  function cleanDate(value) {
    const raw = String(value ?? "").trim();
    if (!raw || raw.startsWith("0000")) return "";
    return raw;
  }

  // 날짜정보 표시 문구: "시작 ~ 종료"(한쪽만 있으면 … 표시, 모두 없으면 -)
  function formatRange(start, end) {
    const s = cleanDate(start);
    const e = cleanDate(end);
    if (!s && !e) return "-";
    return `${s || "…"} ~ ${e || "…"}`;
  }

  // ---------- 셀(제목/상태/날짜정보) HTML ----------
  function buildStatusHtml(status) {
    const code = statusCode(status);
    return `<span class="tkb-chip tkb-chip-${code}">${escapeHtml(STATUS_META[code])}</span>`;
  }

  function buildDatesHtml(dates) {
    const row = (label, start, end) =>
      `<div class="tkb-date-row"><span class="tkb-date-label">${label}</span>` +
      `<span class="tkb-date-value">${escapeHtml(formatRange(start, end))}</span></div>`;
    return row("계획", dates["plan-s"], dates["plan-e"])
      + row("실행", dates["exec-s"], dates["exec-e"]);
  }

  // ---------- 차트 헤더 HTML(월 표시줄 + 주차 표시줄) ----------
  // 월/주차 표시줄은 컬럼제목(thead) 부분에 한 번만 만들어 상단에 고정합니다.
  // (매 행 차트에 반복하지 않습니다 — 행 차트는 본문 바만 가집니다)
  function buildChartHeadHtml(year) {
    const rangeDays = daysInYear(year);
    const chartW = rangeDays * DAY_W;

    // 월 표시줄: 각 월 칸 폭 = 일수 x DAY_W
    let months = "";
    for (let m = 0; m < 12; m += 1) {
      const days = daysInMonth(year, m);
      months += `<div class="tkb-month" style="width:${days * DAY_W}px">${MONTHS[m]}</div>`;
    }

    // 주차 표시줄: 달력과 동일한 월요일 시작 주(월~일) 기준 —
    // 교차 채운 블록 + 월요일 눈금(간트 차트의 paintWeekRuler와 같은 규칙).
    // 1월 1일이 주 중간이면 첫 블록은 부분 주(1월 1일~첫 일요일)입니다.
    const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay(); // 0=일..6=토
    const weekStarts = [0];
    for (let d = (8 - jan1Dow) % 7; d < rangeDays; d += 7) {
      if (d > 0) weekStarts.push(d); // 월요일 경계(1월 1일이 월요일이면 0은 중복 제외)
    }
    let weeks = "";
    for (let w = 0; w < weekStarts.length; w += 1) {
      const start = weekStarts[w];
      const end = w + 1 < weekStarts.length ? weekStarts[w + 1] : rangeDays;
      if (w % 2 === 0) {
        weeks += `<span class="tkb-week-block" style="left:${start * DAY_W}px;`
          + `width:${(end - start) * DAY_W}px"></span>`;
      }
      if (w > 0) {
        weeks += `<span class="tkb-week-tick" style="left:${start * DAY_W}px"></span>`;
      }
    }

    return (
      `<div class="tkb-chart-head">`
      + `<div class="tkb-chart-head-title">차트</div>`
      + `<div class="tkb-chart-months" style="width:${chartW}px">${months}</div>`
      + `<div class="tkb-chart-weeks" style="width:${chartW}px">${weeks}</div>`
      + `</div>`
    );
  }

  // ---------- 행 차트 HTML(본문 그리드 + 계획/실행 바만) ----------
  // 월/주차 표시줄은 헤더에 고정되어 있으므로 행에는 남기지 않습니다.
  // dates: 정규화된 날짜 저장소, year: 차트 기준년도, status: 바 채도 판단용
  function buildChartBodyHtml(dates, year, status) {
    const rangeDays = daysInYear(year);
    const chartW = rangeDays * DAY_W;
    const leftmost = `${year}-01-01`;
    const mute = statusCode(status) === "hold" || statusCode(status) === "drop";

    // 각 월 1일 검은 세로 선(월 경계선)
    let lines = "";
    let idx = 0;
    for (let m = 0; m < 12; m += 1) {
      const days = daysInMonth(year, m);
      if (m > 0) {
        lines += `<span class="tkb-mline" style="left:${idx * DAY_W}px"></span>`;
      }
      idx += days;
    }

    // 계획/실행 바: 간트 차트 생성기와 동일한 배치 규칙
    // (미설정 = 맨 좌측 회색 파선 블록, 그 외 = 시작일~종료일 직사각형)
    const barHtml = (range) => {
      const s = dates[`${range}-s`];
      const e = dates[`${range}-e`];
      const label = range === "plan" ? "계획" : "실행";
      let left;
      let width;
      let idle = false;
      let tip;
      if (s === leftmost && e === leftmost) {
        left = 0;
        width = Math.max(MIN_BAR_W, IDLE_DAYS * DAY_W);
        idle = true;
        tip = `${label} 미설정`;
      } else {
        const si = posIndex(s, year, rangeDays);
        const ei = posIndex(e, year, rangeDays);
        left = Math.min(si * DAY_W, chartW - MIN_BAR_W);
        width = Math.min(
          Math.max((ei - si + 1) * DAY_W, MIN_BAR_W),
          chartW - left,
        );
        tip = `${label} ${s} ~ ${e}`;
      }
      const top = range === "plan"
        ? (LANE_H - BAR_H) / 2
        : LANE_H + (LANE_H - BAR_H) / 2;
      const classes = `tkb-bar tkb-bar-${range}`
        + (idle ? " is-idle" : "")
        + (!idle && mute ? " is-hold" : "");
      return `<div class="${classes}" style="left:${left}px;top:${top}px;`
        + `width:${width}px;height:${BAR_H}px" title="${escapeHtml(tip)}"></div>`;
    };

    return (
      `<div class="tkb-chart-body" style="width:${chartW}px">`
      + lines
      + `<span class="tkb-lane-line"></span>`
      + barHtml("plan")
      + barHtml("exec")
      + `</div>`
    );
  }

  // ---------- 행 HTML ----------
  // 메인 과제 행(+ 표시 옵션이 켜져 있으면 서브항목 행들)
  function buildTaskRowsHtml(task, showSubItems) {
    const taskNo = String(task.task_no ?? "");
    const year = yearOfTask(taskNo);
    const dates = normalizeDates(rowDates(task), year);
    const rows = [
      `<tr class="tkb-row tkb-row-main" data-task-no="${escapeHtml(taskNo)}">`,
      `<td class="tkb-cell-title">`
        + `<span class="tkb-subject">${escapeHtml(task.subject || "(제목 없음)")}</span>`
        + (taskNo ? `<span class="tkb-task-no">${escapeHtml(taskNo)}</span>` : "")
        + `</td>`,
      `<td class="tkb-cell-status">${buildStatusHtml(task.status)}</td>`,
      `<td class="tkb-cell-dates">${buildDatesHtml(rowDates(task))}</td>`,
      `<td class="tkb-cell-chart">${buildChartBodyHtml(dates, year, task.status)}</td>`,
      `</tr>`,
    ];
    if (showSubItems) {
      const subs = Array.isArray(task.sub_items) ? task.sub_items : [];
      subs.forEach((sub, index) => {
        const subDates = normalizeDates(rowDates(sub), year);
        const num = String(sub.item_no ?? "").trim() || String(index + 1);
        rows.push(
          `<tr class="tkb-row tkb-row-sub" data-task-no="${escapeHtml(taskNo)}">`,
          `<td class="tkb-cell-title">`
            + `<span class="tkb-sub-num">${escapeHtml(num)}.</span>`
            + `<span class="tkb-subject">${escapeHtml(sub.item_name || "")}</span>`
            + `</td>`,
          `<td class="tkb-cell-status">${buildStatusHtml(sub.item_status)}</td>`,
          `<td class="tkb-cell-dates">${buildDatesHtml(rowDates(sub))}</td>`,
          `<td class="tkb-cell-chart">${buildChartBodyHtml(subDates, year, sub.item_status)}</td>`,
          `</tr>`,
        );
      });
    }
    return rows.join("");
  }

  // 찾지 못한(또는 조회 권한 없는) task_no 행
  function buildMissingRowHtml(taskNo) {
    return (
      `<tr class="tkb-row tkb-row-missing">`
      + `<td colspan="4">task_no <span class="tkb-missing-no">${escapeHtml(taskNo)}</span>`
      + ` : 과제를 찾을 수 없거나 조회 권한이 없습니다.</td>`
      + `</tr>`
    );
  }

  // ---------- 옵션 해석 ----------
  // showSubItems 플래그: 기본값 true(표시). 문자열은 Y/N 체계로 판단합니다.
  function resolveShowSubItems(options) {
    const raw = options && typeof options === "object" ? options.showSubItems : undefined;
    if (raw === undefined || raw === null) return true;
    if (typeof raw === "string") {
      const text = raw.trim().toLowerCase();
      if (!text) return true;
      return !["n", "no", "false", "0", "off"].includes(text);
    }
    return Boolean(raw);
  }

  async function fetchKanbanRows(taskNos) {
    if (typeof window.requestJson !== "function") {
      throw new Error("common.js(requestJson)를 먼저 로드하세요.");
    }
    const params = new URLSearchParams();
    for (const taskNo of taskNos) params.append("task_no", taskNo);
    return window.requestJson(`${API_KANBAN_ROWS}?${params.toString()}`);
  }

  // 헤더(월/주차 표시줄)의 기준년도: 목록 과제 중 최다 연도.
  // 동률이면 목록상 앞쪽 연도를 씁니다. 과제가 없으면 올해를 씁니다.
  // (연도가 다른 행은 자기 task_no의 연도 축을 그대로 사용합니다.)
  function headYearOf(tasks) {
    const counts = new Map();
    let first = new Date().getFullYear();
    for (const task of tasks) {
      const year = yearOfTask(task.task_no);
      if (counts.size === 0) first = year;
      counts.set(year, (counts.get(year) || 0) + 1);
    }
    let best = first;
    let bestCount = -1;
    for (const [year, count] of counts) {
      if (count > bestCount) {
        bestCount = count;
        best = year;
      }
    }
    return best;
  }

  // ---------- 공개 함수 ----------
  // [공개] task_no 목록으로 칸반 테이블 HTML 문자열을 만듭니다.
  // taskNos: task_no 문자열 또는 그 배열(순서 유지, 중복 제거)
  // options: { showSubItems: true|false } — 서브항목 표시 여부 플래그
  window.buildKanbanTableHtml = async function buildKanbanTableHtml(taskNos, options = {}) {
    const showSubItems = resolveShowSubItems(options);
    const list = (Array.isArray(taskNos) ? taskNos : [taskNos])
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    const unique = [...new Set(list)];
    if (!unique.length) {
      return '<div class="tkb-panel"><p class="tkb-empty">표시할 task_no가 없습니다.</p></div>';
    }
    const data = await fetchKanbanRows(unique);
    const tasks = Array.isArray(data && data.items) ? data.items : [];
    const missing = Array.isArray(data && data.not_found) ? data.not_found : [];
    // 헤더에 고정할 월/주차 표시줄: 최다 연도를 기준년도 삼아 한 번만 그립니다.
    const headYear = headYearOf(tasks);
    let body = "";
    for (const task of tasks) body += buildTaskRowsHtml(task, showSubItems);
    for (const taskNo of missing) body += buildMissingRowHtml(taskNo);
    if (!body) {
      body = '<tr class="tkb-row"><td colspan="4" class="tkb-empty">조회된 과제가 없습니다.</td></tr>';
    }
    return (
      '<div class="tkb-panel">'
      + '<table class="tkb-table">'
      + "<thead><tr>"
      + '<th class="tkb-th-title">과제 제목</th>'
      + '<th class="tkb-th-status">상태</th>'
      + '<th class="tkb-th-dates">날짜정보</th>'
      + `<th class="tkb-th-chart">${buildChartHeadHtml(headYear)}</th>`
      + "</tr></thead>"
      + `<tbody>${body}</tbody>`
      + "</table>"
      + "</div>"
    );
  };

  // [공개] 칸반 테이블 HTML을 컨테이너 요소에 삽입합니다.
  // container: 대상 요소, taskNos: task_no 목록, options: 옵션(위와 동일)
  window.renderKanbanTable = async function renderKanbanTable(container, taskNos, options = {}) {
    if (!container) {
      throw new Error("삽입할 컨테이너 요소가 필요합니다.");
    }
    container.innerHTML = await window.buildKanbanTableHtml(taskNos, options);
  };
})();
