// USER_FILE의 작업 파일을 목록화하고 새 Python 파일을 문법 검사 후 저장합니다.
(() => {
  const scriptList = document.querySelector('#script-list');
  const filterInput = document.querySelector('#script-filter');
  const editorTitle = document.querySelector('#editor-title');
  const editorHint = document.querySelector('#editor-hint');
  const editorStatus = document.querySelector('#editor-status');
  const filenameField = document.querySelector('#script-filename-field');
  const filenameInput = document.querySelector('#script-filename');
  const filenameHint = document.querySelector('#script-filename-hint');
  const codeInput = document.querySelector('#script-code');
  const editorActions = document.querySelector('#script-editor-actions');
  const editButton = document.querySelector('#edit-script');
  const addButton = document.querySelector('#add-script');
  const refreshButton = document.querySelector('#refresh-scripts');
  const testButton = document.querySelector('#test-script');
  const saveButton = document.querySelector('#save-script');
  const cancelButton = document.querySelector('#cancel-script');

  let isCreating = false;
  let isEditing = false;
  let selectedFilename = '';
  let returnFilename = '';
  let originalFilename = '';
  let originalCode = '';
  let selectionRequest = 0;
  let inputVersion = 0;
  let validatedCode = null;
  let validatedFilename = null;
  let availableScripts = [];

  function setStatus(message, state = '') {
    editorStatus.textContent = message;
    if (state) {
      editorStatus.dataset.state = state;
    } else {
      delete editorStatus.dataset.state;
    }
  }

  function isEditorActive() {
    return isCreating || isEditing;
  }

  function setEditingControlsEnabled(enabled) {
    testButton.disabled = !enabled;
    cancelButton.disabled = !enabled;
    if (!enabled) {
      saveButton.disabled = true;
    }
  }

  function hasUnsavedChanges() {
    if (isCreating) {
      return Boolean(filenameInput.value || codeInput.value);
    }
    return isEditing
      && (filenameInput.value !== originalFilename || codeInput.value !== originalCode);
  }

  function resetValidation() {
    inputVersion += 1;
    validatedCode = null;
    validatedFilename = null;
    saveButton.disabled = true;
  }

  function invalidateValidation() {
    resetValidation();
    if (isEditorActive()) {
      setStatus('내용이 변경되었습니다. 다시 문법 검사를 해주세요.');
    }
  }

  function updateFilenameConflict() {
    const filename = filenameInput.value.trim().toLowerCase();
    const ignoredFilename = isEditing ? originalFilename.toLowerCase() : '';
    const hasConflict = Boolean(filename)
      && (isCreating || isEditing)
      && availableScripts.some((availableFilename) => {
        const existingFilename = availableFilename.toLowerCase();
        return existingFilename === filename
          && existingFilename !== ignoredFilename;
      });

    filenameInput.classList.toggle('is-duplicate', hasConflict);
    filenameInput.setAttribute('aria-invalid', String(hasConflict));
    filenameHint.textContent = hasConflict
      ? '이미 존재하는 파일 이름입니다.'
      : '영문자, 한글, 숫자 등을 사용하고 .py 확장자를 포함하세요.';
    if (hasConflict) {
      filenameHint.dataset.state = 'error';
    } else {
      delete filenameHint.dataset.state;
    }
  }

  function renderScriptOptions(preferredFilename = '') {
    const keyword = filterInput.value.trim().toLocaleLowerCase();
    const visibleScripts = availableScripts.filter((filename) =>
      filename.toLocaleLowerCase().includes(keyword),
    );
    scriptList.replaceChildren();

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.textContent = visibleScripts.length
      ? '파일을 선택하세요'
      : keyword
        ? '검색 결과가 없습니다'
        : '등록된 파일이 없습니다';
    placeholder.selected = true;
    scriptList.append(placeholder);

    for (const filename of visibleScripts) {
      const option = document.createElement('option');
      option.value = filename;
      option.textContent = filename;
      scriptList.append(option);
    }

    scriptList.disabled = visibleScripts.length === 0;
    if (visibleScripts.includes(preferredFilename)) {
      scriptList.value = preferredFilename;
    }
    return scriptList.value;
  }

  function showNoScript(message) {
    selectionRequest += 1;
    selectedFilename = '';
    scriptList.value = '';
    editButton.disabled = true;
    setEditingControlsEnabled(false);
    filenameField.hidden = true;
    filenameInput.value = '';
    filenameInput.readOnly = true;
    updateFilenameConflict();
    editorActions.hidden = true;
    editorTitle.textContent = '파일을 선택하세요';
    editorHint.textContent = '선택한 파일의 내용이 여기에 표시됩니다.';
    codeInput.value = '';
    codeInput.readOnly = true;
    setStatus(message);
  }

  async function selectScript(filename) {
    if (isEditorActive() && hasUnsavedChanges()) {
      if (!window.confirm('수정 중인 내용을 취소하고 선택한 파일을 열까요?')) {
        scriptList.value = selectedFilename;
        return;
      }
    }

    resetValidation();
    setEditingControlsEnabled(false);
    if (![...scriptList.options].some((option) => option.value === filename)) {
      filterInput.value = '';
      renderScriptOptions(filename);
    }
    isCreating = false;
    isEditing = false;
    returnFilename = '';
    originalFilename = '';
    originalCode = '';
    filenameField.hidden = false;
    editorActions.hidden = true;
    editButton.disabled = true;
    codeInput.readOnly = true;
    selectedFilename = filename;
    scriptList.value = filename;
    filenameInput.value = filename;
    filenameInput.readOnly = true;
    updateFilenameConflict();
    editorTitle.textContent = filename;
    editorHint.textContent = 'USER_FILE에 저장된 Python 파일입니다.';
    codeInput.value = '';
    setStatus('파일을 불러오는 중입니다.');

    const requestId = ++selectionRequest;
    try {
      const result = await window.requestJson(
        `/files/api/scripts/${encodeURIComponent(filename)}`,
      );
      if (requestId !== selectionRequest) {
        return;
      }
      codeInput.value = result.code;
      editButton.disabled = false;
      setStatus('');
    } catch (error) {
      if (requestId === selectionRequest) {
        setStatus(`파일을 불러오지 못했습니다: ${error.message}`, 'error');
      }
    }
  }

  async function loadScripts(preferredFilename = '') {
    const loading = document.createElement('option');
    loading.value = '';
    loading.textContent = '파일 목록을 불러오는 중입니다.';
    loading.selected = true;
    scriptList.replaceChildren(loading);
    scriptList.disabled = true;

    try {
      const result = await window.requestJson('/files/api/scripts');
      availableScripts = result.scripts;
      const target = renderScriptOptions(
        availableScripts.includes(preferredFilename) ? preferredFilename : '',
      );
      if (!result.scripts.length) {
        showNoScript('추가 버튼을 눌러 새 작업 파일을 작성할 수 있습니다.');
        return;
      }

      if (target) {
        await selectScript(target);
      } else {
        showNoScript(
          filterInput.value.trim()
            ? '검색 조건에 맞는 파일이 없습니다.'
            : '파일을 선택하세요.',
        );
      }
    } catch (error) {
      const failure = document.createElement('option');
      failure.value = '';
      failure.textContent = `파일 목록을 불러오지 못했습니다: ${error.message}`;
      failure.selected = true;
      scriptList.replaceChildren(failure);
      scriptList.disabled = true;
      showNoScript('파일 목록을 불러오지 못했습니다.');
      setStatus(error.message, 'error');
    }
  }

  function startCreating() {
    if (isEditorActive() && hasUnsavedChanges()) {
      if (!window.confirm('수정 중인 내용을 취소하고 새 파일을 작성할까요?')) {
        return;
      }
    }

    const previousFilename = isCreating ? returnFilename : selectedFilename;
    resetValidation();
    isCreating = true;
    isEditing = false;
    setEditingControlsEnabled(true);
    returnFilename = previousFilename;
    originalFilename = '';
    originalCode = '';
    selectedFilename = '';
    scriptList.value = '';
    editButton.disabled = true;
    filenameField.hidden = false;
    editorActions.hidden = false;
    filenameInput.value = '';
    filenameInput.readOnly = false;
    updateFilenameConflict();
    codeInput.value = '';
    codeInput.readOnly = false;
    editorTitle.textContent = '새 작업 파일';
    editorHint.textContent = '저장 전에 Python 문법 검사를 통과해야 합니다.';
    setStatus('파일 이름과 Python 코드를 입력한 뒤 문법 검사를 해주세요.');
    filenameInput.focus();
  }

  function startEditing() {
    if (!selectedFilename || isEditorActive()) {
      return;
    }

    resetValidation();
    isEditing = true;
    setEditingControlsEnabled(true);
    originalFilename = selectedFilename;
    originalCode = codeInput.value;
    editButton.disabled = true;
    filenameField.hidden = false;
    filenameInput.value = selectedFilename;
    filenameInput.readOnly = false;
    updateFilenameConflict();
    codeInput.readOnly = false;
    editorActions.hidden = false;
    editorTitle.textContent = `편집: ${selectedFilename}`;
    editorHint.textContent = '코드와 파일명을 수정한 뒤 문법 검사 후 저장하세요.';
    setStatus('편집한 내용은 문법 검사를 통과해야 저장할 수 있습니다.');
    filenameInput.focus();
  }

  async function testScript() {
    if (!isEditorActive()) {
      return;
    }
    const filename = filenameInput.value.trim();
    const code = codeInput.value;
    const version = inputVersion;
    testButton.disabled = true;
    saveButton.disabled = true;
    setStatus('Python 문법을 검사하고 있습니다.');

    try {
      await window.requestJson('/files/api/scripts/validate', {
        method: 'POST',
        body: JSON.stringify({ filename, code }),
      });
      if (
        !isEditorActive()
        || version !== inputVersion
        || filename !== filenameInput.value.trim()
        || code !== codeInput.value
      ) {
        return;
      }
      validatedCode = code;
      validatedFilename = filename;
      saveButton.disabled = false;
      setStatus('문법 검사에 통과했습니다. 저장할 수 있습니다.', 'success');
    } catch (error) {
      if (version === inputVersion) {
        validatedCode = null;
        validatedFilename = null;
        setStatus(`문법 검사 실패: ${error.message}`, 'error');
      }
    } finally {
      testButton.disabled = !isEditorActive();
    }
  }

  async function saveScript() {
    if (!isEditorActive()) {
      return;
    }
    const filename = filenameInput.value.trim();
    const code = codeInput.value;
    if (validatedCode !== code || validatedFilename !== filename) {
      saveButton.disabled = true;
      setStatus('저장 전에 현재 내용의 문법 검사를 해주세요.', 'error');
      return;
    }

    testButton.disabled = true;
    saveButton.disabled = true;
    cancelButton.disabled = true;
    addButton.disabled = true;
    refreshButton.disabled = true;
    scriptList.disabled = true;
    filterInput.disabled = true;
    filenameInput.disabled = true;
    codeInput.disabled = true;
    setStatus('파일을 저장하고 있습니다.');
    try {
      const url = isCreating
        ? '/files/api/scripts'
        : `/files/api/scripts/${encodeURIComponent(originalFilename)}`;
      const result = await window.requestJson(url, {
        method: isCreating ? 'POST' : 'PUT',
        body: JSON.stringify({ filename, code }),
      });
      isCreating = false;
      isEditing = false;
      selectedFilename = result.filename;
      returnFilename = '';
      originalFilename = '';
      originalCode = '';
      filenameField.hidden = true;
      filenameInput.readOnly = true;
      codeInput.readOnly = true;
      editorActions.hidden = true;
      editButton.disabled = false;
      filterInput.value = '';
      window.showToast('Python 파일을 저장했습니다.');
      await loadScripts(result.filename);
    } catch (error) {
      setStatus(`파일을 저장하지 못했습니다: ${error.message}`, 'error');
    } finally {
      filenameInput.disabled = false;
      codeInput.disabled = false;
      setEditingControlsEnabled(isEditorActive());
      addButton.disabled = false;
      refreshButton.disabled = false;
      filterInput.disabled = false;
      if (isEditorActive()) {
        renderScriptOptions(selectedFilename);
      }
      if (isEditorActive()) {
        saveButton.disabled = false;
      }
    }
  }

  function cancelEditing() {
    if (isEditing) {
      resetValidation();
      isEditing = false;
      setEditingControlsEnabled(false);
      filenameField.hidden = false;
      filenameInput.value = originalFilename;
      filenameInput.readOnly = true;
      updateFilenameConflict();
      codeInput.value = originalCode;
      codeInput.readOnly = true;
      editorActions.hidden = true;
      if (![...scriptList.options].some((option) => option.value === originalFilename)) {
        filterInput.value = '';
        renderScriptOptions(originalFilename);
      }
      scriptList.value = originalFilename;
      editorTitle.textContent = originalFilename;
      editorHint.textContent = 'USER_FILE에 저장된 Python 파일입니다.';
      editButton.disabled = false;
      originalFilename = '';
      originalCode = '';
      setStatus('편집을 취소했습니다.');
      return;
    }

    isCreating = false;
    resetValidation();
    setEditingControlsEnabled(false);
    if (returnFilename) {
      const filename = returnFilename;
      returnFilename = '';
      selectScript(filename);
      return;
    }
    returnFilename = '';
    filenameField.hidden = true;
    editorActions.hidden = true;
    filenameInput.value = '';
    filenameInput.readOnly = true;
    updateFilenameConflict();
    codeInput.value = '';
    codeInput.readOnly = true;
    editButton.disabled = true;
    editorTitle.textContent = '파일을 선택하세요';
    editorHint.textContent = '선택한 파일의 내용이 여기에 표시됩니다.';
    setStatus('파일 추가를 취소했습니다.');
  }

  filterInput.addEventListener('input', () => {
    const previousSelection = selectedFilename;
    const visibleSelection = renderScriptOptions(previousSelection);
    if (previousSelection && !visibleSelection && !isEditorActive()) {
      showNoScript('현재 검색 결과에 선택된 파일이 없습니다. 파일을 선택하세요.');
    }
  });
  scriptList.addEventListener('change', () => {
    if (scriptList.value) {
      selectScript(scriptList.value);
    }
  });
  editButton.addEventListener('click', startEditing);
  addButton.addEventListener('click', startCreating);
  refreshButton.addEventListener('click', () => {
    if (isEditorActive()) {
      if (hasUnsavedChanges()
        && !window.confirm('수정 중인 내용을 취소하고 파일 목록을 새로고침할까요?')) {
        return;
      }
      if (isEditing) {
        selectedFilename = originalFilename;
      } else {
        selectedFilename = returnFilename;
      }
      isCreating = false;
      isEditing = false;
      returnFilename = '';
      originalFilename = '';
      originalCode = '';
      resetValidation();
      setEditingControlsEnabled(false);
      filenameField.hidden = true;
      editorActions.hidden = true;
      filenameInput.readOnly = true;
      codeInput.readOnly = true;
    }
    loadScripts(selectedFilename);
  });
  testButton.addEventListener('click', testScript);
  saveButton.addEventListener('click', saveScript);
  cancelButton.addEventListener('click', cancelEditing);
  filenameInput.addEventListener('input', () => {
    invalidateValidation();
    updateFilenameConflict();
  });
  codeInput.addEventListener('input', invalidateValidation);

  loadScripts();
})();
