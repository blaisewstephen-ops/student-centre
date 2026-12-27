(() => {
  'use strict';

  const app = document.getElementById('app');
  const state = { admin: null, releases: [] };
  let toastTimer = null;

  const h = (tag, attrs = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === false || value == null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      node.append(kid);
    }
    return node;
  };

  const notify = (message, isError) => {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const toast = h('div', { class: 'toast' + (isError ? ' error' : ''), role: 'status', text: message });
    document.body.append(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.remove(), 5000);
  };

  async function api(method, path, body) {
    const init = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch('/api/admin' + path, init);
    let data = {};
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (!res.ok) {
      const err = new Error(data.message || 'Request failed (' + res.status + ').');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const show = (view) => app.replaceChildren(view);
  const megabytes = (bytes) => (bytes / 1048576).toFixed(1) + ' MB';
  const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

  const STATUS = {
    published: 'Active',
    draft: 'Ready to publish',
    pending: 'Upload unfinished',
    superseded: 'Previous',
    withdrawn: 'Withdrawn',
  };

  /* ---------- sign in / register ---------- */

  function authView(mode) {
    const isRegister = mode === 'register';
    const name = h('input', { type: 'text', id: 'name', autocomplete: 'name' });
    const email = h('input', { type: 'email', id: 'email', autocomplete: 'email' });
    const password = h('input', { type: 'password', id: 'password', autocomplete: isRegister ? 'new-password' : 'current-password' });
    const invite = h('input', { type: 'password', id: 'invite', autocomplete: 'off' });
    const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: isRegister ? 'Create admin account' : 'Sign in' });

    const form = h('form', {
      class: 'card',
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const body = isRegister
            ? { name: name.value, email: email.value, password: password.value, inviteCode: invite.value }
            : { email: email.value, password: password.value };
          const data = await api('POST', isRegister ? '/auth/register' : '/auth/login', body);
          state.admin = data.admin;
          await showDashboard();
        } catch (err) {
          notify(err.message, true);
        } finally {
          submit.disabled = false;
        }
      },
    },
      h('h2', { text: isRegister ? 'Create admin account' : 'Sign in' }),
      isRegister && h('label', { for: 'name', text: 'Name' }),
      isRegister && name,
      h('label', { for: 'email', text: 'Email' }),
      email,
      h('label', { for: 'password', text: isRegister ? 'Password (10 to 72 characters)' : 'Password' }),
      password,
      isRegister && h('label', { for: 'invite', text: 'Invite code' }),
      isRegister && invite,
      h('div', { class: 'actions' }, submit)
    );

    return h('div', {},
      h('div', { class: 'top' },
        h('div', { class: 'brand' }, h('img', { src: '/images/logo.png', alt: '', width: 36, height: 36 }), h('span', { text: 'Student Centre Admin' }))
      ),
      h('div', { class: 'tabs' },
        h('button', { class: 'btn btn-small', type: 'button', text: 'Sign in', onclick: () => show(authView('login')) }),
        h('button', { class: 'btn btn-small', type: 'button', text: 'Create account', onclick: () => show(authView('register')) })
      ),
      form
    );
  }

  /* ---------- dashboard ---------- */

  function topBar() {
    return h('div', { class: 'top' },
      h('div', { class: 'brand' }, h('img', { src: '/images/logo.png', alt: '', width: 36, height: 36 }), h('span', { text: 'Student Centre Admin' })),
      h('div', {},
        h('span', { class: 'muted', text: state.admin ? state.admin.name + '  ' : '' }),
        h('button', {
          class: 'btn btn-small',
          type: 'button',
          text: 'Sign out',
          onclick: async () => {
            try { await api('POST', '/auth/logout', {}); } catch (_) { /* ignore */ }
            state.admin = null;
            show(authView('login'));
          },
        })
      )
    );
  }

  async function refresh() {
    const data = await api('GET', '/releases');
    state.releases = data.releases;
    show(dashboardView());
  }

  async function showDashboard() {
    try {
      await refresh();
    } catch (err) {
      if (err.status === 401) show(authView('login'));
      else notify(err.message, true);
    }
  }

  const run = (work, okMessage) => async () => {
    try {
      await work();
      notify(okMessage);
      await refresh();
    } catch (err) {
      if (err.status === 401) show(authView('login'));
      else notify(err.message, true);
    }
  };

  function releaseCard(r) {
    const label = 'Version ' + r.versionName + ' (code ' + r.versionCode + ')';
    const actions = [];

    if (r.status === 'draft') {
      actions.push(h('button', {
        class: 'btn btn-primary btn-small', type: 'button', text: 'Publish',
        onclick: () => {
          if (confirm('Publish ' + label + '? Students on older versions will be asked to update.')) {
            run(() => api('POST', '/releases/' + r.id + '/publish', {}), 'Published.')();
          }
        },
      }));
    }
    if (r.status === 'published') {
      actions.push(h('button', {
        class: 'btn btn-danger btn-small', type: 'button', text: 'Withdraw',
        onclick: () => {
          if (confirm('Withdraw the active release? Students will stop being asked to update and new downloads will stop until you publish another release.')) {
            run(() => api('POST', '/releases/' + r.id + '/withdraw', {}), 'Withdrawn.')();
          }
        },
      }));
    }
    if (r.status === 'draft' || r.status === 'published') {
      actions.push(h('button', {
        class: 'btn btn-small', type: 'button', text: r.mandatory ? 'Make optional' : 'Make required',
        onclick: run(() => api('PATCH', '/releases/' + r.id, { mandatory: !r.mandatory }), 'Updated.'),
      }));
    }
    if (r.status === 'draft' || r.status === 'pending') {
      actions.push(h('button', {
        class: 'btn btn-danger btn-small', type: 'button', text: 'Delete',
        onclick: () => {
          if (confirm('Delete ' + label + '? The uploaded file is removed.')) {
            run(() => api('DELETE', '/releases/' + r.id), 'Deleted.')();
          }
        },
      }));
    }

    return h('div', { class: 'card' },
      h('div', { class: 'release-head' },
        h('h3', { text: label }),
        h('div', { class: 'badges' },
          h('span', { class: 'badge' + (r.isActive ? ' badge-active' : ''), text: STATUS[r.status] || r.status }),
          r.mandatory && h('span', { class: 'badge badge-warn', text: 'Required' })
        )
      ),
      h('p', { class: 'muted', text: (r.fileSize ? megabytes(r.fileSize) + '  \u00b7  ' : '') + (r.publishedAt ? 'Published ' + when(r.publishedAt) : 'Created ' + when(r.createdAt)) }),
      r.notes && h('p', { class: 'notes', text: r.notes }),
      actions.length ? h('div', { class: 'actions' }, actions) : null
    );
  }

  function putFile(url, file, contentType, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Upload failed (' + xhr.status + ').')));
      xhr.onerror = () => reject(new Error('Upload failed. Check your connection and the storage CORS rule.'));
      xhr.send(file);
    });
  }

  async function sha256Hex(file) {
    try {
      if (!window.crypto || !window.crypto.subtle) return null;
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {
      return null;
    }
  }

  function uploadCard(nextCode) {
    const versionName = h('input', { type: 'text', id: 'vname', placeholder: 'e.g. 1.1.0', autocomplete: 'off' });
    const versionCode = h('input', { type: 'number', id: 'vcode', inputmode: 'numeric', min: 1, step: 1, value: nextCode === '' ? null : nextCode });
    const notes = h('textarea', { id: 'vnotes', placeholder: 'What is new in this version?' });
    const mandatory = h('input', { type: 'checkbox', id: 'vreq' });
    const file = h('input', { type: 'file', id: 'vfile', accept: '.apk,application/vnd.android.package-archive' });
    const progress = h('progress', { class: 'hidden', max: 1, value: 0 });
    const status = h('p', { class: 'muted' });
    const button = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Upload APK' });

    const form = h('form', {
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        const code = Number(versionCode.value);
        const apk = file.files && file.files[0];
        if (!versionName.value.trim()) return notify('Enter the version name.', true);
        if (!Number.isInteger(code) || code < 1) return notify('Enter the version code as a whole number.', true);
        if (!apk) return notify('Choose the APK file.', true);
        if (!apk.name.toLowerCase().endsWith('.apk')) return notify('The file must end in .apk.', true);

        button.disabled = true;
        progress.classList.remove('hidden');
        try {
          status.textContent = 'Preparing...';
          const created = await api('POST', '/releases/upload-url', {
            versionCode: code,
            versionName: versionName.value.trim(),
            notes: notes.value,
            mandatory: mandatory.checked,
            fileSize: apk.size,
          });
          status.textContent = 'Uploading...';
          await putFile(created.uploadUrl, apk, created.contentType, (fraction) => {
            progress.value = fraction;
            status.textContent = 'Uploading... ' + Math.round(fraction * 100) + '%';
          });
          status.textContent = 'Checking the file...';
          const sha256 = await sha256Hex(apk);
          await api('POST', '/releases/' + created.release.id + '/complete', sha256 ? { sha256 } : {});
          notify('Uploaded. Press Publish when you are ready.');
          await refresh();
        } catch (err) {
          status.textContent = '';
          progress.classList.add('hidden');
          if (err.status === 401) show(authView('login'));
          else notify(err.message, true);
        } finally {
          button.disabled = false;
        }
      },
    },
      h('div', { class: 'row' },
        h('div', {}, h('label', { for: 'vname', text: 'Version name' }), versionName),
        h('div', {}, h('label', { for: 'vcode', text: 'Version code' }), versionCode)
      ),
      h('p', { class: 'muted', text: 'The version code must be the build number of this APK, and higher than every earlier release.' }),
      h('label', { for: 'vnotes', text: 'Release notes' }),
      notes,
      h('label', { class: 'check', for: 'vreq' }, mandatory, h('span', { text: 'Required update (students cannot skip it)' })),
      h('label', { for: 'vfile', text: 'APK file' }),
      file,
      progress,
      status,
      h('div', { class: 'actions' }, button)
    );

    return h('section', { class: 'card' }, h('h2', { text: 'New release' }), form);
  }

  function dashboardView() {
    const releases = state.releases;
    const active = releases.find((r) => r.isActive);
    const released = releases
      .filter((r) => ['published', 'superseded', 'withdrawn'].includes(r.status))
      .map((r) => r.versionCode);
    const nextCode = released.length ? Math.max(...released) + 1 : '';

    const activeCard = h('section', { class: 'card' },
      h('h2', { text: 'Active release' }),
      active
        ? h('div', {},
            h('p', { text: 'Version ' + active.versionName + ' (code ' + active.versionCode + ')' }),
            h('p', { class: 'muted', text: megabytes(active.fileSize) + '  \u00b7  Published ' + when(active.publishedAt) + (active.mandatory ? '  \u00b7  Required' : '') }),
            h('div', { class: 'actions' },
              h('a', { class: 'btn btn-small', href: '/download/latest', text: 'Test download' }),
              h('a', { class: 'btn btn-small', href: '/', text: 'View landing page' })
            ))
        : h('p', { class: 'muted', text: 'Nothing is published. Students are not being asked to update and the landing page shows "Coming soon".' })
    );

    return h('div', {},
      topBar(),
      activeCard,
      uploadCard(nextCode),
      h('h2', { text: 'All releases' }),
      releases.length ? releases.map(releaseCard) : h('p', { class: 'muted', text: 'No releases yet.' })
    );
  }

  /* ---------- start ---------- */

  (async () => {
    try {
      const me = await api('GET', '/auth/me');
      state.admin = me.admin;
      await showDashboard();
    } catch (_) {
      show(authView('login'));
    }
  })();
})();
