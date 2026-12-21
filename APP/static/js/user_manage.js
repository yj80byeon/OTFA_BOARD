// 관리자 화면에서 사용자 목록을 표시하고 새 계정을 만듭니다.
(() => {
  const table = document.querySelector('#users-table');
  const form = document.querySelector('#user-form');
  const formPanel = document.querySelector('.user-form-panel');
  const formPanelSummary = formPanel.querySelector('summary');
  const formPanelContent = formPanel.querySelector('.user-form-content');
  const isSuper = document.body.dataset.userLevel === 'super';
  let formPanelAnimation = null;
  let formPanelIsClosing = false;
  const levels = [
    { value: 'general', label: '일반 사용자' },
    { value: 'admin', label: '관리자' },
    { value: 'super', label: '최고 관리자' },
  ];

  formPanelSummary.addEventListener('click', (event) => {
    event.preventDefault();
    const opening = !formPanel.open || formPanelIsClosing;
    const startHeight = formPanelContent.getBoundingClientRect().height;
    const currentOpacity = Number.parseFloat(
      window.getComputedStyle(formPanelContent).opacity,
    );
    const startOpacity = opening && !formPanelIsClosing
      ? 0
      : currentOpacity;

    if (formPanelAnimation) {
      formPanelAnimation.cancel();
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      formPanel.open = opening;
      formPanel.classList.remove('is-closing');
      formPanelAnimation = null;
      formPanelIsClosing = false;
      return;
    }

    if (opening) {
      formPanel.open = true;
    }

    formPanel.classList.toggle('is-closing', !opening);
    const endHeight = opening ? formPanelContent.scrollHeight : 0;
    formPanelIsClosing = !opening;
    const animation = formPanelContent.animate(
      [
        { height: `${startHeight}px`, opacity: startOpacity },
        { height: `${endHeight}px`, opacity: opening ? 1 : 0 },
      ],
      { duration: 240, easing: 'ease-in-out' },
    );
    formPanelAnimation = animation;
    animation.onfinish = () => {
      if (formPanelAnimation !== animation) {
        return;
      }
      if (!opening) {
        formPanel.open = false;
        formPanel.classList.remove('is-closing');
      }
      formPanelAnimation = null;
      formPanelIsClosing = false;
    };
  });

  function textCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value || '—';
    return cell;
  }

  function getLevelLabel(levelValue) {
    for (const level of levels) {
      if (level.value === levelValue) {
        return level.label;
      }
    }
    return levelValue;
  }

  async function loadUsers() {
    // 새 목록을 그리기 전에 이전 행을 지웁니다.
    table.replaceChildren();
    try {
      const response = await window.requestJson('/user/api/users');
      const users = response.users;
      if (!users.length) {
        const row = document.createElement('tr');
        const empty = textCell('등록된 사용자가 없습니다.');
        empty.colSpan = 7;
        empty.className = 'empty-state';
        row.append(empty);
        table.append(row);
        return;
      }

      // 사용자 한 명씩 표의 한 행으로 표시합니다.
      for (const user of users) {
        const row = document.createElement('tr');
        row.append(textCell(user.id), textCell(user.name), textCell(user.dept));
        const emailCell = document.createElement('td');
        const emailInput = document.createElement('input');
        emailInput.type = 'email';
        emailInput.maxLength = 254;
        emailInput.value = user.email || '';
        emailInput.setAttribute('aria-label', `${user.id} 이메일`);
        emailCell.append(emailInput);
        const emailStatus = document.createElement('small');
        emailStatus.className = 'table-subtitle';
        emailStatus.textContent =
          user.email_verified === 'Y' ? '인증됨' : '미등록 또는 미인증';
        emailCell.append(emailStatus);
        row.append(emailCell);
        const levelCell = document.createElement('td');
        if (isSuper) {
          const select = document.createElement('select');
          select.setAttribute('aria-label', `${user.id} 권한`);
          for (const level of levels) {
            const option = document.createElement('option');
            option.value = level.value;
            option.textContent = level.label;
            option.selected = user.level === level.value;
            select.append(option);
          }
          levelCell.append(select);
        } else {
          levelCell.textContent = getLevelLabel(user.level);
        }
        row.append(levelCell, textCell(user.cre_date));

        const actionsCell = document.createElement('td');
        const actions = document.createElement('div');
        actions.className = 'actions-cell';
        const saveEmail = document.createElement('button');
        saveEmail.type = 'button';
        saveEmail.className = 'button button-small button-quiet';
        saveEmail.textContent = '이메일 저장';
        saveEmail.addEventListener('click', async function saveUserEmail() {
          try {
            const userUrl = `/user/api/users/${encodeURIComponent(user.id)}/email`;
            await window.requestJson(userUrl, {
              method: 'PATCH',
              body: JSON.stringify({ email: emailInput.value }),
            });
            window.showToast('이메일을 저장했습니다. 관리자가 확인한 주소로 인증 처리했습니다.');
            await loadUsers();
          } catch (error) {
            window.showToast(error.message, true);
          }
        });
        actions.append(saveEmail);
        if (isSuper) {
          const save = document.createElement('button');
          save.type = 'button';
          save.className = 'button button-small button-quiet';
          save.textContent = '권한 저장';
          save.addEventListener('click', async function saveUserLevel() {
            // 선택된 권한을 서버에 보내 DB 값을 수정합니다.
            try {
              const userUrl = `/user/api/users/${encodeURIComponent(user.id)}`;
              const selectedLevel = levelCell.querySelector('select').value;
              await window.requestJson(userUrl, {
                method: 'PATCH',
                body: JSON.stringify({ level: selectedLevel }),
              });
              window.showToast('사용자 권한을 변경했습니다.');
            } catch (error) {
              window.showToast(error.message, true);
            }
          });
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'button button-small button-danger';
          remove.textContent = '삭제';
          remove.disabled = user.id === document.body.dataset.userId;
          remove.addEventListener('click', async function deleteUser() {
            // 삭제 전 확인창을 보여 실수로 지우는 것을 방지합니다.
            if (!window.confirm(`${user.name} 계정을 삭제할까요?`)) {
              return;
            }
            try {
              const userUrl = `/user/api/users/${encodeURIComponent(user.id)}`;
              await window.requestJson(userUrl, { method: 'DELETE' });
              window.showToast('사용자를 삭제했습니다.');
              await loadUsers();
            } catch (error) {
              window.showToast(error.message, true);
            }
          });
          actions.append(save, remove);
        }
        actionsCell.append(actions);
        row.append(actionsCell);
        table.append(row);
      }
    } catch (error) {
      // 사용자를 가져오지 못한 경우 오류 내용을 표에 보여줍니다.
      const row = document.createElement('tr');
      const message = textCell(error.message);
      message.colSpan = 7;
      message.className = 'empty-state';
      row.append(message);
      table.append(row);
    }
  }

  if (!isSuper) {
    // 일반 관리자에게는 일반 사용자만 만들 수 있게 선택을 제한합니다.
    form.elements.level.value = 'general';
    form.elements.level.disabled = true;
  }
  form.addEventListener('submit', async function createUser(event) {
    event.preventDefault();

    // 폼 입력값을 서버에 보낼 사전으로 변환합니다.
    const formData = new FormData(form);
    const data = {};
    for (const [fieldName, fieldValue] of formData.entries()) {
      data[fieldName] = fieldValue;
    }

    if (!isSuper) {
      data.level = 'general';
    }
    try {
      await window.requestJson('/user/api/users', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      form.reset();
      window.showToast('사용자 계정을 생성하고 가입 정보를 이메일로 보냈습니다.');
      // 새 사용자가 표에 바로 나타나도록 목록을 다시 가져옵니다.
      await loadUsers();
    } catch (error) {
      window.showToast(error.message, true);
    }
  });
  document.querySelector('#refresh-users').addEventListener(
    'click',
    function refreshUsers() {
      loadUsers();
    },
  );
  loadUsers();
})();