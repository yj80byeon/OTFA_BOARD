// 대시보드 API에서 통계를 받아 차트와 표를 채웁니다.
(() => {
  const dateInput = document.querySelector('#selected-date');
  const daysSelect = document.querySelector('#date-range');
  const refreshButton = document.querySelector('#refresh-dashboard');
  const errorMessage = document.querySelector('#dashboard-error');
  const accessChartElement = document.querySelector('#access-echart');
  const accessChartModeSwitch = document.querySelector('#access-chart-mode-switch');
  const pageAccessMetricSwitch = document.querySelector('#page-access-metric-switch');
  const accessTableFullViewInput = document.querySelector('#access-table-full-view');
  const accessTableHead = document.querySelector('#access-table-head');
  const accessTableCaption = document.querySelector('#access-table-caption');
  const hourlyTableHead = document.querySelector('#hourly-table-head');
  const hourlyTableFullViewInput = document.querySelector('#hourly-table-full-view');
  // 페이지 별칭에는 이름 변경 전(page1/page2, page3.html, page4.html) 과거 로그 값도 함께 남깁니다.
  const knownPageColumns = [
    { label: 'dashboard', pages: ['dashboard.html', 'dashboard', '/dashboard/dashboard'] },
    { label: 'page1', pages: ['job_list.html', 'page1.html', 'page1', '/schedule/job_ui', '/schedule/page1'] },
    { label: 'page2', pages: ['create_job.html', 'page2.html', 'page2', '/schedule/add_job', '/schedule/page2'] },
    { label: 'page3', pages: ['user_list.html', 'page3.html', 'page3', '/user/user_list', '/user/page3', '/app2/page3'] },
    { label: 'page4', pages: ['logs.html', 'page4.html', 'page4', '/log/log_view', '/log/page4', '/app3/page4', '/app2/page4'] },
    { label: '파일관리', pages: ['파일관리'] },
    { label: '과제 관리', pages: ['task_dept.html', 'task_indi.html', '/task_manager/dept', '/task_manager/indi'] },
  ];
  let accessChart;
  let departmentChart;
  let levelChart;
  let dashboardChartResizeObserver;
  let dailyAccessData = [];
  let dailyPageAccessData = [];
  let selectedAccessDate = '';
  let hoveredAccessIndex = -1;
  let hourlyHeatmapData = [];
  let selectedHourlyDate = '';
  let accessChartMode = 'daily';
  let pageAccessMetric = 'unique_users';
  let showAllAccessRows = false;
  let showAllHourlyRows = false;

  function makeCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value === null || value === undefined || value === ''
      ? '—'
      : String(value);
    return cell;
  }

  function showEmptyRow(table, columnCount, message) {
    const row = document.createElement('tr');
    const cell = makeCell(message);
    cell.colSpan = columnCount;
    cell.className = 'empty-state';
    row.append(cell);
    table.replaceChildren(row);
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('ko-KR').format(value || 0);
  }

  function escapeHtml(value) {
    const characters = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return String(value).replace(/[&<>"']/g, (character) => characters[character]);
  }

  function createDailyDateAxis(dailyRows) {
    return {
      type: 'category',
      boundaryGap: false,
      data: dailyRows.map((row) => row.date),
      axisLine: { lineStyle: { color: '#d0d5dd' } },
      axisTick: { alignWithLabel: true },
      axisLabel: {
        interval: 0,
        hideOverlap: false,
        rotate: dailyRows.length > 10 ? 90 : (dailyRows.length > 7 ? 45 : 0),
        color: '#667085',
        fontSize: dailyRows.length > 10 ? 9 : 11,
        margin: 8,
        formatter: (value) => value.slice(5).replace('-', '.'),
      },
    };
  }

  function pageDisplayName(pageName) {
    if (pageName === '파일관리') {
      return pageName;
    }

    const lastSegment = pageName.split('/').pop().replace(/\.html$/i, '');
    if (lastSegment === 'dashboard' || /^page[1-4]$/.test(lastSegment)) {
      return lastSegment;
    }
    return pageName;
  }

  function createPageLabels(pageNames) {
    const displayNames = pageNames.map(pageDisplayName);
    const nameCounts = new Map();
    for (const displayName of displayNames) {
      nameCounts.set(displayName, (nameCounts.get(displayName) || 0) + 1);
    }

    return new Map(pageNames.map((pageName, index) => {
      const displayName = displayNames[index];
      return [pageName, nameCounts.get(displayName) > 1 ? pageName : displayName];
    }));
  }

  function sortPageNames(pageNames, labels) {
    const preferredOrder = ['dashboard', 'page1', 'page2', 'page3', 'page4', '파일관리'];
    return pageNames.sort((first, second) => {
      const firstLabel = labels.get(first);
      const secondLabel = labels.get(second);
      const firstOrder = preferredOrder.indexOf(firstLabel);
      const secondOrder = preferredOrder.indexOf(secondLabel);
      if (firstOrder !== -1 || secondOrder !== -1) {
        if (firstOrder === -1) return 1;
        if (secondOrder === -1) return -1;
        return firstOrder - secondOrder;
      }
      return firstLabel.localeCompare(secondLabel, 'ko-KR');
    });
  }

  function renderTable(tableId, rows, columns, emptyMessage) {
    const table = document.querySelector(`#${tableId}`);
    if (!rows.length) {
      showEmptyRow(table, columns.length, emptyMessage);
      return;
    }

    const tableRows = [];
    for (const item of rows) {
      const row = document.createElement('tr');
      for (const column of columns) {
        row.append(makeCell(column.value(item)));
      }
      tableRows.push(row);
    }
    table.replaceChildren(...tableRows);
  }

  function ensureAccessChart() {
    if (!accessChart) {
      accessChart = window.echarts.init(accessChartElement, null, {
        renderer: 'canvas',
      });
      observeDashboardChart(accessChartElement);
      accessChart.on('updateAxisPointer', handleAccessChartAxisPointer);
      accessChart.getZr().on('click', handleAccessChartCanvasClick);
      accessChart.getZr().on('globalout', () => {
        hoveredAccessIndex = -1;
      });
    } else {
      accessChart.resize();
    }
  }

  function observeDashboardChart(element) {
    if (!window.ResizeObserver) {
      return;
    }
    if (!dashboardChartResizeObserver) {
      dashboardChartResizeObserver = new ResizeObserver(resizeDashboardCharts);
    }
    dashboardChartResizeObserver.observe(element.parentElement);
  }

  function renderRoseChart(chartId, items, labelFor, valueFor) {
    const chartElement = document.querySelector(`#${chartId}`);
    let chart = chartId === 'department-chart' ? departmentChart : levelChart;
    if (!chart) {
      chart = window.echarts.init(chartElement, null, { renderer: 'canvas' });
      if (chartId === 'department-chart') {
        departmentChart = chart;
      } else {
        levelChart = chart;
      }
      observeDashboardChart(chartElement);
    } else {
      chart.resize();
    }

    const labels = items.map(labelFor);
    const option = {
      animationDuration: 300,
      color: ['#5876e8', '#52a886', '#eea34a', '#8e6bd1', '#e76d6d', '#3ca6b7'],
      aria: { enabled: true },
      tooltip: {
        trigger: 'item',
        formatter: (item) =>
          `${escapeHtml(item.name)}: ${formatNumber(item.value)}명 (${item.percent}%)`,
      },
      legend: {
        type: 'scroll',
        orient: 'vertical',
        right: 0,
        top: 'middle',
        height: '82%',
        width: '30%',
        textStyle: { color: '#475467', fontSize: 10 },
        data: labels,
      },
      series: items.length
        ? [{
          name: '사용자',
          type: 'pie',
          roseType: 'radius',
          radius: '55%',
          center: ['30%', '50%'],
          itemStyle: {
            borderRadius: 3,
            borderColor: '#fff',
            borderWidth: 2,
          },
          label: {
            show: true,
            position: 'outside',
            formatter: (item) =>
              `${item.name}: ${formatNumber(item.value)}명`,
            fontSize: 9,
          },
          labelLine: {
            show: true,
            length: 10,
            length2: 8,
          },
          labelLayout: { hideOverlap: false },
          emphasis: {
            label: { fontSize: 10, fontWeight: 'bold' },
            scale: true,
          },
          data: items.map((item, index) => ({
            name: labels[index],
            value: valueFor(item),
          })),
        }]
        : [],
    };

    if (!items.length) {
      option.title = {
        text: '표시할 데이터가 없습니다.',
        left: 'center',
        top: 'middle',
        textStyle: { color: '#667085', fontSize: 13, fontWeight: 'normal' },
      };
      delete option.legend;
    }

    chart.setOption(option, true);
    chartElement.setAttribute(
      'aria-label',
      `${chartId === 'department-chart' ? '부서별' : '권한별'} 사용자 roseType 원형 차트`,
    );
  }

  function renderDailyAccessChart(dailyAccess, selectedDate) {
    ensureAccessChart();

    const selectedDay = dailyAccess.find((row) => row.date === selectedDate);
    const selectedMark = selectedDay
      ? [{
        name: '기준 날짜',
        coord: [selectedDate, selectedDay.unique_users],
      }]
      : [];
    const option = {
      animationDuration: 300,
      color: ['#5876e8', '#526de5'],
      aria: { enabled: true },
      grid: {
        left: 58,
        right: 64,
        top: 48,
        bottom: dailyAccess.length > 10 ? 70 : (dailyAccess.length > 7 ? 62 : 52),
        containLabel: true,
      },
      legend: {
        top: 6,
        data: ['고유 사용자', '활동 기록'],
        textStyle: { color: '#475467', fontSize: 11 },
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          label: { backgroundColor: '#667085' },
        },
        formatter: (items) => {
          const rows = Array.isArray(items) ? items : [items];
          const date = rows[0] ? rows[0].axisValue : '';
          const values = rows.map((item) => {
            const unit = item.seriesName === '고유 사용자' ? '명' : '건';
            return `${item.marker}${item.seriesName}: ${formatNumber(item.value)}${unit}`;
          });
          return `<strong>${date}</strong><br>${values.join('<br>')}`;
        },
      },
      toolbox: {
        right: 8,
        feature: {
          saveAsImage: { title: '이미지 저장' },
        },
      },
      xAxis: createDailyDateAxis(dailyAccess),
      yAxis: [
        {
          type: 'value',
          name: '고유 사용자(명)',
          nameLocation: 'middle',
          nameGap: 44,
          min: 0,
          axisLabel: {
            color: '#667085',
            formatter: (value) => formatNumber(value),
          },
          nameTextStyle: { color: '#667085', fontSize: 10 },
          splitLine: { lineStyle: { color: '#e9edf4' } },
        },
        {
          type: 'value',
          name: '활동 기록(건)',
          nameLocation: 'middle',
          nameGap: 48,
          min: 0,
          axisLabel: {
            color: '#667085',
            formatter: (value) => formatNumber(value),
          },
          nameTextStyle: { color: '#667085', fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '활동 기록',
          type: 'line',
          stack: '활동 기록',
          yAxisIndex: 1,
          smooth: true,
          showSymbol: false,
          triggerLineEvent: true,
          lineStyle: { width: 0 },
          areaStyle: { opacity: 0.8 },
          emphasis: { focus: 'series' },
          data: dailyAccess.map((row) => row.activities),
        },
        {
          name: '고유 사용자',
          type: 'line',
          yAxisIndex: 0,
          smooth: true,
          showSymbol: false,
          triggerLineEvent: true,
          lineStyle: { width: 2.5 },
          emphasis: { focus: 'series' },
          markPoint: {
            symbol: 'circle',
            symbolSize: 8,
            label: { show: false },
            itemStyle: {
              color: '#fff',
              borderColor: '#526de5',
              borderWidth: 2,
            },
            data: selectedMark,
          },
          data: dailyAccess.map((row) => row.unique_users),
        },
      ],
    };

    if (dailyAccess.length === 0) {
      option.title = {
        text: '표시할 데이터가 없습니다.',
        left: 'center',
        top: 'middle',
        textStyle: { color: '#667085', fontSize: 13, fontWeight: 'normal' },
      };
      delete option.xAxis;
      delete option.yAxis;
      delete option.legend;
      delete option.toolbox;
      delete option.series;
    }

    accessChart.setOption(option, true);
    accessChartElement.setAttribute(
      'aria-label',
      `최근 ${dailyAccess.length}일 접속 추이. 일자별 라벨과 기준 날짜 사용자 표시가 포함됩니다.`,
    );
  }

  function renderPageAccessChart(dailyAccess, metric) {
    ensureAccessChart();

    const valuesByPage = new Map();
    for (const day of dailyAccess) {
      for (const page of day.pages) {
        if (!valuesByPage.has(page.page)) {
          valuesByPage.set(page.page, new Map());
        }
        valuesByPage.get(page.page).set(day.date, page[metric]);
      }
    }

    const labels = createPageLabels([...valuesByPage.keys()]);
    const pageNames = sortPageNames([...valuesByPage.keys()], labels);
    const metricName = metric === 'unique_users' ? '고유 사용자' : '방문 횟수';
    const unit = metric === 'unique_users' ? '명' : '회';
    const option = {
      animationDuration: 300,
      color: ['#5876e8', '#52a886', '#eea34a', '#8e6bd1', '#e76d6d', '#3ca6b7'],
      aria: { enabled: true },
      grid: {
        left: 58,
        right: 64,
        top: 52,
        bottom: dailyAccess.length > 10 ? 70 : (dailyAccess.length > 7 ? 62 : 52),
        containLabel: true,
      },
      legend: {
        type: 'scroll',
        top: 6,
        data: pageNames,
        textStyle: { color: '#475467', fontSize: 11 },
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          label: { backgroundColor: '#667085' },
        },
        formatter: (items) => {
          const rows = Array.isArray(items) ? items : [items];
          const date = rows[0] ? rows[0].axisValue : '';
          const values = rows.map((item) =>
            `${item.marker}${escapeHtml(item.seriesName)}: ${formatNumber(item.value)}${unit}`,
          );
          return `<strong>${escapeHtml(date)}</strong><br>${values.join('<br>')}`;
        },
      },
      toolbox: {
        right: 8,
        feature: {
          saveAsImage: { title: '이미지 저장' },
        },
      },
      xAxis: createDailyDateAxis(dailyAccess),
      yAxis: {
        type: 'value',
        name: `${metricName}(${unit})`,
        nameLocation: 'middle',
        nameGap: 44,
        min: 0,
        axisLabel: {
          color: '#667085',
          formatter: (value) => formatNumber(value),
        },
        nameTextStyle: { color: '#667085', fontSize: 10 },
        splitLine: { lineStyle: { color: '#e9edf4' } },
      },
      series: pageNames.map((pageName) => ({
        name: labels.get(pageName),
        type: 'line',
        stack: '페이지별 접속',
        smooth: true,
        showSymbol: false,
        triggerLineEvent: true,
        lineStyle: { width: 0 },
        areaStyle: { opacity: 0.8 },
        emphasis: { focus: 'series' },
        data: dailyAccess.map((day) => {
          const pageValues = valuesByPage.get(pageName);
          return pageValues.has(day.date) ? pageValues.get(day.date) : 0;
        }),
      })),
    };

    if (!pageNames.length) {
      option.title = {
        text: '해당 기간에 페이지 방문 기록이 없습니다.',
        left: 'center',
        top: 'middle',
        textStyle: { color: '#667085', fontSize: 13, fontWeight: 'normal' },
      };
      delete option.legend;
      delete option.toolbox;
      delete option.series;
    }

    accessChart.setOption(option, true);
    accessChartElement.setAttribute(
      'aria-label',
      `기간별 페이지 ${metricName} 영역 그래프. 범례는 페이지 이름입니다.`,
    );
  }

  function renderSelectedAccessChart() {
    pageAccessMetricSwitch.hidden = accessChartMode !== 'pages';
    if (accessChartMode === 'pages') {
      renderPageAccessChart(dailyPageAccessData, pageAccessMetric);
      return;
    }
    renderDailyAccessChart(dailyAccessData, selectedAccessDate);
  }

  function handleAccessChartCanvasClick(event) {
    if (
      !dailyAccessData.length
      || !accessChart.containPixel(
        { gridIndex: 0 },
        [event.offsetX, event.offsetY],
      )
    ) {
      return;
    }

    selectAccessDate(hoveredAccessIndex);
  }

  function handleAccessChartAxisPointer(event) {
    const axisInfo = event.axesInfo
      && event.axesInfo.find((axis) => axis.axisDim === 'x' && axis.axisIndex === 0);
    if (!axisInfo) {
      return;
    }

    const seriesDataIndex = axisInfo.seriesDataIndices
      && axisInfo.seriesDataIndices.find((seriesData) =>
        Number.isInteger(seriesData.dataIndex),
      );
    if (seriesDataIndex) {
      hoveredAccessIndex = seriesDataIndex.dataIndex;
      return;
    }

    const axisValue = axisInfo.value;
    const dataIndex = typeof axisValue === 'number'
      ? Math.round(axisValue)
      : dailyAccessData.findIndex((day) => day.date === String(axisValue));
    hoveredAccessIndex = dataIndex >= 0 && dataIndex < dailyAccessData.length
      ? dataIndex
      : -1;
  }

  function selectAccessDate(dataIndex) {
    const day = dailyAccessData[dataIndex];
    if (!day) {
      return;
    }

    selectedAccessDate = day.date;
    renderAccessTable(
      dailyAccessData,
      dailyPageAccessData,
      selectedAccessDate,
      showAllAccessRows,
    );
    if (accessChartMode === 'daily') {
      renderDailyAccessChart(dailyAccessData, selectedAccessDate);
    }
  }

  function renderAccessTable(
    dailyAccess,
    dailyPageAccess,
    selectedDate,
    showAllRows,
  ) {
    accessTableCaption.textContent = showAllRows
      ? '선택한 기간의 접속 상세'
      : `${selectedDate} 접속 상세`;
    const pages = new Set();
    const knownPageNames = new Set(
      knownPageColumns.flatMap((column) => column.pages),
    );
    const pageVisitsByDate = new Map();
    for (const day of dailyPageAccess) {
      const pageVisits = new Map();
      for (const page of day.pages) {
        pages.add(page.page);
        pageVisits.set(page.page, page.visits);
      }
      pageVisitsByDate.set(day.date, pageVisits);
    }

    const labels = createPageLabels([...pages]);
    const pageNames = sortPageNames(
      [...pages].filter((pageName) => !knownPageNames.has(pageName)),
      labels,
    );
    const headerLabels = [
      '날짜',
      '고유 사용자',
      '활동 기록',
      ...knownPageColumns.map((column) => column.label),
      ...pageNames.map((pageName) => labels.get(pageName)),
    ];
    const headerRow = document.createElement('tr');
    for (const label of headerLabels) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      headerRow.append(cell);
    }
    accessTableHead.replaceChildren(headerRow);

    const rows = dailyAccess.map((day) => ({
      ...day,
      pageVisits: pageVisitsByDate.get(day.date) || new Map(),
    }));
    const visibleRows = showAllRows
      ? rows
      : rows.filter((row) => row.date === selectedDate);
    const columns = [
      { value: (row) => row.date },
      { value: (row) => formatNumber(row.unique_users) },
      { value: (row) => formatNumber(row.activities) },
      ...knownPageColumns.map((column) => ({
        value: (row) => formatNumber(
          column.pages.reduce(
            (total, pageName) => total + (row.pageVisits.get(pageName) || 0),
            0,
          ),
        ),
      })),
      ...pageNames.map((pageName) => ({
        value: (row) => formatNumber(row.pageVisits.get(pageName) || 0),
      })),
    ];
    renderTable(
      'access-table',
      visibleRows,
      columns,
      '해당 기간에 접속 기록이 없습니다.',
    );
    for (const row of document.querySelector('#access-table').rows) {
      if (row.cells[0].textContent === selectedDate) {
        row.classList.add('is-selected-access-date');
        row.setAttribute('aria-current', 'date');
      }
    }
  }

  function renderHourlyHeatmap(days, selectedDate) {
    hourlyHeatmapData = days;
    selectedHourlyDate = days.some((day) => day.date === selectedDate)
      ? selectedDate
      : (days.length ? days[days.length - 1].date : '');
    const chart = document.querySelector('#hourly-chart');
    chart.replaceChildren();

    let maximum = 0;
    for (const day of days) {
      for (const runs of day.hours) {
        maximum = Math.max(maximum, runs);
      }
    }

    chart.setAttribute(
      'aria-label',
      `선택한 기간 ${days.length}일의 날짜별 시간대 작업 실행 횟수`,
    );

    for (const day of days) {
      const totalRuns = day.hours.reduce((total, runs) => total + runs, 0);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'hourly-day-card';
      card.dataset.date = day.date;
      card.classList.toggle('is-selected', day.date === selectedHourlyDate);
      card.setAttribute('aria-pressed', String(day.date === selectedHourlyDate));
      card.setAttribute(
        'aria-label',
        `${day.date}, 하루 작업 실행 ${formatNumber(totalRuns)}회. 선택하면 시간별 상세를 표시합니다.`,
      );
      card.addEventListener('click', () => selectHourlyDate(day.date));

      const heading = document.createElement('span');
      heading.className = 'hourly-day-heading';
      const dateLabel = document.createElement('span');
      dateLabel.className = 'hourly-day-date';
      dateLabel.textContent = day.date.slice(5).replace('-', '/');
      dateLabel.title = day.date;
      const totalLabel = document.createElement('span');
      totalLabel.className = 'hourly-day-total';
      totalLabel.textContent = `${formatNumber(totalRuns)}회`;
      heading.append(dateLabel, totalLabel);

      const cells = document.createElement('span');
      cells.className = 'hourly-day-grid';
      cells.setAttribute('role', 'group');
      cells.setAttribute('aria-label', `${day.date} 시간별 실행 횟수`);

      for (let hour = 0; hour < 24; hour += 1) {
        const runs = day.hours[hour] || 0;
        const level = runs === 0 || maximum === 0
          ? 0
          : Math.min(4, Math.ceil((runs / maximum) * 4));
        const cell = document.createElement('span');
        cell.className = 'hourly-heatmap-cell';
        cell.dataset.level = String(level);
        cell.title = `${day.date} ${String(hour).padStart(2, '0')}시: ${formatNumber(runs)}회`;
        cell.setAttribute(
          'aria-label',
          `${day.date} ${String(hour).padStart(2, '0')}시, ${formatNumber(runs)}회`,
        );

        const hourLabel = document.createElement('span');
        hourLabel.className = 'hourly-cell-hour';
        hourLabel.textContent = String(hour).padStart(2, '0');
        const countLabel = document.createElement('span');
        countLabel.className = 'hourly-cell-count';
        countLabel.textContent = formatNumber(runs);
        cell.append(hourLabel, countLabel);
        cells.append(cell);
      }

      const emptyCell = document.createElement('span');
      emptyCell.className = 'hourly-heatmap-cell is-empty';
      emptyCell.setAttribute('aria-hidden', 'true');
      cells.append(emptyCell);
      card.append(heading, cells);
      chart.append(card);
    }
  }

  function selectHourlyDate(date) {
    selectedHourlyDate = date;
    for (const card of document.querySelectorAll('.hourly-day-card')) {
      const selected = card.dataset.date === date;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    }
    renderHourlyTable();
  }

  function renderHourlyTable() {
    const headerRow = document.createElement('tr');
    const dateHeader = document.createElement('th');
    dateHeader.textContent = '날짜';
    headerRow.append(dateHeader);
    for (let hour = 0; hour < 24; hour += 1) {
      const header = document.createElement('th');
      header.textContent = `${String(hour).padStart(2, '0')}시`;
      headerRow.append(header);
    }
    hourlyTableHead.replaceChildren(headerRow);

    const caption = document.querySelector('#hourly-table-caption');
    caption.textContent = showAllHourlyRows
      ? '선택한 기간의 날짜별·시간별 상세'
      : `${selectedHourlyDate}의 시간별 상세`;

    const rows = showAllHourlyRows
      ? hourlyHeatmapData
      : hourlyHeatmapData.filter((day) => day.date === selectedHourlyDate);
    if (!rows.length) {
      showEmptyRow(
        document.querySelector('#hourly-table'),
        25,
        '작업 실행 기록이 없습니다.',
      );
      return;
    }

    const tableRows = rows.map((day) => {
      const row = document.createElement('tr');
      row.append(makeCell(day.date));
      for (let hour = 0; hour < 24; hour += 1) {
        row.append(makeCell(formatNumber(day.hours[hour] || 0)));
      }
      if (day.date === selectedHourlyDate) {
        row.classList.add('is-selected-hourly-date');
        row.setAttribute('aria-current', 'date');
      }
      return row;
    });
    document.querySelector('#hourly-table').replaceChildren(...tableRows);
  }

  function showSummary(summary) {
    let selectedDayUsers = 0;
    for (const day of summary.daily_access) {
      if (day.date === summary.selected_date) {
        selectedDayUsers = day.unique_users;
        break;
      }
    }
    document.querySelector('#selected-day-users').textContent =
      formatNumber(selectedDayUsers);

    let pageVisits = 0;
    for (const page of summary.page_access) {
      pageVisits += page.visits;
    }
    document.querySelector('#page-visit-count').textContent =
      formatNumber(pageVisits);
    document.querySelector('#job-run-count').textContent =
      formatNumber(summary.runs_today);

    dailyAccessData = summary.daily_access;
    dailyPageAccessData = summary.daily_page_access;
    selectedAccessDate = summary.selected_date;
    renderSelectedAccessChart();
    renderAccessTable(
      dailyAccessData,
      dailyPageAccessData,
      selectedAccessDate,
      showAllAccessRows,
    );

    renderRoseChart(
      'department-chart',
      summary.departments,
      (row) => row.department,
      (row) => row.users,
    );
    renderRoseChart(
      'level-chart',
      summary.levels,
      (row) => row.label,
      (row) => row.users,
    );

    renderHourlyHeatmap(summary.hourly_heatmap, summary.selected_date);
    renderHourlyTable();
    renderTable(
      'job-run-table',
      summary.job_runs,
      [
        { value: (row) => row.title },
        { value: (row) => row.owner },
        { value: (row) => formatNumber(row.runs) },
        { value: (row) => formatNumber(row.successes) },
        { value: (row) => formatNumber(row.failures) },
      ],
      '기준 날짜에 실행된 작업이 없습니다.',
    );
  }

  async function loadDashboard() {
    errorMessage.hidden = true;
    refreshButton.disabled = true;

    const parameters = new URLSearchParams();
    parameters.set('days', daysSelect.value);
    if (dateInput.value) {
      parameters.set('date', dateInput.value);
    }

    try {
      const summary = await window.requestJson(
        `/dashboard/api/summary?${parameters.toString()}`,
      );
      if (!dateInput.value) {
        dateInput.value = summary.selected_date;
      }
      showSummary(summary);
    } catch (error) {
      errorMessage.textContent = `대시보드를 불러오지 못했습니다: ${error.message}`;
      errorMessage.hidden = false;
    } finally {
      refreshButton.disabled = false;
    }
  }

  function resizeDashboardCharts() {
    for (const chart of [accessChart, departmentChart, levelChart]) {
      if (chart) {
        chart.resize();
      }
    }
  }

  for (const button of accessChartModeSwitch.querySelectorAll('button[data-mode]')) {
    button.addEventListener('click', () => {
      accessChartMode = button.dataset.mode;
      for (const modeButton of accessChartModeSwitch.querySelectorAll('button[data-mode]')) {
        const selected = modeButton === button;
        modeButton.setAttribute('aria-pressed', String(selected));
        modeButton.classList.toggle('is-selected', selected);
      }
      renderSelectedAccessChart();
    });
  }

  for (const button of pageAccessMetricSwitch.querySelectorAll('button[data-metric]')) {
    button.addEventListener('click', () => {
      pageAccessMetric = button.dataset.metric;
      for (const metricButton of pageAccessMetricSwitch.querySelectorAll('button[data-metric]')) {
        const selected = metricButton === button;
        metricButton.setAttribute('aria-pressed', String(selected));
        metricButton.classList.toggle('is-selected', selected);
      }
      if (accessChartMode === 'pages') {
        renderSelectedAccessChart();
      }
    });
  }

  accessTableFullViewInput.addEventListener('change', () => {
    showAllAccessRows = accessTableFullViewInput.checked;
    renderAccessTable(
      dailyAccessData,
      dailyPageAccessData,
      selectedAccessDate,
      showAllAccessRows,
    );
  });

  hourlyTableFullViewInput.addEventListener('change', () => {
    showAllHourlyRows = hourlyTableFullViewInput.checked;
    renderHourlyTable();
  });

  refreshButton.addEventListener('click', loadDashboard);
  dateInput.addEventListener('change', loadDashboard);
  daysSelect.addEventListener('change', loadDashboard);
  if (!window.ResizeObserver) {
    window.addEventListener('resize', resizeDashboardCharts);
  }
  loadDashboard();
})();
