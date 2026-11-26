// ---- Panel library (drawer) ----
// Lists every panel the host knows (catalog), shows which are open, and opens/focuses/closes them.
// The source-folder control lives at the bottom, collapsed.

let folderTree = [];       // kept for the folder-tree message; the drawer itself is driven by the catalog
let libOpen = false;
let libFilter = '';
let libReadOnlyPath = false; // agent host: the folder is fixed at startup
let libPathValue = '';

const LIB_ICON_CLOSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
const LIB_ICON_PLUS = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

function libIsOpen(id) { return mups.has(id); }

function libInitial(name) {
  const ch = (name || '?').trim().charAt(0);
  return ch ? ch.toUpperCase() : '?';
}

function libItemHtml(c) {
  const open = libIsOpen(c.id);
  const cls = ['lib-item', open ? 'open' : '', c.generated ? 'generated' : ''].filter(Boolean).join(' ');
  const desc = (c.description || '').replace(/\s+/g, ' ').trim();
  const tag = c.generated ? '<span class="lib-tag" title="Written by the AI">AI-built</span>' : '';
  const state = open ? '<span class="lib-state">Open</span>' : '';
  const plus = open && c.multiInstance
    ? `<button class="icon-btn lib-act" data-act="instance" data-id="${escapeHtml(c.id)}" title="Open another copy" aria-label="Open another copy of ${escapeHtml(c.name)}">${LIB_ICON_PLUS}</button>` : '';
  const close = open
    ? `<button class="icon-btn lib-act" data-act="close" data-id="${escapeHtml(c.id)}" title="Close panel" aria-label="Close ${escapeHtml(c.name)}">${LIB_ICON_CLOSE}</button>` : '';
  return `<div class="${cls}">
    <button class="lib-main" data-act="open" data-id="${escapeHtml(c.id)}" title="${escapeHtml(open ? 'Show this panel' : 'Open this panel')}">
      <span class="lib-avatar">${escapeHtml(libInitial(c.name))}</span>
      <span class="lib-text"><span class="lib-name"><span class="nm">${escapeHtml(c.name)}</span>${tag}</span><span class="lib-desc">${escapeHtml(desc || c.id)}</span></span>
      ${state}
    </button>${plus}${close}
  </div>`;
}

function libVisibleEntries() {
  const q = libFilter.trim().toLowerCase();
  const list = catalog.filter((c) => !q || (c.name + ' ' + (c.description || '') + ' ' + c.id).toLowerCase().includes(q));
  list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

function libBuild() {
  const drawer = document.getElementById('libDrawer');
  if (!drawer || drawer.dataset.built) return;
  drawer.dataset.built = '1';
  drawer.innerHTML = `
    <div class="lib-head">
      <span class="lib-title">Panels</span>
      <button class="icon-btn" id="libCloseBtn" title="Close" aria-label="Close panel library">${LIB_ICON_CLOSE}</button>
    </div>
    <div class="lib-search"><input type="search" id="libSearch" placeholder="Search panels..." autocomplete="off" spellcheck="false" aria-label="Search panels"></div>
    <div class="lib-list" id="libList"></div>
    <details class="lib-folder" id="libFolder">
      <summary>Source folder</summary>
      <div class="lib-folder-row">
        <input type="text" id="mupsPathInput" placeholder="Enter MUPs folder path..." spellcheck="false" aria-label="MUPs folder path">
        <button id="mupsPathLoadBtn">Load</button>
      </div>
      <div class="lib-folder-note" id="libFolderNote" hidden>Fixed when the agent host starts (--mups-dir).</div>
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
    ws.send(JSON.stringify({ type: 'activate-mup', mupId: id }));
  } else if (act === 'instance') {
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
  if (btn) { btn.classList.toggle('on', libOpen); btn.setAttribute('aria-expanded', String(libOpen)); }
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
    list.innerHTML = `<div class="lib-empty">${catalog.length === 0 ? 'No panels found.<br>Start the server with --mups-dir &lt;folder&gt;.' : 'No panel matches your search.'}</div>`;
  } else {
    const gen = entries.filter((c) => c.generated);
    const built = entries.filter((c) => !c.generated);
    let html = '';
    if (gen.length > 0) html += '<div class="lib-section">Built by the AI</div>' + gen.map(libItemHtml).join('');
    if (built.length > 0) html += (gen.length > 0 ? '<div class="lib-section">Built-in</div>' : '') + built.map(libItemHtml).join('');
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
