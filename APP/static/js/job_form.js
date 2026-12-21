// 작업 추가/수정 폼을 페이지와 목록 모달에서 함께 사용합니다.
(() => {
  const form = document.querySelector('#job-form');
  const fileSelect = form.querySelector('#job-file');
  const cronFields = form.querySelector('#cron-fields');
  const intervalFields = form.querySelector('#interval-fields');
  const dialog = form.closest('dialog');
  let jobId = new URLSearchParams(window.location.search).get('job_id');

  function input(name) {
    return form.elements.namedItem(name);
  }

  function updateScheduleFields() {
    const type = input('type').value;
    cronFields.hidden = type !== 'cron';
    intervalFields.hidden = type !== 'interval';
  }

  async function loadScripts() {
    const scriptsResponse = await window.requestJson('/schedule/api/scripts');
    const scripts = scriptsResponse.scripts;
    fileSelect.replaceChildren();
    for (const filename of scripts) {
      const option = document.createElement('option');
      option.value = filename;
      option.textContent = filename;
      fileSelect.append(option);
    }
    if (!scripts.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'USER_FILE 폴더에 .py 파일이 없습니다.';
      fileSelect.append(option);
      fileSelect.disabled = true;
      form.querySelector('button[type="submit"]').disabled = true;
      window.showToast('USER_FILE 폴더에 실행할 .py 파일을 추가해 주세요.', true);
    }
  }

  const scriptsReady = loadScripts();

  function fillJob(job) {
    const title = document.querySelector('#form-title');
    if (title) {
      title.textContent = '작업 수정';
    }
    input('title').value = job.title;
    fileSelect.value = job.job_file;
    input('cron_hour').value = job.cron_hour;
    input('cron_minute').value = job.cron_minute;
    input('interval_hour').value = job.interval_hour;
    input('interval_minute').value = job.interval_minute;
    input('inUse').checked = job.inUse === 'Y';
    form.querySelector(`[name="type"][value="${job.type}"]`).checked = true;
    updateScheduleFields();
  }

  async function loadJob(targetJobId) {
    const response = await window.requestJson(
      `/schedule/api/jobs/${encodeURIComponent(targetJobId)}`,
    );
    if (!response.job) {
      throw new Error('작업을 찾을 수 없거나 수정 권한이 없습니다.');
    }
    fillJob(response.job);
  }

  async function loadForm() {
    try {
      await scriptsReady;
      if (jobId) {
        await loadJob(jobId);
      }
    } catch (error) {
      window.showToast(error.message, true);
    }
  }

  window.openJobEditDialog = async (targetJobId) => {
    if (!dialog) {
      window.location.assign(
        `/schedule/add_job?job_id=${encodeURIComponent(targetJobId)}`,
      );
      return;
    }

    try {
      await scriptsReady;
      await loadJob(targetJobId);
      jobId = targetJobId;
      dialog.showModal();
      input('title').focus();
    } catch (error) {
      window.showToast(error.message, true);
    }
  };

  form.querySelectorAll('[name="type"]').forEach((radio) => {
    radio.addEventListener('change', updateScheduleFields);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const data = {};
    for (const [fieldName, fieldValue] of formData.entries()) {
      data[fieldName] = fieldValue;
    }

    const payload = {
      title: data.title,
      job_file: data.job_file,
      type: data.type,
      cron_hour: Number(data.cron_hour),
      cron_minute: Number(data.cron_minute),
      interval_hour: Number(data.interval_hour),
      interval_minute: Number(data.interval_minute),
      inUse: input('inUse').checked,
    };
    try {
      const path = jobId
        ? `/schedule/api/jobs/${encodeURIComponent(jobId)}`
        : '/schedule/api/jobs';
      await window.requestJson(path, {
        method: jobId ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });

      if (dialog) {
        form.dispatchEvent(
          new CustomEvent('job-form-saved', { detail: { jobId } }),
        );
        dialog.close();
      } else {
        window.location.assign('/schedule/job_ui');
      }
    } catch (error) {
      window.showToast(error.message, true);
    }
  });

  if (dialog) {
    const closeButton = document.querySelector('#close-job-edit');
    const cancelButton = form.querySelector('#cancel-job-edit');
    closeButton.addEventListener('click', () => dialog.close());
    cancelButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      jobId = null;
      form.reset();
      updateScheduleFields();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        dialog.close();
      }
    });
  }

  updateScheduleFields();
  loadForm();
})();