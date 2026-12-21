// 개인 과제 관리 화면(task_indi)의 간트 차트 생성기 스크립트입니다.
// 표의 행을 클릭하면(tm:row-select 이벤트) 과제 제목/상태/날짜가 세팅되고,
// 계획(파란색)·실행(붉은색) 직사각형은 양쪽 손잡이를 드래그해 날짜를 지정합니다.
// 핸들 드래그 스티키: 드래그 중 STICKY_DAYS 일 이내에 다른 핸들의 날짜가
// 있으면, 드래그 중인 핸들의 날짜가 그 날짜에 맞물려 붙습니다(툴팁에 표시).
// 차트는 기준년도를 기준으로 하루 칸을 2px 고정(원래 픽셀 사이즈)으로 그리고,
// 월 표시줄/주 눈금/일 슬릿/매월 1일 검은 선을 그립니다.
// 기준년도: 기본은 올해이며, 표에서 과제를 선택하면 선택한 과제의
// task_no 앞 4자리(년도)로 바뀝니다. (목표년도 인풋은 과제추가 모달의
// 계획년도 기본값에만 영향이고 차트 연도와는 연결되지 않습니다.)
// 차트 영역은 화면 너비 100%로 스트레치하지 않고 픽셀 크기를 유지합니다.
// 월 표시줄(컬럼 제목)만 색상으로 구분됩니다: 기준년도는 푸른색 계열,
// 차년도는 무채색 계열, 격월(짝/홀 월)로 밝기 구분 (본문 캔버스는 흰색 유지).
// 미설정 상태의 정의: 시작일과 종료일이 모두 차트 맨 좌측의 시작일(1월 1일)로
// 동일하게 세팅된 상태입니다. 손잡이를 좌측으로 끌어당기면 빈 값이 아니라
// 맨 좌측 날짜로 세팅되며, 시작일/종료일 모두 그곳으로 오면 미설정(회색) 상태입니다.
// 상태 셀렉터의 날짜 파생 상태 정의(계획/실행 세팅 여부 기준): 미설정 =
// 계획·실행 모두 미세팅(첫날=시작일=종료일), 시작전 = 계획만 세팅됨,
// 진행중 = 실행 세팅됨. 사용자가 바를 이동(또는 날짜를 입력)한 항목의
// 상태 셀렉터가 이 파생 상태를 표시하고, 되돌리기/재선택 시에는 과제
// 상태(DM)로 복귀합니다. 완료=드래그 잠금, 보류·취소=드래그 잠금+회색조.
// 초기화 캐스케이드: 항목의 계획이 초기화(첫날 복귀)되면 그 항목의 실행도
// 함께 초기화됩니다. 메인 항목의 계획이 초기화되면 서브아이템들이 전체
// (계획+실행) 초기화되고, 메인 실행이 초기화되면 서브아이템들의 실행만
// 초기화됩니다. 되돌리기는 캐스케이드하지 않습니다(저장 상태 복원).
// 좌측 정보열(과제 제목/상태/날짜선택)은 안쪽 두 경계(제목|상태, 상태|날짜선택)를
// 드래그해 폭을 조정할 수 있습니다. 컬럼 폭의 기준은 CSS(task_gantt.css)의
// grid-template-columns var() 폴백값이고, 드래그 조정은 세션 동안만 유지됩니다.
// 차트 오른쪽의 분리된 버튼 컬럼(상하 배치)에서 [+]는 클릭할 때마다
// 다음 1개월을 차트에 추가하고, [-]는 가장 마지막 추가 월을 삭제합니다.
// (추가 월 수는 localStorage에 보관, 12월을 지나 다음 해로 이어집니다.)
// 표 하단 행의 [아이템추가하기]로 서브아이템 행(과제제목/상태 셀렉터/
// 날짜선택/계획·실행 2레인 미니 차트)을 추가할 수 있습니다. 서브아이템은
// task_sub에 저장됩니다: 과제를 선택하면 task_no로 조회해 복원하고,
// [저장]을 누르면 삭제 후 재생성(정비)합니다.
// 서브아이템 차트는 주 눈금줄 없이
// 본문 그리드만 그리고, 바는 메인 행과 동일한 동그라미 손잡이 드래그를
// 지원합니다.
// 좌측 정보열: 과제제목은 세로 가운데+좌측 정렬, 상태(메인/서브아이템)는
// 항상 셀렉터로 표시되고, 서브아이템 제목은 항목번호+들여쓰기 텍스트영역입니다.
// 날짜 잠금 규칙: 상태 셀렉터에서 '완료'/'보류'/'취소'를 선택하면 날짜는
// 더이상 조정할 수 없습니다 — 날짜 셀렉터가 disabled 되고 바 드래그도
// 차단됩니다(메인/서브아이템 각각 적용, 상태를 다시 바꿔야 잠금 해제).
// 바 채도: 상태가 보류 또는 취소이면 계획/실행 바의 채도를 무채색으로 낮춥니다.
// 날짜선택 컬럼 오른쪽 끝(차트 첫날 경계)은 고정됩니다.
// [저장] 버튼: 서브아이템 제목 점검 후 서브아이템(task_sub) 정비와
// 과제 상태/날짜/진행률(task_indi)을 함께 저장합니다.
(() => {
  "use strict";

  const root = document.getElementById("tm-gantt");
  if (!root) {
    return;
  }

  // ---------- 상수(차트 기하학) ----------
  const MONTH_H = 26; // 월 표시줄 높이
  // 바(직사각형) 높이: 단일 변수는 CSS의 --tm-g-bar-h (.tm-gantt에서 정의).
  // layout()이 이 값을 읽어 레인 배치에 반영하며, 실패 시 23px로 대체합니다.
  const BAR_H_FALLBACK = 23;
  const MIN_BAR_W = 18; // 초기(최소) 폭: 날짜 하나만 지정된 때/미설정 블록
  const IDLE_DAYS = 5; // 미설정 블록 폭(일 수, 최소 MIN_BAR_W)
  const DAY_W = 2; // 하루 칸 폭(px): 원래 픽셀 사이즈 고정(화면 스트레치 안 함)
  // 스티키(맞물림) 범위(일): 핸들을 드래그할 때 이 일수 이내에 다른 핸들의
  // 날짜가 있으면, 드래그 중인 핸들의 날짜가 그 핸들의 날짜에 맞물려 붙습니다.
  const STICKY_DAYS = 2;

  // [+] 버튼으로 추가되는 월 수(12개월 기본 + 추가분, localStorage 보관)
  const EXTRA_MONTHS_KEY = "tm-gantt-extra-months";
  const MAX_EXTRA_MONTHS = 24; // 추가 한도(최대 2년 추가)

  function loadExtraMonths() {
    let n = 0;
    try {
      n = Number.parseInt(window.localStorage.getItem(EXTRA_MONTHS_KEY) || "0", 10);
    } catch (error) {
      n = 0;
    }
    return Number.isFinite(n) ? Math.min(Math.max(n, 0), MAX_EXTRA_MONTHS) : 0;
  }

  function saveExtraMonths() {
    try {
      window.localStorage.setItem(EXTRA_MONTHS_KEY, String(extraMonths));
    } catch (error) {
      // 저장 실패 시에도 이번 세션 안에서는 유지됩니다.
    }
  }

  // 차트 기하학: layout()이 매번 계산합니다.
  // - 바(드래그) 영역 높이(bodyH)는 좌측 정보열 본문 높이(예: 70px)를 따라갑니다.
  //   메인 차트는 주 눈금줄(weekH)을 이 높이 위에 덧붙여 그립니다 — 눈금줄이
  //   본문 높이에 포함되지 않아 메인/서브 차트의 바 영역이 같은 크기입니다.
  // - 하루 칸 폭은 DAY_W(2px)로 고정되어 차트 너비도 픽셀 단위로 유지됩니다.
  let dayW = DAY_W; // 하루 칸 폭(px)
  let chartW = 0; // 차트 너비
  let chartH = 76; // 메인 차트 캔버스 전체 높이(주 눈금줄 + 본문)
  let bodyH = 70; // 바(드래그) 영역 높이: 좌측 정보열 본문 높이와 동일
  let weekH = 14; // 주(7일) 눈금줄 높이
  let bodyPad = 4; // 차트 본문 아래쪽 여백
  let padTop = 0; // 눈금줄과 바 사이 여백: 삭제됨(바가 눈금줄에 바로 이어짐)
  let laneH = 24; // 계획/실행 레인 높이
  let barH = 18; // 직사각형 높이
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  // 월 색상 scheme: 월 표시줄(컬럼 제목)에만 적용됩니다.
  // 차트 기준년도는 푸른색 계열, 차년도는 무채색 계열로 칠하고,
  // 그 이후 연도는 나머지 계열을 순환합니다. 같은 해 안에서는
  // 격월(짝/홀 월)로 색이 구분되도록 밝은색/진한색 쌍을 씁니다.
  const YEAR_TONES = [
    ["#e8f1fb", "#d8e7f6"], // 기준년도: 푸른색 계열
    ["#f0f1f2", "#e2e4e6"], // 차년도: 무채색 계열
    ["#eef6ee", "#e0efe0"], // 초록 계열
    ["#fcf4e8", "#f7e8d2"], // 호박 계열
    ["#f4eefa", "#e9def4"], // 보라 계열
  ];

  // (연도, 월)의 격월 색: mo 짝수=밝은색, 홀수=진한색
  function monthTone(y, mo) {
    // 기준년도 오프셋: 0=기준년도(푸른색), 1=차년도(무채색), 이후=나머지 계열 순환
    const offset = y - year;
    let idx;
    if (offset <= 0) idx = 0;
    else if (offset === 1) idx = 1;
    else idx = 2 + ((offset - 2) % 3);
    return YEAR_TONES[idx][mo % 2];
  }

  const API_INDI = "/task_manager/api/task_indi";

  // ---------- DOM 참조 ----------
  const main = document.getElementById("tm-gantt-main");
  const scrollWrap = root.querySelector(".tm-gantt-scroll");
  const leftEl = root.querySelector(".tm-gantt-left");
  const leftBodyEl = root.querySelector(".tm-gantt-left-body");
  const chartEl = document.getElementById("tm-gantt-chart");
  const monthsBar = document.getElementById("tm-gantt-months");
  const canvas = document.getElementById("tm-gantt-canvas");
  const ctx = canvas.getContext("2d");
  const subjectBox = document.getElementById("tm-gantt-subject");
  const statusSelect = document.getElementById("tm-g-status-select"); // 메인 상태 셀렉터
  const stateBox = document.getElementById("tm-gantt-state");
  const saveButton = document.getElementById("tm-gantt-save");
  const resetButton = document.getElementById("tm-gantt-reset");
  const tooltip = document.getElementById("tm-g-tooltip");
  const dateInputs = {
    "plan-s": document.getElementById("tm-g-date-plan-s"),
    "plan-e": document.getElementById("tm-g-date-plan-e"),
    "exec-s": document.getElementById("tm-g-date-result-s"),
    "exec-e": document.getElementById("tm-g-date-result-e"),
  };
  const dateTexts = {
    "plan-s": root.querySelector('[data-for="plan-s"]'),
    "plan-e": root.querySelector('[data-for="plan-e"]'),
    "exec-s": root.querySelector('[data-for="exec-s"]'),
    "exec-e": root.querySelector('[data-for="exec-e"]'),
  };
  const bars = {
    plan: document.getElementById("tm-g-bar-plan"),
    exec: document.getElementById("tm-g-bar-exec"),
  };

  // ---------- 상태 ----------
  const userId = document.body.dataset.userId || "";
  const isAdmin = (document.body.dataset.userLevel || "") !== "general"
    && (document.body.dataset.userLevel || "") !== "";

  let year = new Date().getFullYear(); // 차트 기준년도: 기본 올해, 과제 선택 시 task_no 앞 4자리(년도)로 변경
  let extraMonths = loadExtraMonths(); // [+] 버튼으로 추가된 월 수
  let rangeDays = 365; // 차트 범위 전체 일수(기본 해 + 추가 월 포함)
  let currentRow = null; // 차트에 세팅된 행(item)
  let canEdit = false; // 현재 행을 수정할 권한 여부
  // 현재 날짜 상태: 항상 실제 날짜 값을 가집니다.
  // 미설정 = 시작일/종료일이 모두 맨 좌측 날짜(leftmostDate)와 같은 상태.
  const dates = { "plan-s": "", "plan-e": "", "exec-s": "", "exec-e": "" };
  let loadedDates = { "plan-s": "", "plan-e": "", "exec-s": "", "exec-e": "" };
  let drag = null; // 드래그 중 정보

  // ---------- 날짜 유틸 ----------
  function daysInMonth(y, m) {
    return (Date.UTC(y, m + 1, 1) - Date.UTC(y, m, 1)) / 86400000;
  }

  // 차트 월 수: 기본 12개월 + [+] 버튼 추가분
  function monthCount() {
    return 12 + extraMonths;
  }

  // m번째 월의 실제 연도/월(추가분은 다음 해로 이어집니다)
  function monthOfYearMonth(m) {
    return { y: year + Math.floor(m / 12), m: m % 12 };
  }

  // 차트 범위 전체 일수(기본 해 + 추가 월).
  function rangeDaysCount() {
    let days = 0;
    for (let m = 0; m < monthCount(); m += 1) {
      const { y, m: mo } = monthOfYearMonth(m);
      days += daysInMonth(y, mo);
    }
    return days;
  }

  function parseDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    if (m < 1 || m > 12 || d < 1) return null;
    if (d > daysInMonth(y, m - 1)) return null;
    return Date.UTC(y, m - 1, d);
  }

  function idxToDate(idx) {
    const d = new Date(Date.UTC(year, 0, 1 + idx));
    return d.toISOString().slice(0, 10);
  }

  function clampIdx(idx) {
    return Math.min(Math.max(0, idx), rangeDays - 1);
  }

  // 차트 맨 좌측 날짜(기준년도 1월 1일)입니다.
  // 미설정 상태는 시작일/종료일이 모두 이 값과 같은 것으로 정의합니다.
  function leftmostDate() {
    return `${year}-01-01`;
  }

  // ---------- 날짜 파생 상태(미설정/시작전/진행중) ----------
  // 정의(사용자 확정):
  // 각 구간(계획/실행)의 "세팅" 판정: 시작일·종료일이 모두 차트 맨 좌측
  // 첫날(초기값)이 아니면 세팅됨.
  // (시작일이 초기값이라도 종료일이 초기값이 아니면 세팅 상태이고,
  //  시작일이 초기값이 아니면서 시작일=종료일이어도 세팅 상태입니다.)
  // - 미설정: 계획·실행 모두 세팅 안 됨(첫날=시작일=종료일).
  // - 시작전: 계획은 세팅됨(시작일!=종료일), 실행은 아직 세팅 안 됨.
  // - 진행중: 실행이 세팅됨(실행 시작됨).
  // 완료/보류/취소는 상태 셀렉터의 명시적 선택입니다:
  // - 완료: 계획/실행 드래그 불가(바 색은 유지).
  // - 보류·취소: 계획/실행 드래그 불가 + 바 회색조(is-hold).
  // 사용자가 바를 이동(또는 날짜를 입력)한 항목의 상태 셀렉터가 이
  // 파생 상태를 표시합니다.
  function isRangeSet(store, range) {
    const initial = leftmostDate();
    return !(
      store[`${range}-s`] === initial
      && store[`${range}-e`] === initial
    );
  }

  // store: 메인 행(dates) 또는 서브아이템(item.dates) 날짜 저장소.
  function deriveDateStatus(store) {
    if (isRangeSet(store, "exec")) return "진행중";
    if (isRangeSet(store, "plan")) return "시작전";
    return "미설정";
  }

  // ---------- 초기화(첫날 복귀) 캐스케이드 ----------
  // 정의(사용자 확정):
  // - 어떤 항목의 계획이 초기화(시작일·종료일이 모두 첫날, 미설정 상태)되면
  //   그 항목의 실행 날짜도 함께 초기화됩니다(→ 미설정 상태).
  // - 메인 항목의 계획이 초기화되면 모든 서브아이템이 전체 초기화
  //   (계획+실행)됩니다.
  // - 메인 항목의 실행이 초기화되면 모든 서브아이템의 실행만 초기화됩니다.
  // (서브아이템의 초기화는 메인/다른 서브아이템으로 퍼지지 않습니다.)
  // 되돌리기(저장 상태 복원)나 행 재선택(저장 상태 로드)은 캐스케이드를
  // 발생시키지 않습니다.
  // 초기화된 서브아이템은 잠금(완료/보류/취소)이 아닌 경우에만 파생 상태
  // 표시(statusDerived)로 전환합니다 — 잠금 항목의 상태 셀렉터는 보존합니다.
  function resetRange(store, range) {
    const initial = leftmostDate();
    const sKey = `${range}-s`;
    const eKey = `${range}-e`;
    if (store[sKey] === initial && store[eKey] === initial) return false;
    store[sKey] = initial;
    store[eKey] = initial;
    return true;
  }

  // store: 변경이 일어난 날짜 저장소(메인 dates 또는 서브아이템 item.dates).
  // item: 변경 대상이 서브아이템이면 전달(메인은 null).
  // 실제로 초기화된 날짜가 있으면 true(서브아이템 행 새로고침 판단용).
  function cascadeDateReset(store, item) {
    const planReset = !isRangeSet(store, "plan");
    const execReset = !isRangeSet(store, "exec");
    if (!planReset && !execReset) return false;
    let changed = false;
    const resetSub = (sub, ranges) => {
      for (const range of ranges) {
        if (resetRange(sub.dates, range)) {
          changed = true;
          // 잠금(완료/보류/취소)이 아닌 항목만 파생 상태 표시로 전환합니다.
          if (dateLockStatus(subStatusSelects.get(String(sub.id))) === null) {
            sub.statusDerived = true;
          }
        }
      }
    };
    if (planReset) {
      // 계획 초기화 → 같은 항목의 실행도 함께 초기화
      if (resetRange(store, "exec")) changed = true;
      if (!item) {
        // 메인 계획 초기화 → 모든 서브아이템 전체 초기화(계획+실행)
        for (const sub of subItems) resetSub(sub, ["plan", "exec"]);
      }
    }
    if (execReset && !item) {
      // 메인 실행 초기화 → 모든 서브아이템의 실행만 초기화
      for (const sub of subItems) resetSub(sub, ["exec"]);
    }
    return changed;
  }

  // 캐스케이드 후 서브아이템 행 전체 새로고침(바 + 날짜 셀 + 파생 상태).
  function refreshSubRowsAfterCascade() {
    for (const sub of subItems) {
      refreshSubRow(sub);
      applySubStatusDerived(sub);
    }
  }

  // 셀렉터에 파생 상태 라벨을 선택 상태로 반영합니다: 같은 라벨 옵션이
  // 있으면 그 옵션을 선택하고, 목록에 없으면 옵션을 추가하고 선택합니다.
  function applyStatusOption(select, label) {
    if (!select) return;
    let target = null;
    for (const option of select.options) {
      if (option.textContent === label) {
        target = option;
        break;
      }
    }
    if (!target) {
      target = document.createElement("option");
      target.value = label;
      target.textContent = label;
      select.prepend(target);
    }
    select.value = target.value;
  }

  // 날짜 조정을 잠그는 상태: 완료(comp), 보류(hold), 취소(drop).
  // 선택하면 날짜 셀렉터가 disabled 되고 바 드래그도 차단됩니다.
  // 또한 상태가 보류 또는 취소이면 바 채도를 무채색으로 낮춥니다
  // (is-hold 클래스). 완료는 잠금만 되고 바 색은 유지됩니다.
  // 상태 값은 코드(comp/hold/drop) 또는 라벨('완료'/'보류'/'취소')로 오고,
  // 파생 상태 옵션은 value=라벨로 추가되므로 선택 요소의 값/라벨을 함께
  // 확인합니다.
  const DATE_LOCK_LABELS = { comp: "완료", hold: "보류", drop: "취소" };

  // 바 채도를 무채색으로 낮추는 상태: 보류(hold), 취소(drop).
  function isBarMuteStatus(select) {
    const label = dateLockStatus(select);
    return label === "보류" || label === "취소";
  }

  // 셀렉터의 현재 선택이 날짜 잠금 상태이면 그 라벨('완료'/'보류'/'취소')을,
  // 잠금 상태가 아니면 null을 반환합니다.
  function dateLockStatus(select) {
    if (!select) return null;
    const value = String(select.value || "");
    for (const [code, label] of Object.entries(DATE_LOCK_LABELS)) {
      if (value === code || value === label) return label;
    }
    const option = select.selectedOptions && select.selectedOptions[0];
    const text = option ? String(option.textContent || "").trim() : "";
    for (const label of Object.values(DATE_LOCK_LABELS)) {
      if (text === label) return label;
    }
    return null;
  }

  // 날짜 문자열을 차트 일 인덱스로 변환합니다.
  // 차트 범위(추가 월 포함) 밖이면 가장자리에 고정(표시는 클램프, 값은 보존)합니다.
  function posIndex(value) {
    const ms = parseDate(value);
    if (ms === null) return null;
    return clampIdx(Math.round((ms - Date.UTC(year, 0, 1)) / 86400000));
  }

  function shiftDate(value, delta) {
    const idx = posIndex(value);
    if (idx === null) return leftmostDate();
    return idxToDate(clampIdx(idx + delta));
  }

  // 시작일/종료일 순서를 맞춥니다: 시작이 종료보다 늦으면 종료를 당기고,
  // 종료보다 이르면 시작을 당깁니다. 날짜는 항상 실제 값만 가집니다.
  // store: 메인 행(dates) 또는 서브아이템(item.dates) 저장소.
  function applyOrder(store, key, value) {
    store[key] = value;
    if (!value) return;
    const pair = key.endsWith("-s")
      ? key.slice(0, -2) + "-e"
      : key.slice(0, -2) + "-s";
    if (key.endsWith("-s") && store[pair] && store[pair] < value) {
      store[pair] = value;
    }
    if (key.endsWith("-e") && store[pair] && store[pair] > value) {
      store[pair] = value;
    }
  }

  function isDirty() {
    return JSON.stringify(dates) !== JSON.stringify(loadedDates);
  }

  // ---------- 차트 그리기(캔버스) ----------
  // 바 높이 변수(--tm-g-bar-h)를 CSS에서 읽어옵니다.
  function barHeightVar() {
    const raw = window.getComputedStyle(root).getPropertyValue("--tm-g-bar-h");
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && value > 0 ? value : BAR_H_FALLBACK;
  }

  // 차트 기하학을 계산합니다.
  // - 바(드래그) 영역 높이: 좌측 정보열 본문 높이(70px 등)를 그대로 따라갑니다.
  //   메인 차트는 주 눈금줄 높이를 본문 위에 더해(캔버스 전체 = weekH + bodyH)
  //   눈금줄 아래부터 본문 높이만큼 그립니다 — 서브 차트(눈금줄 없음)의 바
  //   영역과 메인 차트의 바 영역이 같은 크기(70px)가 됩니다.
  // - 너비: 하루 DAY_W(2px) 고정 → 차트 너비도 원래 픽셀 사이즈를 유지합니다.
  //   좁은 화면에서는 가로 스크롤로 보완합니다.
  function layout() {
    bodyH = Math.max(40, leftBodyEl.offsetHeight);
    // 주 눈금줄 높이: 중앙 점선 삭제 + 하단 1px 추가 삭제로 더 얇게 줄입니다.
    weekH = Math.max(6, Math.min(16, Math.round(bodyH * 0.1) - 1));
    bodyPad = 0; // 아래쪽 여백
    padTop = 0; // 눈금줄 하단과 바 사이 여백: 빨간색 표시 부위 삭제
    // 레인 높이: 본문 높이(bodyH)를 2등분합니다.
    // (주 눈금줄은 본문 밖에 있으므로 본문 높이에서 차감하지 않습니다.)
    laneH = Math.max(16, Math.floor((bodyH - padTop - bodyPad) / 2));
    barH = Math.min(barHeightVar(), Math.max(12, laneH - 2)); // 바 높이: --tm-g-bar-h 변수(레인 과소일 때만 축소)
    dayW = DAY_W; // 하루 칸 폭 고정(원래 픽셀 사이즈)
    rangeDays = rangeDaysCount(); // 기본 해 + [+] 추가 월의 전체 일수
    chartW = dayW * rangeDays;
    chartH = weekH + bodyH; // 메인 캔버스 전체 높이: 주 눈금줄 + 본문
    buildMonths();
    drawChart();
    renderBars();
    renderSubCharts(); // 서브아이템 행의 미니 차트도 같은 규모로 다시 그림
    updateToolButtons();
  }

  function buildMonths() {
    monthsBar.replaceChildren();
    monthsBar.style.width = `${chartW}px`;
    for (let m = 0; m < monthCount(); m += 1) {
      const { y, m: mo } = monthOfYearMonth(m);
      const cell = document.createElement("div");
      cell.className = "tm-g-month";
      cell.style.width = `${daysInMonth(y, mo) * dayW}px`;
      cell.style.background = monthTone(y, mo); // 격월+연도 톤
      cell.textContent = `${MONTHS[mo]} ${mo==0?y:''}`;
      monthsBar.append(cell);
    }
  }

  // 주 눈금줄(월요일 시작 주, 월~일): 메인 차트와 서브아이템 미니 차트가
  // 같은 코드를 공유합니다.
  function paintWeekRuler(c) {
    // 달력과 동일한 월요일 시작 주(월~일) 기준
    // 번갈아 채운 블록 + 월요일 눈금. 1월 1일이 주 중간이면
    // 첫 블록은 부분 주(1월 1일~첫 일요일)로 표시됩니다.
    const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay(); // 0=일..6=토
    const weekStarts = [0];
    for (let d = (8 - jan1Dow) % 7; d < rangeDays; d += 7) {
      if (d > 0) weekStarts.push(d); // 월요일 경계(1월 1일이 월요일이면 0은 중복 제외)
    }
    for (let w = 0; w < weekStarts.length; w += 1) {
      const start = weekStarts[w];
      const end = w + 1 < weekStarts.length ? weekStarts[w + 1] : rangeDays;
      if (w % 2 === 0) {
        c.fillStyle = "#cfe2f3";
        c.fillRect(start * dayW, 0, (end - start) * dayW, weekH);
      }
    }
    c.strokeStyle = "#39648f";
    c.lineWidth = 1;
    // 세로 눈금은 눈금줄 끝까지(weekH) 그어 아래 본문 라인(슬릿/월 경계선)과
    // 이어지도록 연결합니다.
    const tickH = weekH;
    for (let w = 1; w < weekStarts.length; w += 1) {
      const d = weekStarts[w];
      c.beginPath();
      c.moveTo(d * dayW + 0.5, 0);
      c.lineTo(d * dayW + 0.5, tickH);
      c.stroke();
    }
  }

  // 차트 본문 그리드(하루 슬릿/레인 구분선/월 1일 검은 선): 공용.
  // topY: 본문 시작 세로 위치 — 메인 차트는 주 눈금줄 아래(weekH),
  // 서브아이템 차트는 주 눈금줄 없이 본문 최상단(0)부터 그립니다.
  // 본문은 topY부터 bodyH(바 영역 높이)만큼 그립니다.
  function paintBodyGrid(c, topY) {
    const bottomY = topY + bodyH; // 본문 끝: 시작 위치 + 바 영역 높이
    // 1) 본문: 하루 슬릿
    c.strokeStyle = "#e8edf3";
    for (let d = 0; d < rangeDays; d += 1) {
      c.beginPath();
      c.moveTo(d * dayW + 0.5, topY);
      c.lineTo(d * dayW + 0.5, bottomY);
      c.stroke();
    }

    // 2) 레인 구분선
    c.strokeStyle = "#d8dada";
    for (const y of [topY + padTop + laneH, bottomY - bodyPad]) {
      c.beginPath();
      c.moveTo(0, y + 0.5);
      c.lineTo(chartW, y + 0.5);
      c.stroke();
    }

    // 3) 각 월 1일 검은 세로 선(추가 월 포함)
    let idx = 0;
    c.strokeStyle = "#1d1d1d";
    for (let m = 0; m < monthCount(); m += 1) {
      c.beginPath();
      c.moveTo(idx * dayW + 0.5, topY);
      c.lineTo(idx * dayW + 0.5, bottomY);
      c.stroke();
      const { y, m: mo } = monthOfYearMonth(m);
      idx += daysInMonth(y, mo);
    }
  }

  function drawChart() {
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${chartW}px`;
    canvas.style.height = `${chartH}px`;
    canvas.width = Math.round(chartW * dpr);
    canvas.height = Math.round((chartH) * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, chartW, chartH);

    paintWeekRuler(ctx);
    paintBodyGrid(ctx, weekH);
  }

  function setYear(nextYear) {
    const oldLeft = leftmostDate();
    year = nextYear;
    // 미설정(이전 연도 맨 좌측)으로 두었던 값은 새 연도의 맨 좌측으로 옮깁니다.
    const newLeft = leftmostDate();
    for (const key of Object.keys(dates)) {
      if (dates[key] === oldLeft) dates[key] = newLeft;
      if (loadedDates[key] === oldLeft) loadedDates[key] = newLeft;
    }
    // 서브아이템 날짜도 같은 규칙(미설정 -> 새 연도 맨 좌측)을 따릅니다.
    for (const it of subItems) {
      for (const key of Object.keys(it.dates)) {
        if (it.dates[key] === oldLeft) it.dates[key] = newLeft;
      }
    }
    layout();
  }

  // 과제번호(task_no)에서 년도(앞 4자리)를 추출합니다.
  // task_no는 계획년도(4자리)+생성일자+담당자id+일련번호3자리 조립값이며,
  // 앞 4자리가 차트 기준년도입니다. 앞 4자리를 년도로 해석할 수 없으면
  // null을 반환합니다(이때는 현재 기준년도를 유지합니다).
  function taskNoYear(taskNo) {
    const match = /^(\d{4})/.exec(String(taskNo ?? "").trim());
    if (!match) return null;
    const value = Number.parseInt(match[1], 10);
    return Number.isFinite(value) && value >= 1900 ? value : null;
  }

  // ---------- 직사각형(바) 배치 ----------
  // 좌표는 .tm-gantt-main(스크롤 내용) 기준입니다.
  function metrics() {
    const mainRect = main.getBoundingClientRect();
    const chartRect = chartEl.getBoundingClientRect();
    return {
      plotLeft: chartRect.left - mainRect.left,
    };
  }

  // 한 레인의 직사각형 위치/폭을 계산합니다.
  // 날짜가 없으면 미선택 상태로 맨 좌측 날짜(1월 1일) 자리에 배치됩니다.
  function barPlacement(range, m) {
    const s = dates[`${range}-s`];
    const e = dates[`${range}-e`];
    // 미설정: 시작일/종료일이 모두 맨 좌측 날짜와 같은 상태
    if (s === leftmostDate() && e === leftmostDate()) {
      const w = Math.max(MIN_BAR_W, Math.round(dayW * IDLE_DAYS));
      return { x: m.plotLeft, w, parked: true };
    }
    const si = posIndex(s);
    const ei = posIndex(e);
    let x;
    let w;
    if (si !== null && ei !== null) {
      x = m.plotLeft + si * dayW;
      w = Math.max((ei - si + 1) * dayW, MIN_BAR_W);
    } else if (si !== null) {
      // 시작일만 지정: 시작일 자리에서 최소 폭 표시
      x = m.plotLeft + si * dayW;
      w = MIN_BAR_W;
    } else {
      // 종료일만 지정: 종료일 자리에서 최소 폭 표시
      x = m.plotLeft + (ei + 1) * dayW - MIN_BAR_W;
      w = MIN_BAR_W;
    }
    // 차트 왼쪽을 넘어서 인디게이터 쪽으로 삐져나가지 않게 자릅니다.
    x = Math.max(x, m.plotLeft);
    return { x, w, parked: false };
  }

  // 메인 바 채도 상태: 보류/취소이면 계획/실행 바의 채도를 무채색으로
  // 낮춥니다(is-hold 클래스 — CSS가 회색 단조 무늬로 덮어씁니다).
  function updateBarMuteState() {
    const muted = isBarMuteStatus(statusSelect);
    for (const range of ["plan", "exec"]) {
      bars[range].classList.toggle("is-hold", muted);
    }
  }

  function renderBars() {
    const m = metrics();
    const laneYs = {
      plan: MONTH_H + weekH + padTop + (laneH - barH) / 2,
      exec: MONTH_H + weekH + padTop + laneH + (laneH - barH) / 2,
    };
    for (const range of ["plan", "exec"]) {
      const rect = barPlacement(range, m);
      const bar = bars[range];
      bar.style.height = `${barH}px`;
      bar.style.left = `${rect.x}px`;
      bar.style.width = `${rect.w}px`;
      bar.style.top = `${laneYs[range]}px`;
      // 미선택(왼쪽 끝 주차) 상태는 회색 스타일로 구분합니다.
      bar.classList.toggle("is-idle", rect.parked);
    }
    updateBarMuteState(); // 보류/취소 상태면 바 채도를 무채색으로 낮춥니다.
  }

  // ---------- 날짜 선택기(인풋+표시 문구) ----------
  function syncDateInputs() {
    for (const key of Object.keys(dateInputs)) {
      const input = dateInputs[key];
      const text = dateTexts[key];
      if (input) input.value = dates[key] || "";
      if (text) text.textContent = dates[key] || "-";
    }
  }

  // ---------- 저장/되돌리기 UI ----------
  // 버튼은 항상 보고, 활성(disabled/enabled)만 제어합니다.
  // 활성 조건: 저장 안 한 변경(메인 날짜/서브아이템)이 있거나, 기존
  // 서브아이템이 불러와진 경우(서브아이템 존재)에는 항상 켭니다.
  function updateDirtyUI() {
    const locked = !currentRow || !canEdit;
    // 완료/보류/취소 상태이면 날짜 조정 잠금: 날짜 셀렉터를 비활성화합니다.
    // (상태 셀렉터 자체는 활성 유지 — 잠금 상태에서 다른 상태로 되돌려야 함)
    const lockLabel = dateLockStatus(statusSelect);
    const dateLocked = locked || lockLabel !== null;
    main.classList.toggle("tm-g-locked", locked);
    for (const input of Object.values(dateInputs)) {
      if (input) input.disabled = dateLocked;
    }
    if (statusSelect) statusSelect.disabled = locked;
    updateSubItemLock(); // 서브아이템 행 입력도 같은 잠금 규칙을 따릅니다.
    // 저장/되돌리기 활성 조건:
    //  - 저장 안 한 변경(메인 날짜/서브아이템)이 있으면 활성화
    //  - 기존 서브아이템이 불러와진 경우(서브아이템 존재)에는 항상 활성화
    //    (변경이 없어도 켜 둠 — 불러온 항목을 전부 지워도 저장은 가능해야 함)
    const actionable = Boolean(
      currentRow
      && canEdit
      && (isDirty() || isSubDirty() || subItems.length > 0),
    );
    saveButton.disabled = !actionable || saveButton.dataset.saving === "1";
    resetButton.disabled = !actionable || saveButton.dataset.saving === "1";
    if (!currentRow) {
      stateBox.textContent = "표에서 과제를 클릭해 선택하면 차트 생성기에 세팅됩니다.";
    } else {
      stateBox.textContent = `${currentRow.task_no || ""} ${currentRow.subject || ""}`
        + (!canEdit
          ? " - 조회 전용(수정 권한 없음)"
          : lockLabel
            ? ` - 상태가 '${lockLabel}'입니다. 날짜는 더이상 조정할 수 없습니다.`
            : " - 손잡이를 드래그해 날짜를 지정하세요. 시작일·종료일을 맨 좌측(첫날)으로 맞추면 미설정 상태입니다.");
    }
  }

  function refreshAll(scrollToSelection) {
    renderBars();
    syncDateInputs();
    updateDirtyUI();
    if (scrollToSelection) scrollToSelection();
  }

  // 선택된 과제의 첫 지정 날짜가 차트 안에 보이도록 가로 스크롤을 맞춥니다.
  function scrollToSelection() {
    const m = metrics();
    let target = null;
    for (const range of ["plan", "exec"]) {
      const rect = barPlacement(range, m);
      if (rect.parked) continue;
      target = target === null ? rect.x : Math.min(target, rect.x);
    }
    if (target === null) return;
    scrollWrap.scrollLeft = Math.max(0, target - 140);
  }

  // ---------- 행 선택(표 -> 차트) ----------
  // 저장된 날짜가 없거나 잘못되면 맨 좌측 날짜(미설정)로 세팅합니다.
  function normalizeDate(value) {
    const raw = String(value ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw.startsWith("0000")) {
      return leftmostDate();
    }
    return parseDate(raw) === null ? leftmostDate() : raw;
  }

  function loadDatesFromRow(item) {
    dates["plan-s"] = normalizeDate(item.target_sDate);
    dates["plan-e"] = normalizeDate(item.target_eDate);
    dates["exec-s"] = normalizeDate(item.result_sDate);
    dates["exec-e"] = normalizeDate(item.result_eDate);
    // 시작/종료가 어긋나게 저장된 경우는 종료일을 시작일에 맞춰 일관되게 맞춥니다.
    if (dates["plan-e"] < dates["plan-s"]) dates["plan-e"] = dates["plan-s"];
    if (dates["exec-e"] < dates["exec-s"]) dates["exec-e"] = dates["exec-s"];
  }

  function clearGantt() {
    currentRow = null;
    canEdit = false;
    for (const key of Object.keys(dates)) {
      dates[key] = leftmostDate();
      loadedDates[key] = leftmostDate();
    }
    subjectBox.textContent = "-";
    subjectBox.title = "";
    mainStatusDerived = false;
    fillMainStatusSelect(); // 과제 미선택: 빈 셀렉터 표시
    subItems = []; // 선택 해제: 서브아이템 행도 함께 정리
    loadedSubSnapshot = "[]";
    renderSubItems();
    refreshAll(false);
  }

  document.addEventListener("tm:row-select", (event) => {
    const detail = event.detail;
    // 저장하지 않은 변경(메인 날짜/서브아이템)이 있으면 행을 바꿀 때 확인을 받습니다.
    if (
      detail && detail.item
      && currentRow && detail.item.row_id !== currentRow.row_id
      && (isDirty() || isSubDirty())
    ) {
      const ok = window.confirm(
        "저장하지 않은 변경 사항이 있습니다.\n선택을 바꾸면 변경 내용(날짜/서브아이템)이 폐기됩니다. 계속할까요?",
      );
      if (!ok) {
        event.preventDefault();
        return;
      }
    }
    if (!detail || !detail.item) {
      clearGantt();
      return;
    }
    currentRow = detail.item;
    canEdit = isAdmin || String(detail.item.owner || "") === userId;
    subjectBox.textContent = detail.item.subject || "-";
    subjectBox.title = detail.item.subject || "";
    mainStatusDerived = false; // 재선택: 상태 셀렉터는 과제 상태(DM)부터
    fillMainStatusSelect(); // 상태 셀렉터: 현재 과제 상태를 선택 상태로 표시
    // 차트 기준년도: 선택한 과제의 task_no 앞 4자리(년도)를 사용합니다.
    // (날짜 정규화/미설정 초기값이 새 해의 첫날을 기준으로 잡히도록
    //  날짜 로드보다 먼저 연도를 맞춥니다.)
    const taskYear = taskNoYear(detail.item.task_no);
    if (taskYear !== null) setYear(taskYear);
    loadDatesFromRow(detail.item);
    loadedDates = { ...dates };
    // 서브아이템: task_sub에서 task_no 기준으로 불러와 복원합니다.
    loadSubItemsFromServer(detail.item);
    refreshAll(true);
  });

  // (차트 기준년도는 목표년도와 연결되지 않습니다: 표에서 과제를 선택하면
  //  선택한 과제의 task_no 앞 4자리(년도)로 차트가 다시 그려집니다.)

  // ---------- 드래그(손잡이/본체) ----------
  // 메인 행의 바와 서브아이템 행의 바(data-subid) 모두 같은 드래그 로직을
  // 씁니다. 서브아이템 바는 해당 서브아이템의 날짜 저장소와 자기 차트 셀을
  // 기준으로 동작합니다.

  // 핸들 날짜 키(메인/서브아이템 저장소가 같은 키를 씁니다).
  const STICKY_KEYS = ["plan-s", "plan-e", "exec-s", "exec-e"];

  // 스티키(맞물림) 대상 날짜: 드래그 중인 핸들을 제외한 같은 패널의 다른
  // 모든 핸들(메인 4개 + 서브아이템 행의 핸들)의 날짜 중, 후보 날짜와
  // STICKY_DAYS 일 이내인 가장 가까운 날짜를 반환합니다. 없으면 null.
  // 미설정(맨 좌측) 날짜는 맞물림 대상에서 제외합니다(좌측 미설정 영역은
  // 드래그 로직이 별도로 처리합니다).
  function findStickyDate(store, key, candidate) {
    const candidateIdx = posIndex(candidate);
    if (candidateIdx === null) return null;
    const leftmost = leftmostDate();
    let best = null;
    let bestGap = STICKY_DAYS + 1;
    const consider = (ownerStore, ownerKey) => {
      if (ownerStore === store && ownerKey === key) return; // 드래그 중인 핸들 자신
      const value = ownerStore[ownerKey];
      if (!value || value === leftmost) return;
      const idx = posIndex(value);
      if (idx === null) return;
      const gap = Math.abs(idx - candidateIdx);
      if (gap <= STICKY_DAYS && gap < bestGap) {
        bestGap = gap;
        best = value;
      }
    };
    for (const stickyKey of STICKY_KEYS) consider(dates, stickyKey);
    for (const item of subItems) {
      for (const stickyKey of STICKY_KEYS) consider(item.dates, stickyKey);
    }
    return best;
  }

  main.addEventListener("pointerdown", (event) => {
    if (!currentRow || !canEdit) return;
    const bar = event.target.closest(".tm-g-bar");
    if (!bar) return;
    const range = bar.dataset.range;
    const handle = event.target.closest(".tm-g-handle");
    const edge = handle ? handle.dataset.edge : "move";
    let item = null; // 서브아이템 바면 해당 항목
    let plotLeft = chartEl.getBoundingClientRect().left; // 드래그 시작 시점 뷰포트 좌표
    if (bar.dataset.subid) {
      item = subItems.find((entry) => String(entry.id) === bar.dataset.subid) || null;
      if (!item) return;
      // 서브아이템 상태가 완료/보류/취소면 날짜 드래그 잠금
      if (dateLockStatus(subStatusSelects.get(String(item.id)))) return;
      const chartCell = bar.closest(".tm-g-sub-chart");
      if (!chartCell) return;
      plotLeft = chartCell.getBoundingClientRect().left;
    } else if (dateLockStatus(statusSelect)) {
      // 메인 상태가 완료/보류/취소면 날짜 드래그 잠금
      return;
    }
    const store = item ? item.dates : dates;
    drag = {
      range,
      edge,
      item,
      startX: event.clientX,
      plotLeft,
      orig: { s: store[`${range}-s`], e: store[`${range}-e`] },
    };
    event.preventDefault();
  });

  function showTooltip(event, text) {
    tooltip.hidden = false;
    tooltip.textContent = text;
    tooltip.style.left = `${event.clientX + 14}px`;
    tooltip.style.top = `${event.clientY + 18}px`;
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  // 드래그 중/끝난 뒤 갱신: 서브아이템 바면 해당 행만, 메인 바면 전체 갱신.
  // 날짜를 이동시킨 시점부터 상태 셀렉터가 날짜 파생 상태를 표시합니다.
  function refreshAfterDateChange() {
    if (drag && drag.item) {
      drag.item.statusDerived = true; // 바 이동: 상태 셀렉터는 파생 상태 표시
      refreshSubRow(drag.item);
      applySubStatusDerived(drag.item);
      return;
    }
    renderBars();
    syncDateInputs();
    updateDirtyUI();
    mainStatusDerived = true;
    applyStatusOption(statusSelect, deriveDateStatus(dates));
  }

  document.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const store = drag.item ? drag.item.dates : dates;
    const chartX = event.clientX - drag.plotLeft;
    const idleZone = dayW * IDLE_DAYS; // 맨 좌측 미설정 영역
    if (drag.edge === "move") {
      // 손잡이 없이 본체를 잡으면 직사각형 전체가 좌우로 이동합니다.
      const delta = Math.round((event.clientX - drag.startX) / dayW);
      store[`${drag.range}-s`] = shiftDate(drag.orig.s, delta);
      store[`${drag.range}-e`] = shiftDate(drag.orig.e, delta);
      hideTooltip();
    } else {
      const key = `${drag.range}-${drag.edge}`;
      if (chartX < idleZone) {
        // 손잡이를 좌측으로 끌어당기면 맨 좌측 날짜로 세팅됩니다.
        // 시작일/종료일이 모두 맨 좌측이면 미설정 상태가 됩니다.
        applyOrder(store, key, leftmostDate());
        showTooltip(event, "미설정(첫날)");
      } else {
        let value = idxToDate(clampIdx(Math.floor(chartX / dayW)));
        // 스티키: STICKY_DAYS 일 이내에 다른 핸들의 날짜가 있으면 그 날짜에
        // 맞물립니다(같은 날짜에 있는 핸들로 붙는 효과, 툴팁에 (스티키) 표시).
        const stuck = findStickyDate(store, key, value);
        if (stuck) value = stuck;
        applyOrder(store, key, value);
        showTooltip(event, stuck ? `${value} (스티키)` : value);
      }
    }
    // 초기화 캐스케이드: 변경된 항목의 계획/실행이 첫날(미설정)로 돌아왔으면
    // 초기화 규칙(같은 항목 실행·서브아이템)을 적용합니다. 메인 변경이고
    // 실제로 초기화된 날짜가 있으면 서브아이템 행을 새로고침합니다.
    if (cascadeDateReset(store, drag.item) && !drag.item) {
      refreshSubRowsAfterCascade();
    }
    refreshAfterDateChange();
  });

  document.addEventListener("pointerup", () => {
    if (!drag) return;
    const item = drag.item;
    drag = null;
    hideTooltip();
    if (item) {
      refreshSubRow(item);
      applySubStatusDerived(item); // 조정된 항목이면 파생 상태 유지/반영
      return;
    }
    renderBars();
    syncDateInputs();
    updateDirtyUI();
    if (mainStatusDerived) {
      applyStatusOption(statusSelect, deriveDateStatus(dates));
    }
  });

  // ---------- 날짜 선택기 이벤트 ----------
  for (const [key, input] of Object.entries(dateInputs)) {
    if (!input) continue;
    input.addEventListener("change", () => {
      if (!currentRow || !canEdit) return;
      // 날짜 인풋을 비우면 맨 좌측 날짜(미설정)로 되돌립니다.
      applyOrder(dates, key, input.value || leftmostDate());
      // 초기화 캐스케이드: 계획이 첫날(미설정)로 돌아오면 이 항목의 실행과
      // 모든 서브아이템이 함께 초기화됩니다.
      if (cascadeDateReset(dates, null)) refreshSubRowsAfterCascade();
      renderBars();
      syncDateInputs();
      updateDirtyUI();
      // 날짜 입력도 바 이동과 같은 규칙: 상태 셀렉터는 파생 상태를 표시합니다.
      mainStatusDerived = true;
      applyStatusOption(statusSelect, deriveDateStatus(dates));
    });
  }

  // ---------- 저장 / 되돌리기 ----------
  // [저장] 버튼: 서브아이템 제목 점검 후 서브아이템(task_sub)과
  // 과제(task_indi)를 한 번에 저장합니다.
  // - 점검: 줄바꿈/공백을 제거한 뒤 제목이 비어(미설정) 있는 서브아이템이
  //   하나라도 있으면 저장을 막고 알립니다.
  // - 저장: 이 과제의 서브아이템 행을 삭제하고 새로 만들며(데이터 정비),
  //   과제의 상태/진행률/계획·실행 날짜/서브아이템 갯수를 갱신합니다.
  //   (취소 상태의 서브아이템은 없는 것으로 취급 — 카운트·진행률 제외)
  // - 진행률 = 완료(comp)된 아이템의 백분율(세는 아이템이 없으면 0).
  async function saveDates() {
    if (!currentRow || !canEdit) return;
    // 점검: 모든 서브아이템에 제목이 있어야 합니다.
    for (let index = 0; index < subItems.length; index += 1) {
      const name = subItems[index].title.replace(/[\r\n]+/g, "").trim();
      if (!name) {
        window.showToast(`${index + 1}번째 서브아이템의 제목을 입력하세요.`, true);
        return;
      }
    }
    // 저장 중에는 두 버튼을 모두 비활성화해 중복 저장을 막습니다.
    saveButton.dataset.saving = "1";
    updateDirtyUI();
    try {
      const data = await window.requestJson(
        `${API_INDI}/save_gantt/${currentRow.row_id}`,
        {
          method: "POST",
          body: JSON.stringify({
            // 상태: 셀렉터 현재값(코드 또는 라벨)을 그대로 보내고,
            // 서버가 상태 코드로 정규화합니다.
            status: statusSelect ? statusSelect.value : "",
            target_sDate: dates["plan-s"],
            target_eDate: dates["plan-e"],
            result_sDate: dates["exec-s"],
            result_eDate: dates["exec-e"],
            items: subItems.map((item) => {
              const select = subStatusSelects.get(String(item.id));
              return {
                item_name: item.title,
                item_status: select ? select.value : item.status,
                target_sDate: item.dates["plan-s"],
                target_eDate: item.dates["plan-e"],
                result_sDate: item.dates["exec-s"],
                result_eDate: item.dates["exec-e"],
              };
            }),
          }),
        },
      );
      loadedDates = { ...dates };
      // 저장된 서브아이템 목록을 기준 스냅샷으로 맞춥니다(변경 해제).
      loadedSubSnapshot = subItemsSnapshot();
      window.showToast(
        `저장했습니다. (서브아이템 ${data.sub_item_count}건 / 진행률 ${data.progress}%)`,
      );
      // 표(목록 캐시)도 같은 값을 보도록 새로고침합니다.
      document.dispatchEvent(new CustomEvent("tm:gantt-saved", {
        detail: { rowId: currentRow.row_id },
      }));
    } catch (error) {
      window.showToast(error.message, true);
    } finally {
      delete saveButton.dataset.saving;
      updateDirtyUI();
    }
  }

  saveButton.addEventListener("click", saveDates);

  resetButton.addEventListener("click", () => {
    if (!currentRow) return;
    for (const key of Object.keys(dates)) {
      dates[key] = loadedDates[key];
    }
    // 되돌리면 상태 셀렉터도 파생 상태에서 과제 상태(DM)로 복귀합니다.
    mainStatusDerived = false;
    fillMainStatusSelect();
    // 서브아이템도 마지막 로드(저장) 시점 상태로 되돌립니다.
    restoreSubItemsFromSnapshot();
    refreshAll(false);
  });

  // ---------- 좌측 컬럼 폭 조정(경계 드래그) ----------
  // 안쪽 두 경계(제목|상태, 상태|날짜선택)의 손잡이(.tm-g-grip)를 좌우로
  // 드래그해 폭을 조절합니다. 날짜선택 컬럼 오른쪽 끝(차트 첫날 경계)은 조정
  // 대상에서 제외합니다.
  // 컬럼 폭의 기준은 CSS(task_gantt.css)의 grid-template-columns var()
  // 폴백값입니다 — 그 줄을 고치면 기본 폭이 바로 적용됩니다.
  // (손잡이 드래그 조정은 세션 동안만 유지되고, 새로고침 시 CSS 값으로 복귀)
  // 최종 폴백값(CSS 판독 실패 시): 제목/상태/날짜선택 — CSS와 동일하게 유지
  const COL_DEFAULTS = [230, 90, 250];
  const COL_LIMITS = [
    { min: 80, max: 640 }, // 과제 제목
    { min: 40, max: 320 }, // 상태
    { min: 240, max: 640 }, // 날짜선택(선택기 2열 표시 여유)
  ];

  // 기본 폭: CSS grid-template-columns의 var() 폴백값을 그대로 읽어옵니다.
  // (CSS가 컬럼 폭의 단일 기준이므로 저장된 조정값으로 덮어쓰지 않습니다)
  // 주의: applyColWidths()가 CSS 변수를 심기 전에 호출해야 폴백값이 해석됩니다.
  function readColDefaultsFromCSS() {
    try {
      const raw = window.getComputedStyle(leftBodyEl).gridTemplateColumns;
      const parts = String(raw || "").trim().split(/\s+/);
      if (parts.length !== 3) return null;
      const widths = parts.map((value) => Number.parseFloat(value));
      if (!widths.every((n) => Number.isFinite(n) && n > 0)) return null;
      // 드래그 한도와 같은 범위로 맞춥니다.
      return widths.map((n, i) =>
        Math.min(Math.max(Math.round(n), COL_LIMITS[i].min), COL_LIMITS[i].max),
      );
    } catch (error) {
      return null;
    }
  }

  let colWidths = readColDefaultsFromCSS() || [...COL_DEFAULTS];

  // 구버전 키 정리: 컬럼 폭 저장값은 더 이상 사용하지 않습니다(기준 = CSS).
  try {
    window.localStorage.removeItem("tm-gantt-col-widths");
  } catch (error) {
    // 저장소 접근 실패 시 무시합니다.
  }

  // 폭을 CSS 변수에 반영하고 각 손잡이를 경계선 위치에 놓습니다.
  // (변수는 .tm-gantt 루트에 두어 좌측 정보열과 표 하단 행이 함께 상속받습니다)
  function applyColWidths() {
    for (let i = 0; i < 3; i += 1) {
      root.style.setProperty(`--tm-g-col${i}`, `${colWidths[i]}px`);
    }
    let x = 0;
    for (const grip of root.querySelectorAll(".tm-g-grip")) {
      x += colWidths[Number(grip.dataset.col)];
      grip.style.left = `${x}px`;
    }
  }

  let colDrag = null;
  for (const grip of root.querySelectorAll(".tm-g-grip")) {
    grip.addEventListener("pointerdown", (event) => {
      const idx = Number(grip.dataset.col);
      if (!Number.isInteger(idx) || !COL_LIMITS[idx]) return;
      colDrag = { grip, idx, startX: event.clientX, startW: colWidths[idx] };
      grip.classList.add("is-dragging");
      leftEl.classList.add("tm-g-col-resizing");
      grip.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation(); // 직사각형 드래그와 충돌하지 않게 분리
    });

    grip.addEventListener("pointermove", (event) => {
      if (!colDrag || colDrag.grip !== grip) return;
      const limit = COL_LIMITS[colDrag.idx];
      const next = Math.min(
        Math.max(colDrag.startW + (event.clientX - colDrag.startX), limit.min),
        limit.max,
      );
      if (next === colWidths[colDrag.idx]) return;
      colWidths[colDrag.idx] = next;
      applyColWidths();
      layout(); // 좌측 폭이 바뀌면 차트 너비도 다시 계산
    });

    const endColDrag = () => {
      if (!colDrag || colDrag.grip !== grip) return;
      colDrag = null;
      grip.classList.remove("is-dragging");
      leftEl.classList.remove("tm-g-col-resizing");
      layout();
    };
    grip.addEventListener("pointerup", endColDrag);
    grip.addEventListener("pointercancel", endColDrag);
  }

  // 월 추가/삭제 버튼([+] 위 / [-] 아래): 차트와 분리된 컬럼에 설치됩니다.
  const addMonthBtn = document.getElementById("tm-gantt-add-month");
  const removeMonthBtn = document.getElementById("tm-gantt-remove-month");

  // 현재 추가 월 수에 따라 버튼의 활성/비활성(disabled)을 반영합니다.
  function updateToolButtons() {
    if (addMonthBtn) addMonthBtn.disabled = extraMonths >= MAX_EXTRA_MONTHS;
    if (removeMonthBtn) removeMonthBtn.disabled = extraMonths <= 0;
  }

  if (addMonthBtn) {
    // [+]: 클릭할 때마다 차트에 다음 1개월을 추가합니다(추가분은 localStorage 보관).
    addMonthBtn.addEventListener("click", () => {
      if (extraMonths >= MAX_EXTRA_MONTHS) {
        window.showToast("월은 최대 24개월까지 추가할 수 있습니다.", true);
        return;
      }
      extraMonths += 1;
      saveExtraMonths();
      layout();
      // 새로 추가된 달이 보이도록 차트 오른쪽 끝으로 스크롤합니다.
      scrollWrap.scrollTo({ left: scrollWrap.scrollWidth, behavior: "smooth" });
    });
  }

  if (removeMonthBtn) {
    // [-]: 클릭할 때마다 가장 마지막에 추가된 월을 차트에서 삭제합니다.
    removeMonthBtn.addEventListener("click", () => {
      if (extraMonths <= 0) return;
      extraMonths -= 1;
      saveExtraMonths();
      layout();
    });
  }

  // ---------- 서브아이템 ----------
  // 표 하단 행의 [아이템추가하기]를 누르면 메인 행 아래에 서브아이템 행
  // (과제제목 입력/상태 셀렉터/날짜선택/차트영역 - 계획·실행 2레인)이 추가되고,
  // 추가 버튼 행은 맨 아래로 내려갑니다.
  // 서브아이템은 task_sub에 저장됩니다: 과제를 선택하면 task_no로 조회해
  // 복원하고, [저장]을 누르면 삭제 후 재생성(정비)합니다. 메모리 저장은 하지
  // 않으며, 저장 안 한 변경이 있으면 행을 바꿀 때 확인을 받습니다.
  const itemsWrap = document.getElementById("tm-gantt-items");
  const addBtn = document.getElementById("tm-gantt-add-item");

  let subItems = []; // 현재 선택된 행의 서브아이템 목록
  let subSeq = 0; // 행 내 고유 id 생성용
  const subStatusSelects = new Map(); // 행별 상태 셀렉터(옵션 로드 후 채움)

  // 서브아이템 변경 여부: 로드(또는 저장) 시점 스냅샷과 현재 목록을 비교합니다.
  // (행 전환 시 저장 안 한 서브아이템 변경이 있으면 확인을 받기 위해 사용)
  let loadedSubSnapshot = "[]";

  function subItemsSnapshot() {
    return JSON.stringify(subItems);
  }

  function isSubDirty() {
    if (!currentRow) return false;
    return subItemsSnapshot() !== loadedSubSnapshot;
  }

  // 되돌리기: 서브아이템을 마지막 로드(저장) 시점 스냅샷으로 복원합니다.
  // 스냅샷이 손상되면 현재 목록을 유지합니다.
  function restoreSubItemsFromSnapshot() {
    try {
      const restored = JSON.parse(loadedSubSnapshot);
      if (!Array.isArray(restored)) return;
      subItems = restored;
      subSeq = subItems.reduce(
        (max, item) => Math.max(max, Number(item && item.id) || 0),
        0,
      );
      renderSubItems();
    } catch (error) {
      // 손상된 스냅샷: 현재 목록을 그대로 둡니다.
    }
  }

  // 과제 선택 시 task_sub에 보관된 서브아이템 목록을 불러와 복원합니다.
  // (DB가 유일한 기준 — 메모리 저장은 하지 않습니다)
  // 날짜는 기존 규칙대로 정규화합니다: 빈 값/잘못된 값은 맨 좌측(미설정).
  async function loadSubItemsFromServer(row) {
    subItems = [];
    subSeq = 0;
    loadedSubSnapshot = "[]";
    renderSubItems();
    // 상태 옵션이 아직 로드 전이면 로드된 뒤 셀렉터를 다시 채웁니다.
    ensureStatusOptions().then(fillAllStatusSelects);
    if (!row) return;
    try {
      const data = await window.requestJson(`${API_INDI}/sub_items/${row.row_id}`);
      // 응답을 기다리는 사이 다른 과제를 선택했으면 무시합니다.
      if (!currentRow || currentRow.row_id !== row.row_id) return;
      const entries = Array.isArray(data.items) ? data.items : [];
      for (const entry of entries) {
        subSeq += 1;
        subItems.push({
          id: subSeq,
          title: String(entry.item_name ?? ""),
          status: String(entry.item_status ?? "").trim() || "notset",
          statusDerived: false, // 복원 항목: 상태 셀렉터는 저장된 상태를 표시
          dates: {
            "plan-s": normalizeDate(entry.target_sDate),
            "plan-e": normalizeDate(entry.target_eDate),
            "exec-s": normalizeDate(entry.result_sDate),
            "exec-e": normalizeDate(entry.result_eDate),
          },
        });
      }
      // 시작/종료 순서 정합성: 종료일이 시작일보다 앞서면 시작일에 맞춥니다.
      for (const item of subItems) {
        if (item.dates["plan-e"] < item.dates["plan-s"]) {
          item.dates["plan-e"] = item.dates["plan-s"];
        }
        if (item.dates["exec-e"] < item.dates["exec-s"]) {
          item.dates["exec-e"] = item.dates["exec-s"];
        }
      }
      // 스냅샷을 먼저 맞춘 뒤 렌더링합니다(렌더 중 갱신되는 저장/되돌리기
      // 활성 상태가 복원 기준과 일치하도록).
      loadedSubSnapshot = subItemsSnapshot();
      renderSubItems();
    } catch (error) {
      // 불러오기 실패: 서브아이템 없이 시작합니다(메인 기능은 계속 동작).
      window.showToast(`서브아이템을 불러오지 못했습니다: ${error.message}`, true);
    }
  }

  // 구버전 키 정리: 예전에 자동 저장했던 서브아이템 데이터는 모두 폐기합니다.
  try {
    const staleKeys = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("tm-gantt-subitems-")) staleKeys.push(key);
    }
    for (const key of staleKeys) window.localStorage.removeItem(key);
  } catch (error) {
    // 저장소 접근 실패 시 무시합니다.
  }

  // 상태 옵션: 과제 모달과 동일한 과제상태 목록(modal_options)을 받아 씁니다.
  let statusOptions = [];
  let statusOptionsPromise = null;
  function ensureStatusOptions() {
    if (statusOptionsPromise) return statusOptionsPromise;
    statusOptionsPromise = window.requestJson(`${API_INDI}/modal_options`)
      .then((data) => {
        statusOptions = (data && data.options && data.options.status) || [];
        return statusOptions;
      })
      .catch(() => {
        statusOptionsPromise = null; // 실패 시 다음 시점에 다시 시도합니다.
        statusOptions = [];
        return statusOptions;
      });
    return statusOptionsPromise;
  }

  function fillStatusSelect(select, value) {
    select.replaceChildren();
    for (const option of statusOptions) {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label ?? option.value;
      select.append(el);
    }
    // 현재 값이 목록에 없는 경우(예: 기본 미설정)는 선택 가능하게 추가합니다.
    if (value && !statusOptions.some((option) => option.value === value)) {
      const el = document.createElement("option");
      el.value = value;
      el.textContent = value === "notset" ? "미설정" : value;
      select.prepend(el);
    }
    select.value = value || "";
    if (select.value !== (value || "")) select.selectedIndex = 0;
  }

  function fillAllStatusSelects() {
    for (const [id, select] of subStatusSelects) {
      const item = subItems.find((entry) => String(entry.id) === String(id));
      fillStatusSelect(select, item ? item.status : "");
      // 조정된 서브아이템이면 날짜 파생 상태를 표시합니다.
      if (item && item.statusDerived) {
        applyStatusOption(select, deriveDateStatus(item.dates));
      }
    }
  }

  // 메인 행 상태: 서브아이템과 동일하게 항상 셀렉터로 표시합니다.
  // 평소에는 과제 상태(DM 원시값 item.status)를 선택하고, 목록에 없는 값이면
  // 옵션을 추가합니다. 상태의 서버 저장은 후속 단계에서 연결 예정(지금은 메모리 기록).
  // mainStatusDerived: 사용자가 메인 바를 이동(또는 날짜 입력)하면 켜져서
  // 상태 셀렉터가 날짜 파생 상태(미설정/시작전/진행중)를 표시합니다.
  // 되돌리기/과제 재선택 시에는 꺼져서 과제 상태(DM)로 복귀합니다.
  let currentStatusValue = "";
  let mainStatusDerived = false;
  function fillMainStatusSelect() {
    if (!statusSelect) return;
    statusSelect.replaceChildren();
    for (const option of statusOptions) {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label ?? option.value;
      statusSelect.append(el);
    }
    const value = currentRow ? String(currentRow.status ?? "") : "";
    currentStatusValue = value;
    if (value && !statusOptions.some((option) => option.value === value)) {
      const el = document.createElement("option");
      el.value = value;
      el.textContent = value;
      statusSelect.prepend(el);
    }
    statusSelect.value = value;
    if (value && statusSelect.value !== value) statusSelect.selectedIndex = 0;
    // 조정된 상태이면 날짜 파생 상태를 표시합니다.
    if (mainStatusDerived && currentRow) {
      applyStatusOption(statusSelect, deriveDateStatus(dates));
    }
  }

  if (statusSelect) {
    statusSelect.addEventListener("change", () => {
      if (!currentRow || !canEdit) return;
      // 상태 변경: 메모리에만 기록합니다(저장 연동은 후속 단계).
      currentStatusValue = statusSelect.value;
      // 명시적 선택이면 파생 상태 표시를 해제합니다.
      mainStatusDerived = false;
      // 완료/보류/취소 선택 시 날짜 셀렉터/바 드래그 잠금을 즉시 갱신합니다.
      updateDirtyUI();
      updateBarMuteState(); // 보류/취소면 바 채도를 무채색으로 낮춥니다.
    });
  }

  // 서브아이템 행의 날짜 셀(인풋+표시 문구)에 현재 날짜를 반영합니다.
  function syncSubRowDates(item, row) {
    for (const el of row.querySelectorAll("[data-subkey]")) {
      const value = item.dates[el.dataset.subkey] || "";
      if (el.tagName === "INPUT") el.value = value;
      else el.textContent = value || "-";
    }
  }

  // 서브아이템 한 행 갱신: 바 배치 + 날짜 셀 반영.
  function refreshSubRow(item) {
    positionSubBars(item);
    if (!itemsWrap) return;
    const row = itemsWrap.querySelector(`.tm-g-sub-row[data-subid="${item.id}"]`);
    if (row) syncSubRowDates(item, row);
  }

  // 서브아이템 상태 셀렉터: 조정(statusDerived)된 항목만 날짜 파생 상태를
  // 표시합니다. (메인 행의 mainStatusDerived와 같은 규칙)
  function applySubStatusDerived(item) {
    if (!item || !item.statusDerived) return;
    applyStatusOption(subStatusSelects.get(String(item.id)), deriveDateStatus(item.dates));
  }

  // 제목 텍스트영역: 내용 높이에 맞게 높이를 조정합니다.
  // 최소 한 줄(28px) ~ 최대 58px(70px 셀 안쪽 여유), 그 이상은 스크롤됩니다.
  // 셀 세로 가운데 정렬이라 한 줄이면 가운데에, 길면 아래로 늘어납니다.
  // (전역 box-sizing: border-box 라 테두리 두께를 더해 보정하고,
  //  패널이 감춰져 높이가 0이 되는 경우를 대비해 최소 한 줄을 보장합니다)
  function autoGrowTitleInput(ta) {
    ta.style.height = "auto";
    const cs = window.getComputedStyle(ta);
    const borderW = (Number.parseFloat(cs.borderTopWidth) || 0)
      + (Number.parseFloat(cs.borderBottomWidth) || 0);
    const h = Math.min(Math.max(ta.scrollHeight + borderW, 28), 58);
    ta.style.height = `${h}px`;
  }

  function buildSubRow(item, index) {
    const row = document.createElement("div");
    row.className = "tm-g-sub-row";
    row.dataset.subid = String(item.id);

    // 좌측 셀: 과제제목 / 상태 / 날짜선택
    const left = document.createElement("div");
    left.className = "tm-g-sub-left";

    const titleCell = document.createElement("div");
    titleCell.className = "tm-g-sub-cell tm-g-sub-title-cell";
    // 항목번호: 서브아이템은 순서대로 1. 2. ... 이 앞에 붙습니다.
    const num = document.createElement("span");
    num.className = "tm-g-sub-num";
    num.textContent = `${index + 1}.`;
    const titleInput = document.createElement("textarea");
    titleInput.rows = 1;
    titleInput.className = "tm-g-sub-title-input";
    titleInput.value = item.title || "";
    titleInput.placeholder = "서브아이템 제목";
    titleInput.addEventListener("input", () => {
      item.title = titleInput.value;
      autoGrowTitleInput(titleInput);
    });
    titleCell.append(num, titleInput);

    const statusCell = document.createElement("div");
    statusCell.className = "tm-g-sub-cell";
    const statusSelect = document.createElement("select");
    statusSelect.className = "tm-g-sub-status-select";
    statusSelect.setAttribute("aria-label", "서브아이템 상태");
    statusSelect.addEventListener("change", () => {
      item.status = statusSelect.value;
      // 명시적 선택이면 파생 상태 표시를 해제합니다.
      item.statusDerived = false;
      // 완료/보류/취소 선택 시 이 행의 날짜 셀렉터 잠금을 즉시 갱신합니다.
      updateSubItemLock();
      updateSubBarMute(item); // 보류/취소면 이 행의 바 채도를 무채색으로 낮춥니다.
    });
    statusCell.append(statusSelect);
    subStatusSelects.set(String(item.id), statusSelect);

    const datesCell = document.createElement("div");
    datesCell.className = "tm-g-sub-cell tm-g-sub-dates";
    for (const [label, range] of [["계획", "plan"], ["실행", "exec"]]) {
      const dateRow = document.createElement("div");
      dateRow.className = "tm-g-date-row";
      const lab = document.createElement("span");
      lab.className = "tm-g-date-label";
      lab.textContent = label;
      dateRow.append(lab);
      for (const edge of ["s", "e"]) {
        const key = `${range}-${edge}`;
        const cell = document.createElement("label");
        cell.className = "tm-g-date-cell";
        const input = document.createElement("input");
        input.type = "date";
        input.dataset.subkey = key;
        input.setAttribute("aria-label", `${label} ${edge === "s" ? "시작일" : "종료일"}`);
        const text = document.createElement("span");
        text.className = "tm-g-date-text";
        text.dataset.subkey = key;
        input.addEventListener("change", () => {
          // 날짜 인풋을 비우면 맨 좌측 날짜(미설정)로 되돌립니다.
          applyOrder(item.dates, key, input.value || leftmostDate());
          item.statusDerived = true; // 조정: 상태 셀렉터는 파생 상태 표시
          // 초기화 캐스케이드: 이 항목의 계획이 초기화되면 실행도 함께
          // 초기화됩니다(서브아이템의 초기화는 다른 행으로 퍼지지 않음).
          cascadeDateReset(item.dates, item);
          refreshSubRow(item);
          applySubStatusDerived(item);
          updateDirtyUI(); // 날짜 변경: 저장/되돌리기 활성 상태 갱신
        });
        cell.append(input, text);
        dateRow.append(cell);
      }
      datesCell.append(dateRow);
    }

    left.append(titleCell, statusCell, datesCell);

    // 차트영역: 메인 차트와 같은 가로 규모(하루 2px 고정)의 미니 차트.
    // 주 눈금줄은 생략하고 본문 그리드와 계획·실행 바만 표시합니다.
    const chart = document.createElement("div");
    chart.className = "tm-g-sub-chart";
    const subCanvas = document.createElement("canvas");
    subCanvas.className = "tm-g-sub-canvas";
    chart.append(subCanvas);
    // 계획/실행 바: 메인 행과 동일한 동그라미 손잡이 달린 직사각형.
    // 드래그(본체 이동/양쪽 손잡이)로 날짜를 지정할 수 있습니다.
    for (const [range, label] of [["plan", "계획"], ["exec", "실행"]]) {
      const bar = document.createElement("div");
      bar.className = `tm-g-bar tm-g-bar-${range}`;
      bar.dataset.range = range;
      bar.dataset.subid = String(item.id);
      for (const [edge, edgeLabel] of [["s", "시작일"], ["e", "종료일"]]) {
        const handle = document.createElement("span");
        handle.className = edge === "s"
          ? "tm-g-handle tm-g-handle-l"
          : "tm-g-handle tm-g-handle-r";
        handle.dataset.edge = edge;
        handle.setAttribute("aria-label", `${label} ${edgeLabel} 손잡이`);
        bar.append(handle);
      }
      chart.append(bar);
    }

    row.append(left, chart);
    syncSubRowDates(item, row);
    return row;
  }

  function renderSubItems() {
    if (!itemsWrap) return;
    itemsWrap.replaceChildren();
    subStatusSelects.clear();
    subItems.forEach((item, index) => {
      const row = buildSubRow(item, index);
      itemsWrap.append(row);
      // DOM 삽입 후 높이를 조정해 세로 가운데 정렬과 맞춥니다.
      const ta = row.querySelector(".tm-g-sub-title-input");
      if (ta) autoGrowTitleInput(ta);
    });
    fillAllStatusSelects();
    renderSubCharts();
    updateAddItemUI();
    updateSubItemLock(); // 완료 상태 행의 날짜 셀렉터 잠금을 반영합니다.
    updateDirtyUI(); // 행 구조가 바뀌면 저장/되돌리기 활성 상태도 갱신합니다.
  }

  // 추가 버튼: 과제를 선택해야 활성되고, 서브아이템이 있으면 [새 아이템추가하기]
  // 라벨로 바뀝니다. (버튼 행 자체는 표 최하단에 남아 계속 내려갑니다.)
  function updateAddItemUI() {
    if (!addBtn) return;
    addBtn.disabled = !currentRow;
    addBtn.textContent = subItems.length > 0 ? "새 아이템추가하기" : "아이템추가하기";
  }

  // 서브아이템 행 잠금 규칙:
  // - 조회 전용(수정 권한 없음)/미선택: 모든 입력 잠금.
  // - 그 외: 행의 상태 셀렉터가 '완료'/'보류'/'취소'를 선택하면 날짜
  //   셀렉터(인풋 4개)만 잠급니다. 제목/상태 셀렉터는 활성 유지 —
  //   잠금 상태에서 다른 상태로 되돌리면 날짜 조정 잠금이 풀립니다.
  function updateSubItemLock() {
    if (!itemsWrap) return;
    const locked = !currentRow || !canEdit;
    for (const row of itemsWrap.querySelectorAll(".tm-g-sub-row")) {
      const rowStatusSelect = row.querySelector(".tm-g-sub-status-select");
      const dateLocked = locked || dateLockStatus(rowStatusSelect) !== null;
      for (const el of row.querySelectorAll("input, textarea, select")) {
        // data-subkey 속성이 있는 인풋만 날짜 셀렉터입니다.
        const isDateInput = el.tagName === "INPUT" && el.dataset.subkey !== undefined;
        el.disabled = isDateInput ? dateLocked : locked;
      }
    }
  }

  function addSubItem() {
    if (!currentRow) {
      window.showToast("과제를 선택하면 서브아이템을 추가할 수 있습니다.", true);
      return;
    }
    subSeq += 1;
    const item = {
      id: subSeq,
      title: "",
      status: "notset",
      statusDerived: false, // 바 이동/날짜 입력 시 켜져 파생 상태를 표시합니다.
      dates: { "plan-s": "", "plan-e": "", "exec-s": "", "exec-e": "" },
    };
    for (const key of Object.keys(item.dates)) {
      item.dates[key] = leftmostDate(); // 초기값: 미설정(맨 좌측)
    }
    subItems.push(item);
    renderSubItems();
    // 상태 옵션이 아직 로드 전이면 로드된 뒤 셀렉터를 채웁니다.
    ensureStatusOptions().then(fillAllStatusSelects);
  }

  if (addBtn) {
    addBtn.addEventListener("click", addSubItem);
  }

  // ---------- 서브아이템 미니 차트 ----------
  // 서브아이템 차트는 주 눈금줄 없이 본문 그리드(일 슬릿/레인/월 경계선)만
  // 그립니다. 계획·실행 바는 메인 행과 동일한 동그라미 손잡이 달린 DOM 요소로,
  // positionSubBars()가 차트 셀 기준 좌표로 배치합니다(드래그 지원).

  // 서브아이템 바의 위치/폭: 메인 barPlacement와 같은 규칙입니다.
  // (좌표는 차트 셀 내부 기준 — 셀이 position: relative라 테두리 보정 불필요)
  function subBarRect(item, range) {
    const s = item.dates[`${range}-s`];
    const e = item.dates[`${range}-e`];
    // 미설정: 시작일/종료일이 모두 맨 좌측 날짜와 같은 상태
    if (s === leftmostDate() && e === leftmostDate()) {
      const w = Math.max(MIN_BAR_W, Math.round(dayW * IDLE_DAYS));
      return { x: 0, w, parked: true };
    }
    const si = posIndex(s);
    const ei = posIndex(e);
    let x;
    let w;
    if (si !== null && ei !== null) {
      x = si * dayW;
      w = Math.max((ei - si + 1) * dayW, MIN_BAR_W);
    } else if (si !== null) {
      // 시작일만 지정: 시작일 자리에서 최소 폭
      x = si * dayW;
      w = MIN_BAR_W;
    } else {
      // 종료일만 지정: 종료일 자리에서 최소 폭
      x = Math.max(0, (ei + 1) * dayW - MIN_BAR_W);
      w = MIN_BAR_W;
    }
    return { x, w, parked: false };
  }

  // 서브아이템 행의 계획/실행 바(DOM) 배치: 좌표는 차트 셀 기준.
  // 서브 차트는 주 눈금줄이 없으므로 레인이 본문 최상단부터 시작합니다.
  function positionSubBars(item) {
    if (!itemsWrap) return;
    const row = itemsWrap.querySelector(`.tm-g-sub-row[data-subid="${item.id}"]`);
    if (!row) return;
    if (!row.querySelector(".tm-g-sub-chart")) return;
    const laneYs = {
      plan: (laneH - barH) / 2,
      exec: laneH + (laneH - barH) / 2,
    };
    for (const range of ["plan", "exec"]) {
      const bar = row.querySelector(`.tm-g-bar[data-range="${range}"]`);
      if (!bar) continue;
      const rect = subBarRect(item, range);
      bar.style.height = `${barH}px`;
      bar.style.left = `${rect.x}px`;
      bar.style.width = `${rect.w}px`;
      bar.style.top = `${laneYs[range]}px`;
      // 미설정(맨 좌측) 상태는 회색 파선 스타일로 구분합니다.
      bar.classList.toggle("is-idle", rect.parked);
    }
    updateSubBarMute(item); // 보류/취소 상태면 바 채도를 무채색으로 낮춥니다.
  }

  // 서브아이템 바 채도 상태: 보류/취소이면 이 행의 계획/실행 바 채도를
  // 무채색으로 낮춥니다. (메인 updateBarMuteState와 같은 규칙)
  function updateSubBarMute(item) {
    if (!itemsWrap || !item) return;
    const row = itemsWrap.querySelector(`.tm-g-sub-row[data-subid="${item.id}"]`);
    if (!row) return;
    const muted = isBarMuteStatus(subStatusSelects.get(String(item.id)));
    for (const bar of row.querySelectorAll(".tm-g-bar")) {
      bar.classList.toggle("is-hold", muted);
    }
  }

  function drawSubChart(subCanvas) {
    // 서브 차트는 주 눈금줄이 없으므로 캔버스 높이 = 바 영역 높이(bodyH)입니다.
    const dpr = window.devicePixelRatio || 1;
    subCanvas.style.width = `${chartW}px`;
    subCanvas.style.height = `${bodyH}px`;
    subCanvas.width = Math.round(chartW * dpr);
    subCanvas.height = Math.round(bodyH * dpr);
    const c = subCanvas.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, chartW, bodyH);
    paintBodyGrid(c, 0); // 주 눈금줄 없음: 본문이 최상단부터
  }

  // 모든 서브아이템 행을 다시 그립니다(layout()의 차트 규모 변경 시에도 호출).
  function renderSubCharts() {
    if (!itemsWrap) return;
    const rows = itemsWrap.querySelectorAll(".tm-g-sub-row");
    rows.forEach((row, index) => {
      const item = subItems[index];
      const chartCell = row.querySelector(".tm-g-sub-chart");
      const subCanvas = row.querySelector(".tm-g-sub-canvas");
      if (!item || !subCanvas) return;
      if (chartCell) chartCell.style.width = `${chartW}px`;
      drawSubChart(subCanvas);
      positionSubBars(item);
      syncSubRowDates(item, row); // 연도 변경 후에도 날짜 셀에 반영
    });
  }

  // 화면 크기가 바뀌면 차트 기하학(높이/너비)을 다시 계산합니다.
  window.addEventListener("resize", layout);

  // ---------- 초기화 ----------
  // 저장된 좌측 컬럼 폭을 반영하고 손잡이 위치를 맞춥니다.
  applyColWidths();
  // 최초 날짜: 각 트랙의 맨 좌측 날짜(미설정 상태)로 세팅합니다.
  for (const key of Object.keys(dates)) {
    dates[key] = leftmostDate();
    loadedDates[key] = leftmostDate();
  }
  setYear(new Date().getFullYear());
  refreshAll(false);
  updateAddItemUI(); // 과제 미선택 상태: 추가 버튼 비활성
  // 상태 옵션을 미리 받아 두어 셀렉터(메인+서브아이템)가 바로 준비되게 합니다.
  ensureStatusOptions().then(() => {
    fillMainStatusSelect();
    fillAllStatusSelects();
  });
  // 차트 기준년도는 목표년도와 연결하지 않습니다: 표에서 과제를 선택하면
  // tm:row-select에서 선택 과제의 task_no 앞 4자리(년도)로 차트를 다시
  // 그립니다(과제 미선택 상태에서는 올해가 기준년도).
})();
