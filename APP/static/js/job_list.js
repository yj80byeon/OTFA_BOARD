// 작업 목록을 그리고, 서버가 알려 준 작업 한 건만 다시 표시합니다.
(() => {
  const table = document.querySelector('#jobs-table');
  let latestLoadNumber = 0;
  let tableVersion = 0;
  let reconnectDelay = 1000;
  const jobRequestNumbers = new Map();

  function cell(text, className = '') {
    const element = document.createElement('td');
    element.textContent = text;
    if (className) {
      element.className = className;
    }
    return element;
  }

  function addActionIcon(element, pathData, filled = false) {
    const namespace = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(namespace, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('class', 'action-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('focusable', 'false');
    if (filled) {
      icon.setAttribute('fill', 'currentColor');
    } else {
      icon.setAttribute('fill', 'none');
      icon.setAttribute('stroke', 'currentColor');
      icon.setAttribute('stroke-width', '1.8');
      icon.setAttribute('stroke-linecap', 'round');
      icon.setAttribute('stroke-linejoin', 'round');
    }

    const paths = Array.isArray(pathData) ? pathData : [pathData];
    for (const pathValue of paths) {
      const path = document.createElementNS(namespace, 'path');
      path.setAttribute('d', pathValue);
      icon.append(path);
    }
    element.append(icon);
  }

  function iconButton(label, action, pathData, className, filled = false) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = `${className} icon-button`;
    element.title = label;
    element.setAttribute('aria-label', label);
    addActionIcon(element, pathData, filled);
    element.addEventListener('click', action);
    return element;
  }

  function scheduleLabel(job) {
    // DB의 예약 정보를 사람이 읽을 수 있는 문장으로 바꿉니다.
    if (job.type === 'cron') {
      const hour = String(job.cron_hour).padStart(2, '0');
      const minute = String(job.cron_minute).padStart(2, '0');
      return `매일 ${hour}:${minute}`;
    }

    return `${job.interval_hour}시간 ${job.interval_minute}분 간격`;
  }

  function executionFinish(run) {
    return typeof run.finish === 'string' && run.finish
      ? run.finish.replace('T', ' ')
      : '실행 시각 없음';
  }

  function runHistoryIndicators(history, isRunning) {
    const container = document.createElement('div');
    container.className = 'run-history';
    container.setAttribute('role', 'list');
    container.setAttribute('aria-label', '최근 실행 결과');

    const recentRuns = history.slice(isRunning ? -9 : -10);
    const emptySlots = 10 - recentRuns.length - Number(isRunning);
    for (let index = 0; index < 10; index += 1) {
      const indicator = document.createElement('span');
      if (isRunning && index === 9) {
        indicator.className = 'run-indicator run-indicator-running';
        indicator.title = '현재 작업 실행 중';
        indicator.setAttribute('aria-label', '현재 작업 실행 중');
        indicator.setAttribute('role', 'listitem');
        indicator.tabIndex = 0;
        container.append(indicator);
        continue;
      }

      const runIndex = index - emptySlots;
      if (runIndex < 0) {
        indicator.className = 'run-indicator run-indicator-empty';
        indicator.setAttribute('aria-hidden', 'true');
      } else {
        const run = recentRuns[runIndex];
        const succeeded = run.status === 'success';
        const finish = executionFinish(run);
        const statusLabel = succeeded ? '성공' : '실패';
        let tooltip = `실행 시각: ${finish}`;
        if (!succeeded) {
          const failureMessage =
            typeof run.output === 'string' && run.output.trim()
              ? run.output.trim()
              : run.status || '실패';
          tooltip += `\n실패 메시지: ${failureMessage}`;
        }

        indicator.className = `run-indicator ${
          succeeded ? 'run-indicator-success' : 'run-indicator-failure'
        }`;
        indicator.title = tooltip;
        indicator.setAttribute('aria-label', `${statusLabel}. ${tooltip}`);
        indicator.setAttribute('role', 'listitem');
        indicator.tabIndex = 0;
      }
      container.append(indicator);
    }

    return container;
  }

  function makeJobRow(job) {
    // 작업 하나의 정보를 표의 한 행으로 만듭니다.
    const row = document.createElement('tr');
    row.dataset.jobId = job.job_id;
    row.dataset.title = job.title;

    const title = document.createElement('td');
    const name = document.createElement('strong');
    name.textContent = job.title;
    const owner = document.createElement('small');
    owner.className = 'table-subtitle';
    owner.textContent = job.owner;
    title.append(name, owner);
    const scriptCell = cell(
      job.job_file,
      job.script_available === false ? 'job-file-missing' : '',
    );
    row.append(title, scriptCell, cell(scheduleLabel(job)));

    const state = document.createElement('td');
    state.className = 'status-cell';
    const statusControls = document.createElement('div');
    statusControls.className = 'status-controls';
    const isEnabled = job.inUse === 'Y' && job.script_available !== false;
    const stateSwitch = document.createElement('button');
    stateSwitch.type = 'button';
    stateSwitch.className = `status-switch ${isEnabled ? 'is-on' : 'is-off'}`;
    stateSwitch.setAttribute('role', 'switch');
    stateSwitch.setAttribute('aria-checked', String(isEnabled));
    stateSwitch.setAttribute(
      'aria-label',
      isEnabled ? '예약 작업 On' : '예약 작업 Off',
    );
    const switchThumb = document.createElement('span');
    switchThumb.className = 'status-switch-thumb';
    switchThumb.setAttribute('aria-hidden', 'true');
    stateSwitch.append(switchThumb);
    stateSwitch.addEventListener('click', changeJobState);
    statusControls.append(stateSwitch);

    // if (job.is_running) {
    //   const runningBadge = document.createElement('span');
    //   runningBadge.className = 'badge badge-running';
    //   runningBadge.textContent = '실행 중';
    //   statusControls.append(runningBadge);
    // }
    state.append(statusControls);
    row.prepend(state);

    // 실행 기록이 없을 수도 있으므로 먼저 빈 목록을 기본값으로 둡니다.
    const history = Array.isArray(job.history) ? job.history : [];
    const latest = history[history.length - 1];
    let historyFinish = '—';
    if (latest) {
      historyFinish = latest.finish ? latest.finish.replace('T', ' ') : '—';
    }
    const historyCell = cell('', 'history-cell');
    historyCell.append(runHistoryIndicators(history, job.is_running));
    row.append(
      cell(historyFinish),
      cell(job.next_time ? job.next_time.replace('T', ' ') : '—'),
      historyCell,
    );

    const actions = document.createElement('td');
    const jobActions = document.createElement('div');
    jobActions.className = 'job-actions';
    const edit = document.createElement('a');
    edit.className = 'button button-small button-quiet icon-button icon-button-large';
    edit.href = `/schedule/add_job?job_id=${encodeURIComponent(job.job_id)}`;
    edit.title = '수정';
    edit.setAttribute('aria-label', '수정');
    addActionIcon(
      edit,
      'M19.41 5.5c-.78-.78-2.05-.78-2.83 0l-1.29 1.29-1.31 1.31-5.83 1.59-2.01 9.03c-.59.18-1.2.26-1.58.05-.5-.28-.57-1.23-.57-1.77 0-1.87.77-4.02 1.51-6.11 1.06-2.97 1.98-5.53.72-7.31-.75-1.07-2.14-1.59-4.24-1.59v2c.95 0 2.17.13 2.6.74.66.93-.17 3.24-.97 5.48-.76 2.14-1.63 4.56-1.63 6.78 0 1.73.53 2.91 1.59 3.51.49.28 1.03.38 1.57.38s1.08-.11 1.56-.26l.96.96 10.12-2.25 1.59-5.83 1.31-1.31 1.29-1.29c.78-.78.78-2.05 0-2.83l-2.59-2.59ZM9.85 19.06l3.07-3.07H13c.83 0 1.5-.67 1.5-1.5s-.67-1.5-1.5-1.5-1.5.67-1.5 1.5v.08l-3.07 3.07 1.41-6.34 5.14-1.4 2.61 2.61-1.4 5.14zM19 11.08l-2.59-2.59.29-.29 1.29-1.29 2.59 2.59-1.29 1.29z',
      true,
    );
    edit.addEventListener('click', (event) => {
      if (typeof window.openJobEditDialog !== 'function') {
        return;
      }
      event.preventDefault();
      window.openJobEditDialog(job.job_id);
    });

    const jobUrl = `/schedule/api/jobs/${encodeURIComponent(job.job_id)}`;
    const runUrl = `${jobUrl}/run`;

    async function runJobNow() {
      try {
        // 실제 실행은 백그라운드에서 계속되고, 서버 알림이 상태를 갱신합니다.
        const result = await window.requestJson(runUrl, { method: 'POST' });
        window.showToast(result.message);
      } catch (error) {
        window.showToast(error.message, true);
        await loadOneJob(job.job_id);
      }
    }

    async function changeJobState() {
      stateSwitch.disabled = true;
      try {
        const shouldRunNow = job.inUse !== 'Y';
        // 작업 전체 정보를 보내 활성 상태만 바꿔 저장합니다.
        const updatedJob = {
          title: job.title,
          job_file: job.job_file,
          type: job.type,
          cron_hour: Number(job.cron_hour),
          cron_minute: Number(job.cron_minute),
          interval_hour: Number(job.interval_hour),
          interval_minute: Number(job.interval_minute),
          inUse: job.inUse !== 'Y',
        };

        await window.requestJson(jobUrl, {
          method: 'PUT',
          body: JSON.stringify(updatedJob),
        });
        if (shouldRunNow) {
          const result = await window.requestJson(runUrl, { method: 'POST' });
          window.showToast(result.message);
        } else {
          window.showToast('작업 상태를 변경했습니다.');
        }
      } catch (error) {
        window.showToast(error.message, true);
        await loadOneJob(job.job_id);
      } finally {
        stateSwitch.disabled = false;
      }
    }

    async function deleteJob() {
      if (!window.confirm(`"${job.title}" 작업을 삭제할까요?`)) {
        return;
      }

      try {
        await window.requestJson(jobUrl, { method: 'DELETE' });
        window.showToast('작업을 삭제했습니다.');
      } catch (error) {
        window.showToast(error.message, true);
      }
    }

    const runButton = iconButton(
      '실행',
      runJobNow,
      [
        'M16.41 11H20V9h-3.59l-3-3c-.78-.78-2.05-.78-2.83 0L7.99 8.59c-.78.78-.78 2.05 0 2.83l3 3v4.59h2v-4.59c0-.53-.21-1.04-.59-1.41l-2-2 2.59-2.59 2 2c.38.38.88.59 1.41.59ZM16 2a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
        'M18 13c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4m0 6c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2m-8-2c0-2.21-1.79-4-4-4s-4 1.79-4 4 1.79 4 4 4 4-1.79 4-4m-6 0c0-1.1.9-2 2-2s2 .9 2 2-.9 2-2 2-2-.9-2-2',
      ],
      'button button-small button-quiet',
      true,
    );
    runButton.classList.add('icon-button-large');
    runButton.disabled = job.is_running;
    if (job.is_running) {
      runButton.title = '이 작업은 이미 실행 중입니다.';
      runButton.setAttribute('aria-label', runButton.title);
    }
    const deleteButton = iconButton(
      '삭제',
      deleteJob,
      [
        'M17 6V4c0-1.1-.9-2-2-2H9c-1.1 0-2 .9-2 2v2H2v2h2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8h2V6zM9 4h6v2H9zm9 16H6V8h12z',
        'M14.29 10.29 12 12.59l-2.29-2.3-1.42 1.42 2.3 2.29-2.3 2.29 1.42 1.42 2.29-2.3 2.29 2.3 1.42-1.42-2.3-2.29 2.3-2.29z',
      ],
      'button button-small button-danger',
      true,
    );
    deleteButton.classList.add('icon-button-large');
    jobActions.append(edit, runButton, deleteButton);
    actions.append(jobActions);
    row.append(actions);
    return row;
  }

  function showTableMessage(message) {
    const row = document.createElement('tr');
    const empty = cell(message, 'empty-state');
    empty.colSpan = 8;
    row.append(empty);
    table.replaceChildren(row);
  }

  function findJobRow(jobId) {
    const rows = table.querySelectorAll('tr[data-job-id]');
    for (const row of rows) {
      if (row.dataset.jobId === jobId) {
        return row;
      }
    }
    return null;
  }

  function placeJobRow(row) {
    // 다른 행은 그대로 두고, 바뀐 행만 제목 순서에 맞는 위치에 넣습니다.
    const rows = table.querySelectorAll('tr[data-job-id]');
    for (const existingRow of rows) {
      const titleOrder = row.dataset.title.localeCompare(
        existingRow.dataset.title,
        'ko',
      );
      if (titleOrder < 0) {
        table.insertBefore(row, existingRow);
        return;
      }
    }
    table.append(row);
  }

  function removeJobRow(jobId) {
    const requestNumber = jobRequestNumbers.get(jobId) || 0;
    jobRequestNumbers.set(jobId, requestNumber + 1);

    const row = findJobRow(jobId);
    if (row) {
      row.remove();
    }

    if (!table.querySelector('tr[data-job-id]')) {
      showTableMessage('등록된 작업이 없습니다. 작업 추가 버튼으로 시작하세요.');
    }
  }

  function updateJobRow(job) {
    const row = makeJobRow(job);
    const oldRow = findJobRow(job.job_id);
    if (oldRow) {
      if (oldRow.dataset.title === row.dataset.title) {
        oldRow.replaceWith(row);
        return;
      }
      oldRow.remove();
    }

    // 빈 목록 안내 행이 있으면 새 작업을 넣기 전에 제거합니다.
    const messageRows = table.querySelectorAll('tr:not([data-job-id])');
    for (const messageRow of messageRows) {
      messageRow.remove();
    }
    placeJobRow(row);
  }

  async function loadJobs() {
    const loadNumber = latestLoadNumber + 1;
    latestLoadNumber = loadNumber;
    const startingVersion = tableVersion;

    try {
      const response = await window.requestJson('/schedule/api/jobs');
      if (loadNumber !== latestLoadNumber || startingVersion !== tableVersion) {
        return;
      }

      const jobs = response.jobs;
      if (!jobs.length) {
        showTableMessage('등록된 작업이 없습니다. 작업 추가 버튼으로 시작하세요.');
        return;
      }

      jobs.sort((left, right) => left.title.localeCompare(right.title, 'ko'));
      const rows = [];
      for (const job of jobs) {
        rows.push(makeJobRow(job));
      }
      table.replaceChildren(...rows);
    } catch (error) {
      if (loadNumber !== latestLoadNumber) {
        return;
      }
      if (!table.querySelector('tr[data-job-id]')) {
        showTableMessage(error.message);
      } else {
        window.showToast(error.message, true);
      }
    }
  }

  async function loadOneJob(jobId) {
    const requestNumber = (jobRequestNumbers.get(jobId) || 0) + 1;
    jobRequestNumbers.set(jobId, requestNumber);

    try {
      const path = `/schedule/api/jobs/${encodeURIComponent(jobId)}`;
      const response = await window.requestJson(path);
      if (jobRequestNumbers.get(jobId) !== requestNumber) {
        return;
      }
      updateJobRow(response.job);
    } catch (error) {
      if (jobRequestNumbers.get(jobId) !== requestNumber) {
        return;
      }
      if (error.status === 404) {
        removeJobRow(jobId);
        return;
      }
      window.showToast(error.message, true);
    }
  }

  function showLiveStatus(message, stateClass) {
    const status = document.querySelector('#job-live-status');
    status.textContent = message;
    status.className = `live-status ${stateClass}`;
  }

  function connectToJobUpdates() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socketAddress = `${protocol}//${window.location.host}/schedule/ws/jobs`;
    const socket = new WebSocket(socketAddress);

    showLiveStatus('실시간 연결 중...', '');

    socket.addEventListener('open', function onConnected() {
      reconnectDelay = 1000;
      showLiveStatus('실시간 연결됨', 'connected');
    });

    socket.addEventListener('message', function onJobListChanged(event) {
      const message = JSON.parse(event.data);
      if (message.type === 'jobs_refresh') {
        loadJobs();
        return;
      }

      if (message.type !== 'jobs_changed') {
        return;
      }

      for (const [jobId, action] of Object.entries(message.changes)) {
        tableVersion += 1;
        if (action === 'deleted') {
          removeJobRow(jobId);
        } else {
          loadOneJob(jobId);
        }
      }
    });

    socket.addEventListener('close', function onDisconnected(event) {
      if (event.code === 1008) {
        showLiveStatus('로그인이 필요합니다', 'reconnecting');
        return;
      }

      showLiveStatus('연결이 끊겨 다시 연결 중...', 'reconnecting');
      window.setTimeout(connectToJobUpdates, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000);
    });
  }

  const editForm = document.querySelector('#job-form');
  if (editForm) {
    editForm.addEventListener('job-form-saved', (event) => {
      loadOneJob(event.detail.jobId);
    });
  }

  const clock = document.querySelector('#live-clock');
  function updateClock() {
    const now = new Date();
    clock.dateTime = now.toISOString();
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('/');
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
    clock.textContent = `${date} ${time}`;
  }
  updateClock();
  window.setInterval(updateClock, 1000);

  document.querySelector('#refresh-jobs').addEventListener('click', loadJobs);
  loadJobs();
  connectToJobUpdates();
})();
