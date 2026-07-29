const $ = (id) => document.getElementById(id);
const SESSION_KEY = 'statico.session';

const el = {
  auth: $('auth'),
  authForm: $('auth-form'),
  authError: $('auth-error'),
  username: $('username'),
  password: $('password'),
  logout: $('logout'),
  dashboard: $('dashboard'),
  form: $('upload-form'),
  dropzone: $('dropzone'),
  file: $('file'),
  fileName: $('file-name'),
  fileSize: $('file-size'),
  slug: $('slug'),
  overwrite: $('overwrite'),
  publish: $('publish'),
  progress: $('progress'),
  bar: $('bar'),
  uploadError: $('upload-error'),
  uploadOk: $('upload-ok'),
  limits: $('limits'),
  sites: $('sites'),
  refresh: $('refresh'),
  prefixHint: $('prefix-hint'),
};

let session = localStorage.getItem(SESSION_KEY) || '';
let selectedFile = null;

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

const formatDate = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });

function show(node, visible) {
  node.hidden = !visible;
}

function flash(node, message, ms = 6000) {
  node.textContent = message;
  show(node, Boolean(message));
  if (message) setTimeout(() => show(node, false), ms);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { ...(options.headers || {}), 'x-session-token': session },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ---------- auth ---------- */

async function boot() {
  const cfg = await fetch('/api/config').then((r) => r.json());
  el.prefixHint.textContent = `${cfg.sitePrefix}/`;
  el.limits.textContent = `Max ${cfg.maxUploadMb} MB zip · ${cfg.maxExtractedMb} MB extracted · ${cfg.maxFiles} files`;

  if (session) {
    try {
      await api('/api/session');
      return enterDashboard();
    } catch {
      session = '';
      localStorage.removeItem(SESSION_KEY);
    }
  }
  show(el.auth, true);
}

el.authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = el.username.value.trim();
  const password = el.password.value;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Sign-in failed (${res.status})`);

    session = data.token;
    localStorage.setItem(SESSION_KEY, session);
    el.password.value = '';
    show(el.auth, false);
    enterDashboard();
  } catch (err) {
    flash(el.authError, err.message);
  }
});

el.logout.addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  localStorage.removeItem(SESSION_KEY);
  location.reload();
});

function enterDashboard() {
  show(el.dashboard, true);
  show(el.logout, true);
  loadSites();
}

/* ---------- file selection ---------- */

function setFile(file) {
  if (!file) return;
  if (!/\.zip$/i.test(file.name)) {
    flash(el.uploadError, 'Only .zip archives are accepted.');
    return;
  }
  selectedFile = file;
  el.fileName.textContent = file.name;
  el.fileSize.textContent = formatBytes(file.size);
  show(el.dropzone.querySelector('.dz-idle'), false);
  show(el.dropzone.querySelector('.dz-file'), true);
}

el.dropzone.addEventListener('click', () => el.file.click());
el.dropzone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    el.file.click();
  }
});
el.file.addEventListener('change', () => setFile(el.file.files[0]));

['dragenter', 'dragover'].forEach((type) =>
  el.dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    el.dropzone.classList.add('dragging');
  })
);
['dragleave', 'drop'].forEach((type) =>
  el.dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    el.dropzone.classList.remove('dragging');
  })
);
el.dropzone.addEventListener('drop', (event) => setFile(event.dataTransfer.files[0]));

/* ---------- upload ---------- */

el.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!selectedFile) return flash(el.uploadError, 'Choose a .zip file first.');

  const body = new FormData();
  body.append('archive', selectedFile);
  if (el.slug.value.trim()) body.append('slug', el.slug.value.trim().toLowerCase());
  if (el.overwrite.checked) body.append('overwrite', 'true');

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/sites');
  xhr.setRequestHeader('x-admin-token', token);

  el.publish.disabled = true;
  show(el.progress, true);
  el.bar.style.width = '0%';
  show(el.uploadError, false);
  show(el.uploadOk, false);

  xhr.upload.addEventListener('progress', (e) => {
    if (e.lengthComputable) el.bar.style.width = `${(e.loaded / e.total) * 95}%`;
  });

  xhr.addEventListener('load', () => {
    el.bar.style.width = '100%';
    el.publish.disabled = false;
    let data = {};
    try {
      data = JSON.parse(xhr.responseText);
    } catch {
      /* non-JSON response */
    }
    setTimeout(() => show(el.progress, false), 400);

    if (xhr.status >= 200 && xhr.status < 300) {
      flash(el.uploadOk, `${data.replaced ? 'Updated' : 'Published'} → ${data.site.url}`, 10000);
      resetForm();
      loadSites();
    } else {
      flash(el.uploadError, data.error || `Upload failed (${xhr.status})`);
    }
  });

  xhr.addEventListener('error', () => {
    el.publish.disabled = false;
    show(el.progress, false);
    flash(el.uploadError, 'Network error during upload.');
  });

  xhr.send(body);
});

function resetForm() {
  selectedFile = null;
  el.file.value = '';
  el.slug.value = '';
  el.overwrite.checked = false;
  show(el.dropzone.querySelector('.dz-idle'), true);
  show(el.dropzone.querySelector('.dz-file'), false);
}

/* ---------- site list ---------- */

async function loadSites() {
  try {
    const { sites } = await api('/api/sites');
    render(sites);
  } catch (err) {
    el.sites.innerHTML = '';
    flash(el.uploadError, err.message);
  }
}

function render(sites) {
  el.sites.replaceChildren();
  if (sites.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Nothing published yet.';
    el.sites.append(empty);
    return;
  }

  for (const site of sites) {
    const row = document.createElement('div');
    row.className = 'site';

    const info = document.createElement('div');
    info.className = 'info';
    const link = document.createElement('a');
    link.className = 'slug';
    link.href = site.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = site.slug;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${site.fileCount} files · ${formatBytes(site.bytes)} · entry ${site.entry} · updated ${formatDate(site.updatedAt)}`;
    info.append(link, meta);

    const buttons = document.createElement('div');
    buttons.className = 'buttons';

    const copy = document.createElement('button');
    copy.textContent = 'Copy URL';
    copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(site.url);
      copy.textContent = 'Copied';
      setTimeout(() => (copy.textContent = 'Copy URL'), 1500);
    });

    const update = document.createElement('button');
    update.textContent = 'Update';
    update.addEventListener('click', () => {
      el.slug.value = site.slug;
      el.overwrite.checked = true;
      el.dropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.file.click();
    });

    const remove = document.createElement('button');
    remove.className = 'danger';
    remove.textContent = 'Delete';
    remove.addEventListener('click', async () => {
      if (!confirm(`Delete "${site.slug}" and all of its files?`)) return;
      try {
        await api(`/api/sites/${site.slug}`, { method: 'DELETE' });
        loadSites();
      } catch (err) {
        flash(el.uploadError, err.message);
      }
    });

    buttons.append(copy, update, remove);
    row.append(info, buttons);
    el.sites.append(row);
  }
}

el.refresh.addEventListener('click', loadSites);

boot();
