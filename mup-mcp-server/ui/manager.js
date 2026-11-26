// ---- Panel library (drawer) ----
// Lists every panel the host knows (catalog) as tiles grouped by family: the panel's icon tile, its name and a short line
// (PANEL_IDENTITY in icons.js; the manifest's description is written for the model and is not shown). A tile opens or
// focuses the panel; an open panel can be closed or opened once more. The source-folder control lives at the bottom, collapsed.

let folderTree = [];       // kept for the folder-tree message; the drawer itself is driven by the catalog
let libOpen = false;
let libFilter = '';
let libReadOnlyPath = false; // agent host: the folder is fixed at startup
let libPathValue = '';

function libIsOpen(id) { return mups.has(id); }

// A panel the person opens from the drawer gets no AI mark when it appears: app.js asks here whether the next new panel was theirs.
let _libUserOpenUntil = 0;
function libConsumeUserOpen() {
  const yes = Date.now() < _libUserOpenUntil;
  _libUserOpenUntil = 0;
  return yes;
}

function libItemHtml(c) {
  const open = libIsOpen(c.id);
  const id = escapeHtml(c.id);
  const name = escapeHtml(c.name);
  const blurb = panelIdentity(c.id).blurb;
  const cls = ['lib-item', open ? 'open' : '', c.generated ? 'generated' : ''].filter(Boolean).join(' ');
  const mark = c.generated ? '<i class="mark-sq" title="這個面板由 AI 撰寫"></i>' : '';
  const state = open ? '<span class="lib-state" title="已開啟"></span>' : '';
  const plus = open && c.multiInstance
    ? `<button class="icon-btn" data-act="instance" data-id="${id}" title="再開一份" aria-label="再開一份${name}">${uiIcon('copy')}</button>` : '';
  const close = open
    ? `<button class="icon-btn" data-act="close" data-id="${id}" title="關閉面板" aria-label="關閉${name}">${uiIcon('x')}</button>` : '';
  return `<div class="${cls}">
    <button class="lib-main" data-act="open" data-id="${id}" title="${open ? '顯示這個面板' : '開啟這個面板'}" aria-label="${open ? '顯示' : '開啟'}${name}">
      ${panelTile(c.id, 36)}
      <span class="lib-text"><span class="lib-name"><span class="nm">${name}</span>${mark}</span>${blurb ? `<span class="lib-blurb">${escapeHtml(blurb)}</span>` : ''}</span>
    </button>${state}${open ? `<div class="lib-acts">${plus}${close}</div>` : ''}
  </div>`;
}

function libVisibleEntries() {
  const q = libFilter.trim().toLowerCase();
  const list = catalog.filter((c) => !q || (c.name + ' ' + panelIdentity(c.id).blurb + ' ' + (c.description || '') + ' ' + c.id).toLowerCase().includes(q));
  const known = Object.keys(PANEL_IDENTITY);
  // The standard's order inside a family; panels it does not know come last, by name.
  const rank = (c) => { const i = known.indexOf(panelBaseId(c.id)); return i < 0 ? known.length : i; };
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'zh-Hant'));
  return list;
}

function libBuild() {
  const drawer = document.getElementById('libDrawer');
  if (!drawer || drawer.dataset.built) return;
  drawer.dataset.built = '1';
  drawer.innerHTML = `
    <div class="lib-head">
      ${uiIcon('library')}
      <span class="lib-title">面板庫</span>
      <button class="icon-btn" id="libCloseBtn" title="關閉" aria-label="關閉面板庫">${uiIcon('x')}</button>
    </div>
    <div class="lib-search">${uiIcon('search')}<input type="search" id="libSearch" placeholder="搜尋面板" autocomplete="off" spellcheck="false" aria-label="搜尋面板"></div>
    <div class="lib-list" id="libList"></div>
    <details class="lib-folder" id="libFolder">
      <summary>${uiIcon('folder-open')}來源資料夾</summary>
      <div class="lib-folder-row">
        <input type="text" id="mupsPathInput" placeholder="輸入 MUP 資料夾路徑" spellcheck="false" aria-label="MUP 資料夾路徑">
        <button class="icon-btn" id="mupsPathLoadBtn" title="載入" aria-label="載入">${uiIcon('arrow-right')}</button>
      </div>
      <div class="lib-folder-note" id="libFolderNote" hidden>代理程式啟動時已固定（--mups-dir）。</div>
    </details>`;
  document.getElementById('libCloseBtn').addEventListener('click', () => setLibraryOpen(false));
  document.getElementById('libSearch').addEventListener('input', (e) => { libFilter = e.target.value; renderLibrary(); });

  const pathInput = document.getElementById('mupsPathInput');
  const submitPath = () => {
    const p = pathInput.value.trim();
    if (p && !libReadOnlyPath && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'set-mups-path', path: p }));
  };
  document.getElementById('mupsPathLoadBtn').addEventListener('click', submitPath);
  pathInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitPath(); });

  document.getElementById('libList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    libAction(btn.dataset.act, btn.dataset.id);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && libOpen) setLibraryOpen(false); });
  document.addEventListener('pointerdown', (e) => {
    if (!libOpen) return;
    if (e.target.closest('#libDrawer') || e.target.closest('#libToggleBtn')) return;
    setLibraryOpen(false);
  });
}

function libAction(act, id) {
  if (!id || !ws || ws.readyState !== WebSocket.OPEN) return;
  if (act === 'open') {
    if (libIsOpen(id)) { ensurePanelVisible(id, true); return; }
    _libUserOpenUntil = Date.now() + 4000;
    ws.send(JSON.stringify({ type: 'activate-mup', mupId: id }));
  } else if (act === 'instance') {
    _libUserOpenUntil = Date.now() + 4000;
    ws.send(JSON.stringify({ type: 'new-instance', mupId: id }));
  } else if (act === 'close') {
    removeMup(id);
  }
}

function setLibraryOpen(open) {
  libBuild();
  libOpen = !!open;
  const drawer = document.getElementById('libDrawer');
  drawer.classList.toggle('open', libOpen);
  const btn = document.getElementById('libToggleBtn');
  if (btn) { btn.classList.toggle('active', libOpen); btn.setAttribute('aria-expanded', String(libOpen)); }
  if (libOpen) { renderLibrary(); setTimeout(() => document.getElementById('libSearch')?.focus(), 60); }
}

function setLibraryPath(p) {
  libPathValue = p || '';
  const input = document.getElementById('mupsPathInput');
  if (input) input.value = libPathValue;
}

function renderLibrary() {
  libBuild();
  const count = document.getElementById('libCount');
  if (count) count.textContent = String(mups.size);
  const list = document.getElementById('libList');
  if (!list) return;
  const entries = libVisibleEntries();
  if (entries.length === 0) {
    list.innerHTML = `<div class="lib-empty">${catalog.length === 0 ? '找不到面板。<br>啟動伺服器時請加上 --mups-dir &lt;資料夾&gt;。' : '沒有符合的面板。'}</div>`;
  } else {
    // Grouped by family: the known panels by the standard's table, everything else (made on the spot) under 其他.
    let html = '';
    for (const fam of PANEL_FAMILIES) {
      const inFam = entries.filter((c) => panelIdentity(c.id).family === fam.id);
      if (inFam.length > 0) html += `<div class="lib-section">${fam.name}</div><div class="lib-grid">${inFam.map(libItemHtml).join('')}</div>`;
    }
    list.innerHTML = html;
  }
  const input = document.getElementById('mupsPathInput');
  if (input && libPathValue && input.value !== libPathValue && document.activeElement !== input) input.value = libPathValue;
}

function libSetReadOnlyPath(readOnly) {
  libReadOnlyPath = !!readOnly;
  libBuild();
  const input = document.getElementById('mupsPathInput');
  const btn = document.getElementById('mupsPathLoadBtn');
  if (input) { input.readOnly = libReadOnlyPath; input.disabled = libReadOnlyPath; }
  if (btn) btn.disabled = libReadOnlyPath;
  const note = document.getElementById('libFolderNote');
  if (note) note.hidden = !libReadOnlyPath;
}
