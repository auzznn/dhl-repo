const user = JSON.parse(localStorage.getItem('incidentDeskUser') || 'null');
if (!user?.username) {
  window.location.href = '/';
}

const actorBadge = document.getElementById('actorBadge');
const createForm = document.getElementById('createForm');
const filterForm = document.getElementById('filterForm');
const resetFilterBtn = document.getElementById('resetFilterBtn');
const incidentRows = document.getElementById('incidentRows');
const detailForm = document.getElementById('detailForm');
const emptyDetail = document.getElementById('emptyDetail');
const statusBtn = document.getElementById('statusBtn');
const deleteBtn = document.getElementById('deleteBtn');
const aiDraftBtn = document.getElementById('aiDraftBtn');
const attachmentBox = document.getElementById('attachmentBox');
const runRows = document.getElementById('runRows');
const refreshRunsBtn = document.getElementById('refreshRunsBtn');
const toast = document.getElementById('toast');
let aiEnabled = false;

const sourceSelects = [
  document.getElementById('sourceChannel'),
  document.getElementById('detailSource')
];

const prioritySelects = [
  document.getElementById('priority'),
  document.getElementById('detailPriority')
];

const statusSelects = [
  document.getElementById('status'),
  document.getElementById('detailStatus'),
  document.getElementById('filterStatus')
];

let selectedIncidentId = null;

actorBadge.textContent = `${user.username} (${user.role})`;

document.getElementById('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('incidentDeskUser');
  window.location.href = '/';
});

async function init() {
  const meta = await api('/api/meta');
  aiEnabled = Boolean(meta.AI_ENABLED);
  if (!aiEnabled) {
    aiDraftBtn.disabled = true;
    aiDraftBtn.title = 'AI drafting is currently unavailable.';
  }

  fillOptions(sourceSelects, meta.SOURCE_CHANNELS);
  fillOptions(prioritySelects, meta.PRIORITY);
  fillStatusOptions(statusSelects, meta.STATUS);

  await loadIncidents();
  await loadRuns();
}

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const fd = new FormData(createForm);

  try {
    const created = await api('/api/incidents', {
      method: 'POST',
      body: fd,
      isFormData: true
    });

    createForm.reset();
    toastMsg(`Created incident: ${created.title}`);
    await loadIncidents();
  } catch (error) {
    toastMsg(error.message, true);
  }
});

aiDraftBtn.addEventListener('click', async () => {
  const rawText = String(createForm.elements.rawText.value || '').trim();
  if (!rawText) {
    toastMsg('Please provide Raw Text first for AI drafting.', true);
    return;
  }

  try {
    aiDraftBtn.disabled = true;
    aiDraftBtn.textContent = 'Generating...';
    const ai = await api('/api/ai/draft', {
      method: 'POST',
      body: JSON.stringify({ rawText })
    });

    createForm.elements.title.value = ai.title || '';
    createForm.elements.description.value = ai.detailedDescription || ai.summary || '';
    createForm.elements.tags.value = Array.isArray(ai.tags) ? ai.tags.join(', ') : '';
    if (ai.priority) {
      createForm.elements.priority.value = ai.priority;
    }
    toastMsg('AI draft generated and applied.');
  } catch (error) {
    toastMsg(error.message, true);
  } finally {
    aiDraftBtn.disabled = !aiEnabled;
    aiDraftBtn.textContent = 'AI Suggest Draft';
  }
});

filterForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await loadIncidents();
});

resetFilterBtn.addEventListener('click', async () => {
  filterForm.reset();
  await loadIncidents();
});

detailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = detailForm.elements.id.value;
  if (!id) return;

  const body = {
    title: detailForm.elements.title.value,
    description: detailForm.elements.description.value,
    sourceChannel: detailForm.elements.sourceChannel.value,
    priority: detailForm.elements.priority.value,
    status: detailForm.elements.status.value,
    tags: detailForm.elements.tags.value
  };

  try {
    await api(`/api/incidents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
    toastMsg('Incident updated');
    await loadIncidents();
    await openDetail(id);
  } catch (error) {
    toastMsg(error.message, true);
  }
});

statusBtn.addEventListener('click', async () => {
  if (!selectedIncidentId) return;

  try {
    await api(`/api/incidents/${selectedIncidentId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'IN_REVIEW' })
    });
    toastMsg('Status changed to IN_REVIEW');
    await loadIncidents();
    await openDetail(selectedIncidentId);
  } catch (error) {
    toastMsg(error.message, true);
  }
});

deleteBtn.addEventListener('click', async () => {
  if (!selectedIncidentId) return;
  if (!confirm('Delete this incident?')) return;

  try {
    await api(`/api/incidents/${selectedIncidentId}`, { method: 'DELETE' });
    selectedIncidentId = null;
    detailForm.classList.add('hidden');
    emptyDetail.classList.remove('hidden');
    attachmentBox.innerHTML = '';
    toastMsg('Incident deleted');
    await loadIncidents();
  } catch (error) {
    toastMsg(error.message, true);
  }
});

refreshRunsBtn.addEventListener('click', loadRuns);

async function loadIncidents() {
  const query = new URLSearchParams(new FormData(filterForm)).toString();
  const incidents = await api(`/api/incidents${query ? `?${query}` : ''}`);

  incidentRows.innerHTML = '';
  if (!incidents.length) {
    incidentRows.innerHTML = `<tr><td colspan="5">No incidents found.</td></tr>`;
    return;
  }

  incidents.forEach((incident) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(incident.title)}</td>
      <td><span class="status ${incident.status}">${incident.status}</span></td>
      <td>${incident.priority}</td>
      <td>${escapeHtml(incident.creator)}</td>
      <td>${new Date(incident.createdAt).toLocaleString()}</td>
    `;
    tr.addEventListener('click', () => openDetail(incident.id));
    incidentRows.appendChild(tr);
  });
}

async function openDetail(id) {
  const item = await api(`/api/incidents/${id}`);
  selectedIncidentId = id;

  detailForm.classList.remove('hidden');
  emptyDetail.classList.add('hidden');

  detailForm.elements.id.value = item.id;
  detailForm.elements.title.value = item.title;
  detailForm.elements.description.value = item.description;
  detailForm.elements.sourceChannel.value = item.sourceChannel;
  detailForm.elements.priority.value = item.priority;
  detailForm.elements.status.value = item.status;
  detailForm.elements.tags.value = (item.tags || []).join(', ');

  if (item.attachmentPath) {
    attachmentBox.innerHTML = `Attachment: <a target="_blank" href="${item.attachmentPath}">${item.attachmentPath}</a>`;
  } else {
    attachmentBox.textContent = 'No attachment';
  }
}

async function loadRuns() {
  const runs = await api('/api/rpa/runs');
  runRows.innerHTML = '';

  if (!runs.length) {
    runRows.innerHTML = `<tr><td colspan="7">No RPA runs yet.</td></tr>`;
    return;
  }

  runs.forEach((run) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${run.runId}</td>
      <td>${new Date(run.startedAt).toLocaleString()}</td>
      <td>${run.createdCount}</td>
      <td>${run.updatedCount}</td>
      <td>${run.duplicateCount}</td>
      <td>${run.failedCount}</td>
      <td>${run.logPath ? `<code>${escapeHtml(run.logPath)}</code>` : '-'}</td>
    `;
    runRows.appendChild(tr);
  });
}

function fillOptions(selects, values) {
  for (const select of selects) {
    select.innerHTML = '';
    values.forEach((value) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      select.appendChild(opt);
    });
  }
}

function fillStatusOptions(selects, values) {
  selects.forEach((select) => {
    const first = select.id === 'filterStatus' ? [{ value: '', label: 'All Status' }] : [];
    select.innerHTML = '';

    first.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.value;
      opt.textContent = v.label;
      select.appendChild(opt);
    });

    values.forEach((value) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      select.appendChild(opt);
    });
  });
}

async function api(url, options = {}) {
  const headers = {
    'x-user': `${user.username}:${user.role}`,
    ...(!options.isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || `Request failed (${res.status})`);
  }

  return res.json();
}

function toastMsg(message, isError = false) {
  toast.textContent = message;
  toast.classList.remove('hidden', 'error');
  if (isError) {
    toast.classList.add('error');
  }

  setTimeout(() => {
    toast.classList.add('hidden');
  }, 2500);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

init().catch((error) => {
  toastMsg(error.message, true);
});
