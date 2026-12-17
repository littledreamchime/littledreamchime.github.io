(() => {
  /* =========================================================
     1. Utilities & Local Backend API Client
  ========================================================= */
  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
  function escAttr(s) {
    return escHtml(s).replace(/"/g, '&quot;');
  }

  async function apiGet(url) {
    const res = await fetch(url, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  }

  /* =========================================================
     2. Studio State (Hydrated from Real Disk via /__editor_api/state)
  ========================================================= */
  let BLOG_FOLDERS = [];
  let DEVLOG_ZONES = [];
  let DOCS = [];
  let ASSET_MAP = {}; // diskPath -> { path, size, mtime }
  let GIT_CHANGES = [];
  let GIT_META = {};
  const folderOpenState = { WebApp: true, Artworks: true, 'Personal_Blog-Web': true, 'Border_Commander-Game': true };

  let activeDocId = null;
  let inspectorTarget = { type: 'doc', id: null };
  let activeLangIdx = 0;
  let splitLeftIdx = 0;
  let splitRightIdx = 1;
  let editorMode = 'live';
  let rightTab = 'props';
  let sortBy = 'date-desc';
  let pasteCounter = 1;
  let leftOpen = window.innerWidth >= 1024;
  let rightOpen = window.innerWidth >= 1180;

  const docCanvasEl = document.getElementById('obsidian-doc');
  const getDoc = () => DOCS.find((d) => d.id === activeDocId) || DOCS[0] || null;

  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    document.getElementById('toast-msg').textContent = msg;
    t.classList.add('is-shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-shown'), 2600);
  }

  function resolveAssetKey(doc, src) {
    if (!src) return null;
    if (src.startsWith('data:') || src.startsWith('http://') || src.startsWith('https://') || src.startsWith('/__editor_api/')) {
      return src;
    }
    if (src.startsWith('../_images/')) {
      const base = doc && doc.collection === 'devlog' ? 'src/content/devlog/_images/' : 'src/content/blog/_images/';
      return base + src.slice('../_images/'.length);
    }
    if (src.startsWith('../../devlog/_images/')) {
      return 'src/content/devlog/_images/' + src.slice('../../devlog/_images/'.length);
    }
    if (src.startsWith('../../blog/_images/')) {
      return 'src/content/blog/_images/' + src.slice('../../blog/_images/'.length);
    }
    if (src.startsWith('./_Images_About/')) {
      return 'src/content/_Images_About/' + src.slice('./_Images_About/'.length);
    }
    if (src.includes('content/blog/_images/')) {
      return 'src/' + src.slice(src.indexOf('content/blog/_images/'));
    }
    if (src.includes('content/devlog/_images/')) {
      return 'src/' + src.slice(src.indexOf('content/devlog/_images/'));
    }
    if (src.includes('content/_Images_About/')) {
      return 'src/' + src.slice(src.indexOf('content/_Images_About/'));
    }
    return src;
  }

  function getAssetUrl(doc, rawPath) {
    const key = resolveAssetKey(doc, rawPath);
    if (!key) return '';
    if (key.startsWith('data:') || key.startsWith('http://') || key.startsWith('https://') || key.startsWith('/__editor_api/')) {
      return key;
    }
    const meta = ASSET_MAP[key];
    const v = meta ? `&v=${Math.floor(meta.mtime)}` : '';
    return `/__editor_api/asset?path=${encodeURIComponent(key)}${v}`;
  }

  function formatPubDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return iso;
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${m[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')} ${d.getFullYear()}`;
  }

  function formatBytesToMB(bytes) {
    if (!bytes || bytes <= 0) return '0.1MB';
    const mb = bytes / (1024 * 1024);
    return `${Math.max(0.1, mb).toFixed(1)}MB`;
  }

  function serializeDocToMarkdown(doc) {
    const fm = doc.frontmatter || {};
    const extra = doc.extraFrontmatter || {};
    const q = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`;
    const lines = ['---'];
    if (fm.title !== undefined) lines.push(`title: ${q(fm.title)}`);
    if (doc.collection !== 'about' && fm.description !== undefined) lines.push(`description: ${q(fm.description)}`);
    if (fm.pubDate) {
      lines.push(doc.collection === 'about' ? `date: ${fm.pubDate}` : `pubDate: ${q(formatPubDate(fm.pubDate))}`);
    }
    if (doc.collection !== 'about' && fm.updatedDate) lines.push(`updatedDate: ${q(formatPubDate(fm.updatedDate))}`);
    if (doc.collection !== 'about' && fm.heroImage) lines.push(`heroImage: ${q(fm.heroImage)}`);
    if (doc.collection === 'blog' && fm.detailImage) lines.push(`detailImage: ${q(fm.detailImage)}`);
    if (doc.collection === 'blog' && fm.color) lines.push(`color: ${q(fm.color)}`);
    if (doc.collection === 'blog' && fm.size) lines.push(`size: ${q(fm.size)}`);
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== '') lines.push(`${k}: ${q(v)}`);
    }
    lines.push('---', '');
    doc.languages.forEach((l, i) => {
      if (doc.languages.length === 1 && l.isSingleDefault && l.name === 'Default') {
        lines.push((l.body || '').trim());
      } else {
        lines.push(`--Language-- ${l.name} --Language--`, '');
        lines.push((l.body || '').trim());
        if (i < doc.languages.length - 1) lines.push('');
      }
    });
    return lines.join('\n') + '\n';
  }

  function hydrateState(data, preserveSelection = true) {
    BLOG_FOLDERS = (data.blogFolders || []).map((f) => ({
      ...f,
      open: folderOpenState[f.id] ?? false,
    }));
    DEVLOG_ZONES = (data.devlogZones || []).map((z) => ({
      ...z,
      open: folderOpenState[z.id] ?? true,
    }));
    DOCS = data.docs || [];
    ASSET_MAP = data.assets || {};
    GIT_CHANGES = data.gitChanges || [];
    GIT_META = data.gitMeta || {};

    if (!preserveSelection || !DOCS.some((d) => d.id === activeDocId)) {
      activeDocId = DOCS[0]?.id || null;
      inspectorTarget = { type: 'doc', id: activeDocId };
      const firstDoc = getDoc();
      if (firstDoc) {
        const zhIdx = firstDoc.languages.findIndex((l) => /中文|zh/i.test(l.name));
        activeLangIdx = zhIdx >= 0 ? zhIdx : 0;
      }
    }
  }

  /* =========================================================
     3. Clean Sidebar & Drawer Layering
  ========================================================= */
  function applySidebarLayout() {
    const leftEl = document.getElementById('left-sidebar');
    const rightEl = document.getElementById('right-sidebar');
    const scrim = document.getElementById('mobile-scrim');
    const narrowL = window.innerWidth < 1024;
    const narrowR = window.innerWidth < 1180;

    leftEl.classList.toggle('sidebar-drawer-mode', narrowL);
    if (narrowL) {
      leftEl.classList.remove('sidebar-collapsed');
      leftEl.style.left = '0';
      leftEl.style.transform = leftOpen ? 'translateX(0)' : 'translateX(-105%)';
      leftEl.style.pointerEvents = leftOpen ? 'auto' : 'none';
    } else {
      leftEl.style.left = '';
      leftEl.style.transform = '';
      leftEl.style.pointerEvents = '';
      leftEl.classList.toggle('sidebar-collapsed', !leftOpen);
    }

    rightEl.classList.toggle('sidebar-drawer-mode', narrowR);
    if (narrowR) {
      rightEl.classList.remove('sidebar-collapsed');
      rightEl.style.right = '0';
      rightEl.style.transform = rightOpen ? 'translateX(0)' : 'translateX(105%)';
      rightEl.style.pointerEvents = rightOpen ? 'auto' : 'none';
    } else {
      rightEl.style.right = '';
      rightEl.style.transform = '';
      rightEl.style.pointerEvents = '';
      rightEl.classList.toggle('sidebar-collapsed', !rightOpen);
    }

    scrim.classList.toggle('hidden', !((narrowL && leftOpen) || (narrowR && rightOpen)));
  }

  document.getElementById('btn-toggle-left').onclick = () => {
    leftOpen = !leftOpen;
    if (window.innerWidth < 1024 && leftOpen) rightOpen = false;
    applySidebarLayout();
  };
  document.getElementById('btn-close-left').onclick = () => { leftOpen = false; applySidebarLayout(); };
  document.getElementById('btn-toggle-right').onclick = () => {
    rightOpen = !rightOpen;
    if (window.innerWidth < 1024 && rightOpen) leftOpen = false;
    applySidebarLayout();
  };
  document.getElementById('btn-close-right').onclick = () => { rightOpen = false; applySidebarLayout(); };
  document.getElementById('mobile-scrim').onclick = () => {
    if (window.innerWidth < 1024) leftOpen = false;
    if (window.innerWidth < 1180) rightOpen = false;
    applySidebarLayout();
  };
  window.addEventListener('resize', applySidebarLayout);

  /* =====================================================================
     4. TRUE OBSIDIAN LIVE PREVIEW ENGINE
        - Exact 1:1 Markdown character preservation
        - Syntax tokens (# , > , - , **, ==, ~~, `, <kbd>, ```) hidden when away,
          revealed immediately when cursor/selection enters!
  ===================================================================== */
  const YT_RE = /^\[([^\]]+)\]\((https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?[^)]+|youtu\.be\/[^)]+))\)$/;
  const IMG_RE = /^!\[([^\]]*)\]\(([^)]+)\)$/;
  const INLINE_TOKEN_RE = /(<kbd>([^<]+)<\/kbd>)|(\[([^\]]+)\]\(([^)]+)\))|(==([^=\n]+)==)|(`([^`\n]+)`)|(\*\*([^*\n]+)\*\*)|(~~([^~\n]+)~~)|(\*([^*\n]+)\*)/g;

  function renderInlineWithPreservedSyntax(text) {
    let out = '';
    let lastIdx = 0;
    INLINE_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = INLINE_TOKEN_RE.exec(text)) !== null) {
      if (m.index > lastIdx) out += escHtml(text.slice(lastIdx, m.index));
      if (m[1]) {
        out += `<span class="syn-token syn-kbd" data-fmt="KBD"><span class="syn-delim">&lt;kbd&gt;</span>${escHtml(m[2])}<span class="syn-delim">&lt;/kbd&gt;</span></span>`;
      } else if (m[3]) {
        out += `<span class="syn-token syn-link" data-fmt="LINK"><span class="syn-delim">[</span><span class="syn-link-text">${escHtml(m[4])}</span><span class="syn-delim">](${escHtml(m[5])})</span></span>`;
      } else if (m[6]) {
        out += `<span class="syn-token syn-hl" data-fmt="MARK"><span class="syn-delim">==</span>${escHtml(m[7])}<span class="syn-delim">==</span></span>`;
      } else if (m[8]) {
        out += `<span class="syn-token syn-code" data-fmt="CODE"><span class="syn-delim">\`</span>${escHtml(m[9])}<span class="syn-delim">\`</span></span>`;
      } else if (m[10]) {
        out += `<span class="syn-token syn-strong" data-fmt="STRONG"><span class="syn-delim">**</span>${escHtml(m[11])}<span class="syn-delim">**</span></span>`;
      } else if (m[12]) {
        out += `<span class="syn-token syn-del" data-fmt="DEL"><span class="syn-delim">~~</span>${escHtml(m[13])}<span class="syn-delim">~~</span></span>`;
      } else if (m[14]) {
        out += `<span class="syn-token syn-em" data-fmt="EM"><span class="syn-delim">*</span>${escHtml(m[15])}<span class="syn-delim">*</span></span>`;
      }
      lastIdx = INLINE_TOKEN_RE.lastIndex;
    }
    if (lastIdx < text.length) out += escHtml(text.slice(lastIdx));
    return out;
  }

  function getLineOffsets(lineEl) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!lineEl.contains(range.startContainer) || !lineEl.contains(range.endContainer)) return null;

    const calcOffset = (targetNode, targetOffset) => {
      if (targetNode === lineEl) {
        let len = 0;
        for (let i = 0; i < targetOffset && i < lineEl.childNodes.length; i++) {
          len += (lineEl.childNodes[i].textContent || '').length;
        }
        return len;
      }
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let total = 0;
      let node;
      while ((node = walker.nextNode())) {
        if (node === targetNode) return total + targetOffset;
        total += node.textContent.length;
      }
      return total;
    };

    const a = calcOffset(range.startContainer, range.startOffset);
    const b = calcOffset(range.endContainer, range.endOffset);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }

  function setLineOffsets(lineEl, start, end = start) {
    const sel = window.getSelection();
    const range = document.createRange();

    const locate = (offset, preferAfterBoundary) => {
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let acc = 0;
      let node;
      let lastNode = null;
      while ((node = walker.nextNode())) {
        const len = node.textContent.length;
        if (offset < acc + len || (!preferAfterBoundary && offset === acc + len)) {
          return { node, offset: Math.max(0, offset - acc) };
        }
        if (preferAfterBoundary && offset === acc + len) {
          const next = walker.nextNode();
          if (next) return { node: next, offset: 0 };
          return { node, offset: len };
        }
        acc += len;
        lastNode = node;
      }
      if (lastNode) return { node: lastNode, offset: lastNode.textContent.length };
      return { node: lineEl, offset: 0 };
    };

    const sPos = locate(start, start === end);
    const ePos = start === end ? sPos : locate(end, false);
    range.setStart(sPos.node, sPos.offset);
    range.setEnd(ePos.node, ePos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function renderLineElement(lineEl, raw) {
    const normalized = raw.replace(/\u00A0/g, ' ').replace(/\r?\n/g, '');
    lineEl.dataset.raw = normalized;
    lineEl.classList.remove('kind-h1', 'kind-h2', 'kind-h3', 'kind-h4', 'kind-h5', 'kind-quote', 'kind-list', 'kind-hr', 'is-empty');

    if (normalized === '') {
      lineEl.classList.add('is-empty');
      lineEl.innerHTML = '<br>';
      return;
    }

    const hm = normalized.match(/^(#{1,5} )(.*)$/);
    if (hm) {
      lineEl.classList.add(`kind-h${hm[1].length - 1}`);
      lineEl.innerHTML = `<span class="syn-prefix">${escHtml(hm[1])}</span>${renderInlineWithPreservedSyntax(hm[2])}`;
      return;
    }

    const qm = normalized.match(/^(> )(.*)$/);
    if (qm) {
      lineEl.classList.add('kind-quote');
      lineEl.innerHTML = `<span class="syn-prefix">&gt; </span>${renderInlineWithPreservedSyntax(qm[2])}`;
      return;
    }

    const lm = normalized.match(/^([-*] )(.*)$/);
    if (lm) {
      lineEl.classList.add('kind-list');
      lineEl.innerHTML = `<span class="syn-prefix">${escHtml(lm[1])}</span>${renderInlineWithPreservedSyntax(lm[2])}`;
      return;
    }

    if (normalized.trim() === '---') {
      lineEl.classList.add('kind-hr');
      lineEl.textContent = normalized;
      return;
    }

    lineEl.innerHTML = renderInlineWithPreservedSyntax(normalized);
  }

  let activeLineEl = null;
  let isComposing = false;
  let savedLineSelection = null;

  function updateInlineTokenReveal(lineEl) {
    if (!lineEl) return;
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const hasRangeInLine = range && lineEl.contains(range.commonAncestorContainer);

    lineEl.querySelectorAll('.syn-token').forEach((tok) => {
      let active = false;
      if (hasRangeInLine) {
        if (tok.contains(range.startContainer) || tok.contains(range.endContainer)) {
          active = true;
        } else if (!range.collapsed) {
          try { active = range.intersectsNode(tok); } catch { active = false; }
        }
      }
      tok.classList.toggle('is-token-active', active);
    });
  }

  function setActiveBlock(targetBlock) {
    if (activeLineEl && activeLineEl !== targetBlock) {
      activeLineEl.classList.remove('is-active', 'reveal-all-tokens');
      activeLineEl.querySelectorAll('.syn-token.is-token-active').forEach((t) => t.classList.remove('is-token-active'));

      if (activeLineEl.classList.contains('ob-line')) {
        const raw = (activeLineEl.dataset.raw || '').trim();
        const doc = getDoc();
        const yt = raw.match(YT_RE);
        const im = raw.match(IMG_RE);
        if (yt) {
          activeLineEl.replaceWith(createYouTubeBlock(yt[1], yt[2]));
          syncCanvasToDoc();
        } else if (im && doc) {
          activeLineEl.replaceWith(createImageBlock(doc, im[1], im[2]));
          syncCanvasToDoc();
        }
      }
      if (activeLineEl.classList.contains('ob-codeblock')) {
        const topVal = (activeLineEl.querySelector('.ob-code-fence-top')?.value || '').trim();
        const lang = topVal.startsWith('```') ? topVal.slice(3).trim() : '';
        if (/^(skills|skillmatrix)$/i.test(lang)) {
          const bodyVal = activeLineEl.querySelector('.ob-code-body')?.value || '';
          const parsed = parseSkillsDsl(bodyVal);
          if (parsed) {
            activeLineEl.replaceWith(createSkillMatrixBlock(parsed));
            syncCanvasToDoc();
          }
        }
      }
    }

    docCanvasEl.querySelectorAll('.ob-codeblock.is-active').forEach((cb) => {
      if (cb !== targetBlock) cb.classList.remove('is-active');
    });

    activeLineEl = targetBlock;
    if (activeLineEl) {
      activeLineEl.classList.add('is-active');
      if (activeLineEl.classList.contains('ob-line')) updateInlineTokenReveal(activeLineEl);
    }
    refreshFormatToolbarState();
  }

  function createTextLineBlock(raw = '', placeholder = '输入正文，或用 # 标题、> 引用、- 列表、``` 代码块...') {
    const div = document.createElement('div');
    div.className = 'ob-line';
    div.contentEditable = 'true';
    div.spellcheck = false;
    div.dataset.block = 'line';
    div.dataset.placeholder = placeholder;
    renderLineElement(div, raw);

    div.addEventListener('compositionstart', () => { isComposing = true; });
    div.addEventListener('compositionend', () => {
      isComposing = false;
      handleLineInput(div);
    });
    div.addEventListener('focus', () => setActiveBlock(div));
    div.addEventListener('input', () => {
      if (!isComposing) handleLineInput(div);
    });
    div.addEventListener('keydown', (e) => handleLineKeydown(e, div));
    return div;
  }

  function handleLineInput(lineEl) {
    const offs = getLineOffsets(lineEl);
    const raw = (lineEl.textContent || '').replace(/\u00A0/g, ' ').replace(/\r?\n/g, '');
    renderLineElement(lineEl, raw);
    lineEl.classList.add('is-active');
    if (offs) {
      setLineOffsets(lineEl, Math.min(offs.start, raw.length), Math.min(offs.end, raw.length));
    }
    updateInlineTokenReveal(lineEl);
    syncCanvasToDoc();
    refreshFormatToolbarState();
  }

  function focusSiblingBlock(block, dir) {
    const sib = dir < 0 ? block.previousElementSibling : block.nextElementSibling;
    if (!sib) return;
    if (sib.dataset.block === 'line') {
      sib.focus();
      const len = (sib.dataset.raw || '').length;
      setLineOffsets(sib, dir < 0 ? len : 0);
      updateInlineTokenReveal(sib);
    } else if (sib.dataset.block === 'code') {
      setActiveBlock(sib);
      const target = dir < 0 ? sib.querySelector('.ob-code-fence-bot') : sib.querySelector('.ob-code-fence-top');
      target.focus();
    } else {
      focusSiblingBlock(sib, dir);
    }
  }

  function handleLineKeydown(e, lineEl) {
    if (isComposing) return;
    const raw = lineEl.dataset.raw || '';
    const offs = getLineOffsets(lineEl) || { start: raw.length, end: raw.length };

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const trimmed = raw.trim();
      const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)$/);
      if (fenceMatch) {
        const cb = createCodeBlock(fenceMatch[1] || '', '');
        const afterLine = createTextLineBlock('');
        lineEl.replaceWith(cb);
        cb.after(afterLine);
        setActiveBlock(cb);
        cb.querySelector('.ob-code-body').focus();
        syncCanvasToDoc();
        return;
      }
      if (raw === '- ' || raw === '* ' || raw === '> ') {
        renderLineElement(lineEl, '');
        setLineOffsets(lineEl, 0);
        syncCanvasToDoc();
        return;
      }

      const before = raw.slice(0, offs.start);
      const after = raw.slice(offs.end);
      const listPrefix = before.match(/^([-*] )/)?.[1] || '';
      const nextRaw = listPrefix ? listPrefix + after : after;

      renderLineElement(lineEl, before);
      const newLine = createTextLineBlock(nextRaw);
      lineEl.after(newLine);
      newLine.focus();
      setLineOffsets(newLine, listPrefix.length);
      syncCanvasToDoc();
      return;
    }

    if (e.key === 'Backspace' && offs.start === 0 && offs.end === 0) {
      const prev = lineEl.previousElementSibling;
      if (prev && prev.dataset.block === 'line') {
        e.preventDefault();
        const prevRaw = prev.dataset.raw || '';
        renderLineElement(prev, prevRaw + raw);
        lineEl.remove();
        prev.focus();
        setLineOffsets(prev, prevRaw.length);
        updateInlineTokenReveal(prev);
        syncCanvasToDoc();
        return;
      }
    }

    if (e.key === 'ArrowUp' && offs.start === 0) {
      e.preventDefault();
      focusSiblingBlock(lineEl, -1);
      return;
    }
    if (e.key === 'ArrowDown' && offs.end === raw.length) {
      e.preventDefault();
      focusSiblingBlock(lineEl, 1);
    }
  }

  function autoResizeTextarea(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.max(44, ta.scrollHeight) + 'px';
  }

  function createCodeBlock(lang = '', code = '') {
    const wrap = document.createElement('div');
    wrap.className = 'ob-codeblock';
    wrap.dataset.block = 'code';

    wrap.innerHTML = `
      <div class="ob-code-badge-bar">
        <span class="cb-lang-pill">${escHtml(lang || 'text')}</span>
        <button type="button" class="cb-copy-btn glass-btn xs">复制</button>
      </div>
      <input type="text" class="ob-code-fence ob-code-fence-top" value="${escAttr('```' + lang)}" spellcheck="false" title="删掉开头的 \`\`\` 即可取消代码块并还原为正文" />
      <textarea class="ob-code-body" spellcheck="false" placeholder="在此输入代码...">${escHtml(code)}</textarea>
      <input type="text" class="ob-code-fence ob-code-fence-bot" value="\`\`\`" spellcheck="false" />
    `;

    const topFence = wrap.querySelector('.ob-code-fence-top');
    const bodyTa = wrap.querySelector('.ob-code-body');
    const botFence = wrap.querySelector('.ob-code-fence-bot');
    const pill = wrap.querySelector('.cb-lang-pill');

    const activate = () => setActiveBlock(wrap);
    [topFence, bodyTa, botFence].forEach((el) => el.addEventListener('focus', activate));
    wrap.addEventListener('mousedown', (e) => {
      if (!e.target.closest('.cb-copy-btn')) activate();
    });
    wrap.querySelector('.cb-copy-btn').onclick = () => {
      navigator.clipboard?.writeText(bodyTa.value);
      showToast('已复制代码块');
    };

    topFence.addEventListener('input', () => {
      const val = topFence.value;
      if (!val.startsWith('```')) {
        const lines = [val, ...bodyTa.value.split('\n')];
        const frag = document.createDocumentFragment();
        let firstLine = null;
        lines.forEach((l) => {
          const ln = createTextLineBlock(l);
          if (!firstLine) firstLine = ln;
          frag.appendChild(ln);
        });
        wrap.replaceWith(frag);
        if (firstLine) {
          firstLine.focus();
          setLineOffsets(firstLine, val.length);
        }
        syncCanvasToDoc();
        showToast('已删除 ``` 围栏，还原为普通文本');
        return;
      }
      pill.textContent = val.slice(3).trim() || 'text';
      syncCanvasToDoc();
    });

    botFence.addEventListener('input', () => {
      if (!botFence.value.startsWith('```')) {
        const lines = [...bodyTa.value.split('\n'), botFence.value];
        const frag = document.createDocumentFragment();
        let lastLine = null;
        lines.forEach((l) => {
          const ln = createTextLineBlock(l);
          lastLine = ln;
          frag.appendChild(ln);
        });
        wrap.replaceWith(frag);
        if (lastLine) {
          lastLine.focus();
          setLineOffsets(lastLine, botFence.value.length);
        }
        syncCanvasToDoc();
        showToast('已删除底部 ``` 围栏，还原为普通文本');
      }
    });

    topFence.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); bodyTa.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); focusSiblingBlock(wrap, -1); }
    });
    bodyTa.addEventListener('input', () => {
      autoResizeTextarea(bodyTa);
      syncCanvasToDoc();
    });
    bodyTa.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = bodyTa.selectionStart;
        const en = bodyTa.selectionEnd;
        bodyTa.value = bodyTa.value.slice(0, s) + '  ' + bodyTa.value.slice(en);
        bodyTa.selectionStart = bodyTa.selectionEnd = s + 2;
        syncCanvasToDoc();
      }
      if (e.key === 'ArrowUp' && bodyTa.selectionStart === 0) { e.preventDefault(); topFence.focus(); }
      if (e.key === 'ArrowDown' && bodyTa.selectionStart === bodyTa.value.length) { e.preventDefault(); botFence.focus(); }
    });
    botFence.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') { e.preventDefault(); bodyTa.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        if (!wrap.nextElementSibling) {
          wrap.after(createTextLineBlock(''));
          syncCanvasToDoc();
        }
        focusSiblingBlock(wrap, 1);
      }
    });

    requestAnimationFrame(() => autoResizeTextarea(bodyTa));
    return wrap;
  }

  function createYouTubeBlock(title, url) {
    const vidM = url.match(/[?&]v=([^&#]+)/) || url.match(/youtu\.be\/([^?&#]+)/);
    const vid = vidM ? vidM[1] : 'video';
    const div = document.createElement('div');
    div.className = 'ob-embed';
    div.dataset.block = 'youtube';
    div.dataset.title = title;
    div.dataset.url = url;
    div.innerHTML = `
      <div class="yt-component-card">
        <div class="yt-play-orb"><svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg></div>
        <div style="font-size:14px;font-weight:600;color:#fff;padding:0 16px;text-align:center;">${escHtml(title)}</div>
        <div class="mono" style="font-size:11px;color:rgba(196,181,253,0.82);">YouTube.astro · ID: ${escHtml(vid)}</div>
        <span class="yt-corner-tag">Youtube Video</span>
        <span class="embed-badge-hint yt-corner-hint">右键组件可删除 / 改源码</span>
      </div>
    `;
    return div;
  }

  function createImageBlock(doc, alt, src) {
    const div = document.createElement('div');
    div.className = 'ob-embed';
    div.dataset.block = 'image';
    div.dataset.alt = alt;
    div.dataset.src = src;
    div.innerHTML = `
      <figure style="margin:0;cursor:context-menu;">
        <img src="${escAttr(getAssetUrl(doc, src))}" alt="${escAttr(alt)}" class="embed-img" />
        <figcaption class="embed-caption">
          <span>🖼 ${escHtml(alt || 'Image')} · ${escHtml(src)}</span>
          <span class="embed-badge-hint text-violet">右键图片可删除 / 改源码</span>
        </figcaption>
      </figure>
    `;
    return div;
  }

  /* =====================================================================
     4B. SkillMatrix Component (DSL Parser, Shimmer Renderer & Tooltip)
  ===================================================================== */
  const SKILL_COLOR_PRESETS = [
    { name: '粉玫', hex: '#f472b6' },
    { name: '霓虹紫', hex: '#8b5cf6' },
    { name: '赛博青', hex: '#38bdf8' },
    { name: '翡翠绿', hex: '#34d399' },
    { name: '琥珀金', hex: '#fbbf24' },
    { name: '洋红', hex: '#e879f9' },
    { name: '珊瑚橙', hex: '#fb923c' },
  ];

  function smUid(prefix) {
    return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function smHexToRgb(hex) {
    const clean = String(hex || '#8b5cf6').replace('#', '').trim();
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return { r: 139, g: 92, b: 246 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function smShadeHex(hex, factor) {
    const { r, g, b } = smHexToRgb(hex);
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    if (factor >= 1) {
      const t = Math.min(1, factor - 1);
      return `rgb(${clamp(r + (255 - r) * t)}, ${clamp(g + (255 - g) * t)}, ${clamp(b + (255 - b) * t)})`;
    }
    return `rgb(${clamp(r * factor)}, ${clamp(g * factor)}, ${clamp(b * factor)})`;
  }

  function getOrderedSkillSegments(skill) {
    const earned = (skill.segments || []).filter((s) => !s.locked);
    const locked = (skill.segments || []).filter((s) => s.locked);
    return { earned, locked, all: [...earned, ...locked] };
  }

  function getSkillStats(skill) {
    const { earned, locked } = getOrderedSkillSegments(skill);
    const earnedTotal = Number(earned.reduce((a, s) => a + Math.max(0, Number(s.delta) || 0), 0).toFixed(1));
    const lockedTotal = Number(locked.reduce((a, s) => a + Math.max(0, Number(s.delta) || 0), 0).toFixed(1));
    return {
      earnedTotal,
      lockedTotal,
      total: Number((earnedTotal + lockedTotal).toFixed(1)),
      earnedCount: earned.length,
      lockedCount: locked.length,
    };
  }

  const SKILL_ICON_LABELS = {
    'blender.svg': 'Blender',
    'maya.svg': 'Maya',
    'zbrush.svg': 'ZBrush',
    'substance-painter.svg': 'Substance Painter',
    'substance-designer.svg': 'Substance Designer',
    'houdini.svg': 'Houdini',
    'cinema4d.svg': 'Cinema 4D',
    'unity.svg': 'Unity',
    'unreal.svg': 'Unreal Engine',
    'godot.svg': 'Godot',
    'opengl.svg': 'OpenGL',
    'webgl.svg': 'WebGL',
    'threejs.svg': 'Three.js',
    'photoshop.svg': 'Photoshop',
    'aftereffects.svg': 'After Effects',
    'premiere.svg': 'Premiere Pro',
    'illustrator.svg': 'Illustrator',
    'adobe.svg': 'Adobe',
    'aseprite.svg': 'Aseprite',
    'krita.svg': 'Krita',
    'figma.svg': 'Figma',
    'davinci.svg': 'DaVinci Resolve',
    'astro.svg': 'Astro',
    'typescript.svg': 'TypeScript',
    'javascript.svg': 'JavaScript',
    'cplusplus.svg': 'C++',
    'csharp.svg': 'C#',
    'c.svg': 'C',
    'java.svg': 'Java',
    'python.svg': 'Python',
    'react.svg': 'React',
    'tailwindcss.svg': 'Tailwind CSS',
    'nodejs.svg': 'Node.js',
    'git.svg': 'Git',
    'github.svg': 'GitHub',
    'vscode.svg': 'VS Code',
  };

  function inferStackIconLabel(filename) {
    const base = String(filename || '').split('/').pop() || '';
    if (SKILL_ICON_LABELS[base.toLowerCase()]) return SKILL_ICON_LABELS[base.toLowerCase()];
    return base.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
  }

  function normalizeStackItem(item) {
    if (!item || !item.src) return null;
    return {
      src: String(item.src).trim(),
      label: String(item.label ?? ''),
      color: String(item.color || '#ffffff').trim() || '#ffffff',
    };
  }

  function parseStackLine(rawList) {
    const out = [];
    const entries = String(rawList || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      const m = entry.match(/^([^(]+?)(?:\(([^)]*)\))?$/);
      if (!m) continue;
      const src = m[1].trim();
      if (!src) continue;
      let label = '';
      let color = '#ffffff';
      if (m[2] !== undefined) {
        const parts = m[2].split('|').map((s) => s.trim());
        if (parts.length >= 2) {
          label = parts[0] || '';
          color = parts[1] || '#ffffff';
        } else {
          const only = parts[0] || '';
          if (/^(?:#[0-9a-f]{3,6}|original)$/i.test(only)) color = only;
          else label = only;
        }
      }
      out.push({ src, label, color });
    }
    return out;
  }

  function serializeStackLine(stack) {
    const clean = (Array.isArray(stack) ? stack : []).map(normalizeStackItem).filter(Boolean);
    if (!clean.length) return '';
    return clean.map((item) => {
      const lbl = item.label.trim().replace(/[()|,]/g, ' ');
      const col = (item.color || '#ffffff').trim();
      const isDefaultWhite = col.toLowerCase() === '#ffffff' || col.toLowerCase() === '#fff';
      if (lbl && !isDefaultWhite) return `${item.src}(${lbl}|${col})`;
      if (lbl) return `${item.src}(${lbl})`;
      if (!isDefaultWhite) return `${item.src}(|${col})`;
      return item.src;
    }).join(', ');
  }

  function renderStudioTintedIconHtml(src, color, maskClass, imgClass, alt = '') {
    const resolved = getAssetUrl(getDoc(), src);
    if (!resolved) return '<span style="font-size:11px;">🖼</span>';
    const tint = String(color || '#ffffff').trim();
    if (tint.toLowerCase() === 'original') {
      return `<img src="${escAttr(resolved)}" alt="${escAttr(alt)}" class="${imgClass}" />`;
    }
    const safeUrl = resolved.replace(/"/g, '%22');
    return `<span class="${maskClass}" style="--icon-tint:${escAttr(tint)};--icon-mask:url(&quot;${escAttr(safeUrl)}&quot;);" aria-hidden="true"></span>`;
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function buildGeneratedWhiteSvg(text) {
    const cleanTxt = String(text || 'UI').trim().slice(0, 4) || 'UI';
    const fs = cleanTxt.length <= 1 ? 15 : cleanTxt.length === 2 ? 12.5 : cleanTxt.length === 3 ? 10 : 8.5;
    return `<svg width="32" height="32" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="1.5" y="1.5" width="29" height="29" rx="6.5" fill="none" stroke="#ffffff" stroke-width="2"/><text x="16" y="20.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="${fs}" font-weight="800" fill="#ffffff">${escHtml(cleanTxt)}</text></svg>`;
  }

  function normalizeSkillSegment(seg) {
    const out = Object.assign({}, seg);
    if (!out.id) out.id = smUid('seg');
    out.locked = Boolean(out.locked);
    const rawDelta = Number(out.delta);
    out.delta = Number.isFinite(rawDelta) ? Math.max(0, Math.min(100, rawDelta)) : 5;
    out.tag = out.tag ?? '';
    out.bindTo = out.locked ? (out.bindTo || '') : '';
    out.title = (out.title !== undefined && String(out.title).trim() !== '')
      ? String(out.title)
      : String(out.reason || '');
    out.desc = out.desc ?? '';
    out.color = out.color || '';
    out.stack = Array.isArray(out.stack) ? out.stack.map(normalizeStackItem).filter(Boolean) : [];
    delete out.reason;
    return out;
  }

  function createDefaultSkillMatrixData() {
    const doc = getDoc();
    const pickIfExists = (fname, label) => {
      if (!doc || !doc.imgFolder) return null;
      const diskPath = `${doc.imgFolder}/${fname}`;
      if (!ASSET_MAP[diskPath]) return null;
      return { src: `${doc.relImgPrefix}/${fname}`, label, color: '#ffffff' };
    };
    const stackOf = (...pairs) => pairs.map(([f, l]) => pickIfExists(f, l)).filter(Boolean);
    const artEarned1 = smUid('seg');
    const artEarned2 = smUid('seg');
    const codeEarned1 = smUid('seg');
    return {
      title: '个人能力成长档案',
      badge: 'SKILL MATRIX',
      subtitle: '悬浮或点击任意分段，查看短标题、详细说明与对应工具图标',
      skills: [
        {
          id: smUid('sk'),
          name: '美术',
          color: '#f472b6',
          label: '小有所成',
          segments: [
            {
              id: artEarned1,
              delta: 12,
              locked: false,
              tag: '',
              bindTo: '',
              title: 'Blender 3D 建模基础',
              desc: '掌握硬表面倒角、卡线与低多边形拓扑训练。',
              color: '',
              stack: stackOf(['blender.svg', 'Blender'], ['maya.svg', 'Maya']),
            },
            {
              id: artEarned2,
              delta: 8,
              locked: false,
              tag: '',
              bindTo: '',
              title: 'PBR 贴图与打光实践',
              desc: '完成《Sword 3D Model》UV 拆分、高烘低与材质表现。',
              color: '',
              stack: stackOf(['blender.svg', 'Blender'], ['substance-painter.svg', 'Substance Painter']),
            },
            {
              id: smUid('seg'),
              delta: 15,
              locked: true,
              tag: '进阶目标',
              bindTo: artEarned1,
              title: '角色雕刻与动态拓扑',
              desc: '独立完成角色高模雕刻、重拓扑与骨骼绑定全流程。',
              color: '',
              stack: stackOf(['blender.svg', 'Blender'], ['zbrush.svg', 'ZBrush']),
            },
          ],
        },
        {
          id: smUid('sk'),
          name: '代码',
          color: '#8b5cf6',
          label: '初窥门径',
          segments: [
            {
              id: codeEarned1,
              delta: 10,
              locked: false,
              tag: '',
              bindTo: '',
              title: 'Astro 博客与本地 Studio',
              desc: '使用 Astro + TypeScript 搭建个人交互博客。\n编写本地 Dreamchime Studio 所见即所得编辑器。',
              color: '',
              stack: stackOf(['astro.svg', 'Astro'], ['typescript.svg', 'TypeScript']),
            },
            {
              id: smUid('seg'),
              delta: 16,
              locked: true,
              tag: '计划中',
              bindTo: codeEarned1,
              title: '图形管线与引擎架构',
              desc: '深入底层图形渲染管线与高性能交互架构设计。',
              color: '',
              stack: stackOf(['unity.svg', 'Unity'], ['opengl.svg', 'OpenGL']),
            },
          ],
        },
      ],
    };
  }

  function serializeSkillsInnerDsl(data) {
    const lines = [];
    if (data.title) lines.push(`title: ${data.title}`);
    if (data.badge) lines.push(`badge: ${data.badge}`);
    if (data.subtitle) {
      const subLines = String(data.subtitle).replace(/\r\n/g, '\n').split('\n');
      if (subLines.length > 1) {
        lines.push('subtitle: |');
        subLines.forEach((sl) => lines.push(`  ${sl}`));
      } else {
        lines.push(`subtitle: ${subLines[0]}`);
      }
    }
    if (lines.length) lines.push('');
    (data.skills || []).forEach((sk) => {
      const labelPart = (sk.label || '').trim() ? ` | ${sk.label.trim()}` : '';
      lines.push(`- ${sk.name || '未命名能力'} | ${sk.color || '#8b5cf6'}${labelPart}`);
      const { earned, locked } = getOrderedSkillSegments(sk);
      const referencedIds = new Set(locked.map((s) => s.bindTo).filter(Boolean));
      const shortKeyMap = new Map();
      let seq = 1;
      earned.forEach((s) => {
        if (referencedIds.has(s.id)) shortKeyMap.set(s.id, `g${seq++}`);
      });

      const pushSegDetails = (seg) => {
        const dLines = String(seg.desc || '').replace(/\r\n/g, '\n').split('\n');
        if (dLines.some((l) => l.trim() !== '')) {
          dLines.forEach((dl) => lines.push(`    ${dl}`));
        }
        const stackStr = serializeStackLine(seg.stack);
        if (stackStr) lines.push(`    stack: ${stackStr}`);
      };

      earned.forEach((seg) => {
        const title = String(seg.title || seg.reason || '未命名分段').replace(/\r?\n/g, ' ').trim();
        const keyPart = shortKeyMap.has(seg.id) ? ` [id:${shortKeyMap.get(seg.id)}]` : '';
        lines.push(`  +${seg.delta}% | ${title}${keyPart}`);
        pushSegDetails(seg);
      });

      locked.forEach((seg) => {
        const title = String(seg.title || seg.reason || '未命名目标').replace(/\r?\n/g, ' ').trim();
        const tag = (seg.tag || '').trim();
        const bindPart = seg.bindTo && shortKeyMap.has(seg.bindTo) ? ` [->${shortKeyMap.get(seg.bindTo)}]` : '';
        if (tag) lines.push(`  ~${seg.delta}% | ${tag} | ${title}${bindPart}`);
        else lines.push(`  ~${seg.delta}% | ${title}${bindPart}`);
        pushSegDetails(seg);
      });
    });
    return lines.join('\n');
  }

  function serializeSkillsDsl(data) {
    return `\`\`\`skills\n${serializeSkillsInnerDsl(data)}\n\`\`\``;
  }

  function parseSkillsDsl(rawText) {
    const rawLines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    const next = {
      title: '个人能力成长档案',
      badge: 'SKILL MATRIX',
      subtitle: '',
      skills: [],
    };
    let curSkill = null;
    let curSeg = null;
    let inSubtitleBlock = false;
    const subtitleLines = [];
    const descLines = [];

    const flushSubtitle = () => {
      if (!inSubtitleBlock) return;
      while (subtitleLines.length > 0 && subtitleLines[subtitleLines.length - 1] === '') {
        subtitleLines.pop();
      }
      next.subtitle = subtitleLines.join('\n');
      subtitleLines.length = 0;
      inSubtitleBlock = false;
    };

    const flushSegDesc = () => {
      if (!curSeg) return;
      while (descLines.length > 0 && descLines[descLines.length - 1] === '') {
        descLines.pop();
      }
      curSeg.desc = descLines.join('\n');
      descLines.length = 0;
      curSeg = null;
    };

    for (const line of rawLines) {
      const t = line.trim();
      if (t.startsWith('```')) continue;

      if (inSubtitleBlock) {
        if (line === '' || line.startsWith('  ') || line.startsWith('\t')) {
          subtitleLines.push(line.replace(/^(?:  |\t)/, ''));
          continue;
        }
        flushSubtitle();
      }

      if (curSeg) {
        const isNextControl =
          t.startsWith('- ') ||
          t.startsWith('+') ||
          t.startsWith('~') ||
          /^(?:title|badge|subtitle)\s*:/i.test(t);
        if (!isNextControl && (line === '' || line.startsWith('  ') || line.startsWith('\t'))) {
          const stackM = t.match(/^(?:stack|icons)\s*:\s*(.+)$/i);
          if (stackM) {
            curSeg.stack.push(...parseStackLine(stackM[1]));
          } else {
            descLines.push(line === '' ? '' : line.replace(/^(?:    |  |\t)/, ''));
          }
          continue;
        }
        flushSegDesc();
      }

      if (!t) continue;
      if (/^title\s*:/i.test(t)) { next.title = t.replace(/^title\s*:/i, '').trim() || next.title; continue; }
      if (/^badge\s*:/i.test(t)) { next.badge = t.replace(/^badge\s*:/i, '').trim() || next.badge; continue; }
      if (/^subtitle\s*:/i.test(t)) {
        const rest = t.replace(/^subtitle\s*:/i, '').trim();
        if (rest === '|' || rest === '') {
          inSubtitleBlock = true;
          subtitleLines.length = 0;
        } else {
          next.subtitle = rest;
        }
        continue;
      }
      if (t.startsWith('- ')) {
        const parts = t.slice(2).split('|').map((s) => s.trim());
        const fallbackColor = SKILL_COLOR_PRESETS[next.skills.length % SKILL_COLOR_PRESETS.length].hex;
        let color = fallbackColor;
        let label = '';
        if (parts[1] && /^#[0-9a-f]{3,6}$/i.test(parts[1])) {
          color = parts[1];
          label = parts[2] || '';
        } else {
          label = parts[1] || '';
        }
        curSkill = {
          id: smUid('sk'),
          name: parts[0] || '未命名能力',
          color,
          label,
          segments: [],
        };
        next.skills.push(curSkill);
        continue;
      }
      if ((t.startsWith('+') || t.startsWith('~')) && curSkill) {
        const locked = t.startsWith('~');
        let working = t;
        let rawId = '';
        let bindKey = '';

        const idM = working.match(/\s*\[id:([^\]]+)\]\s*$/i);
        if (idM) {
          rawId = idM[1].trim();
          working = working.slice(0, idM.index).trim();
        }
        const bindM = working.match(/\s*\[->([^\]]+)\]\s*$/i);
        if (bindM) {
          bindKey = bindM[1].trim();
          working = working.slice(0, bindM.index).trim();
        }

        const parts = working.split('|').map((s) => s.trim());
        const deltaM = parts[0].match(/[+~]?\s*(\d+(?:\.\d+)?)/);
        const delta = deltaM ? Math.min(100, Math.max(0, Number(deltaM[1]))) : 5;
        let tag = '';
        let title = '';
        let color = '';
        if (locked) {
          if (parts.length >= 3) {
            tag = parts[1] || '';
            title = parts[2] || '';
            if (parts[3] && /^#[0-9a-f]{3,6}$/i.test(parts[3])) color = parts[3];
          } else {
            title = parts[1] || '';
          }
        } else {
          if (parts.length >= 3) {
            title = parts[2] || parts[1] || '';
            if (parts[3] && /^#[0-9a-f]{3,6}$/i.test(parts[3])) color = parts[3];
          } else {
            title = parts[1] || '阶段成长记录';
          }
        }
        const seg = {
          id: smUid('seg'),
          _rawId: rawId,
          _bindKey: bindKey,
          bindTo: '',
          delta,
          locked,
          tag,
          title,
          desc: '',
          color,
          stack: [],
        };
        curSkill.segments.push(seg);
        curSeg = seg;
        descLines.length = 0;
      }
    }
    flushSubtitle();
    flushSegDesc();

    // Resolve [id:...] -> [->...] bindings per skill
    next.skills.forEach((sk) => {
      const rawMap = new Map();
      sk.segments.forEach((s) => {
        if (!s.locked && s._rawId) rawMap.set(s._rawId, s.id);
      });
      sk.segments.forEach((s) => {
        if (s.locked && s._bindKey && rawMap.has(s._bindKey)) {
          s.bindTo = rawMap.get(s._bindKey);
        }
        delete s._rawId;
        delete s._bindKey;
      });
    });

    return next.skills.length ? next : null;
  }

  let studioPinnedSegKey = null;
  let studioHoveredTrack = null;
  const studioSkillTooltipEl = document.getElementById('sm-studio-tooltip');

  function highlightStudioTrack(track, seg) {
    if (studioHoveredTrack && studioHoveredTrack !== track) {
      studioHoveredTrack.classList.remove('has-hover');
      studioHoveredTrack.querySelectorAll('.sm-studio-seg').forEach((s) => s.classList.remove('is-hovered', 'is-linked'));
    }
    studioHoveredTrack = track;
    track.classList.add('has-hover');
    const hoveredId = seg.dataset.segId || '';
    const hoveredBindTo = seg.dataset.bindTo || '';
    track.querySelectorAll('.sm-studio-seg').forEach((s) => {
      const isSelf = s === seg;
      const isLinked = !isSelf && (
        (hoveredBindTo && s.dataset.segId === hoveredBindTo) ||
        (hoveredId && s.dataset.bindTo === hoveredId)
      );
      s.classList.toggle('is-hovered', isSelf);
      s.classList.toggle('is-linked', isLinked);
    });
  }

  function hideStudioSkillTooltip(force = false) {
    if (!studioSkillTooltipEl) return;
    if (studioPinnedSegKey && !force) return;
    if (force) studioPinnedSegKey = null;
    studioSkillTooltipEl.classList.remove('is-visible', 'is-pinned', 'is-locked-tip');
    if (studioHoveredTrack) {
      studioHoveredTrack.classList.remove('has-hover');
      studioHoveredTrack.querySelectorAll('.sm-studio-seg').forEach((s) => s.classList.remove('is-hovered', 'is-linked'));
      studioHoveredTrack = null;
    }
  }

  function showStudioSkillTooltip(segEl, pinned = false) {
    if (!studioSkillTooltipEl) return;
    const d = segEl.dataset;
    const isLocked = d.locked === '1';
    const color = d.skillColor || '#8b5cf6';
    const rgb = smHexToRgb(color);
    const lockedTag = (d.tag || '').trim();
    const titleText = (d.title || d.skillName || '未命名阶段').trim();
    const descText = (d.desc || '').trim();
    let stack = [];
    try {
      const parsed = JSON.parse(d.stack || '[]');
      if (Array.isArray(parsed)) stack = parsed.map(normalizeStackItem).filter(Boolean);
    } catch { stack = []; }

    const dotHtml = isLocked
      ? `<span class="sm-studio-dot" style="border:1.5px dashed rgba(${rgb.r},${rgb.g},${rgb.b},0.85);background:rgba(${rgb.r},${rgb.g},${rgb.b},0.16);"></span>`
      : `<span class="sm-studio-dot" style="background:${escAttr(color)};box-shadow:0 0 8px rgba(${rgb.r},${rgb.g},${rgb.b},0.95);"></span>`;

    const rightBadgeHtml = isLocked
      ? (lockedTag
        ? `<span class="truncate" style="font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;flex-shrink:0;max-width:120px;background:rgba(${rgb.r},${rgb.g},${rgb.b},0.12);color:rgba(${rgb.r},${rgb.g},${rgb.b},0.92);border:1px dashed rgba(${rgb.r},${rgb.g},${rgb.b},0.5);" title="${escAttr(lockedTag)}">${escHtml(lockedTag)}</span>`
        : '')
      : `<span class="mono" style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;flex-shrink:0;background:rgba(${rgb.r},${rgb.g},${rgb.b},0.22);color:${escAttr(color)};border:1px solid rgba(${rgb.r},${rgb.g},${rgb.b},0.58);">+${escHtml(d.delta)}%</span>`;

    const stackHtml = stack.length ? `
      <div class="sm-studio-tip-stack">
        ${stack.map((item) => {
          const lbl = item.label.trim();
          const tint = (item.color || '#ffffff').trim();
          const isOrig = tint.toLowerCase() === 'original';
          const chipRgb = !isOrig && /^#[0-9a-f]{3,6}$/i.test(tint) && tint.toLowerCase() !== '#ffffff' && tint.toLowerCase() !== '#fff'
            ? smHexToRgb(tint)
            : rgb;
          const iconEl = renderStudioTintedIconHtml(item.src, tint, 'sm-studio-tip-mask', 'sm-studio-tip-img', lbl);
          return `<span class="sm-studio-tip-chip ${lbl ? '' : 'is-icon-only'}" style="--chip-rgb:${chipRgb.r}, ${chipRgb.g}, ${chipRgb.b};" title="${escAttr(lbl || item.src)}">${iconEl}${lbl ? `<span>${escHtml(lbl)}</span>` : ''}</span>`;
        }).join('')}
      </div>
    ` : '';

    studioSkillTooltipEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;${descText ? 'margin-bottom:7px;' : ''}">
        <div style="display:flex;align-items:center;gap:7px;min-width:0;">
          ${dotHtml}
          <span class="truncate" style="font-size:13px;font-weight:600;color:${isLocked ? '#e2e8f0' : '#f8fafc'};">${escHtml(titleText)}</span>
        </div>
        ${rightBadgeHtml}
      </div>
      ${descText ? `<div style="font-size:12px;line-height:1.6;color:${isLocked ? 'rgba(203,213,225,0.88)' : '#dbeafe'};white-space:pre-line;word-break:break-word;">${escHtml(descText)}</div>` : ''}
      ${stackHtml}
    `;
    studioSkillTooltipEl.classList.toggle('is-locked-tip', isLocked);
    studioSkillTooltipEl.classList.toggle('is-pinned', pinned);
    studioSkillTooltipEl.classList.add('is-visible');

    const rect = segEl.getBoundingClientRect();
    const tw = studioSkillTooltipEl.offsetWidth || 296;
    const th = studioSkillTooltipEl.offsetHeight || 86;
    let left = rect.left + rect.width / 2 - tw / 2;
    left = Math.max(12, Math.min(window.innerWidth - tw - 12, left));
    let top = rect.top - th - 10;
    if (top < 12) top = rect.bottom + 10;
    studioSkillTooltipEl.style.left = `${left}px`;
    studioSkillTooltipEl.style.top = `${top}px`;
  }

  function wireStudioSkillSegments(container) {
    if (!container) return;
    container.querySelectorAll('.sm-studio-seg').forEach((seg) => {
      const track = seg.closest('[data-sm-track]');
      if (!track) return;
      seg.addEventListener('mouseenter', () => {
        if (studioPinnedSegKey) return;
        highlightStudioTrack(track, seg);
        showStudioSkillTooltip(seg, false);
      });
      seg.addEventListener('mouseleave', () => {
        if (studioPinnedSegKey) return;
        hideStudioSkillTooltip(false);
      });
      seg.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = seg.dataset.segKey;
        if (studioPinnedSegKey === key) {
          hideStudioSkillTooltip(true);
          return;
        }
        hideStudioSkillTooltip(true);
        studioPinnedSegKey = key;
        highlightStudioTrack(track, seg);
        showStudioSkillTooltip(seg, true);
      });
    });
  }

  function buildStudioSkillSegmentsHtml(sk, rowIdx = 0, keyPrefix = '') {
    const { earned: rawEarned, locked: rawLocked } = getOrderedSkillSegments(sk);
    const earned = rawEarned.filter((s) => (Number(s.delta) || 0) > 0);
    const locked = rawLocked.filter((s) => (Number(s.delta) || 0) > 0);
    const all = [...earned, ...locked];
    const stats = getSkillStats(sk);
    const cappedScale = Math.max(100, stats.total);
    let runningPct = 0;

    return all.map((seg, globalIdx) => {
      const d = Math.max(0, Number(seg.delta) || 0);
      const leftPct = (runningPct / cappedScale) * 100;
      const widthPct = (d / cappedScale) * 100;
      runningPct += d;

      const baseHex = seg.color || sk.color || '#8b5cf6';
      const sRgb = smHexToRgb(baseHex);
      const isFirst = globalIdx === 0;
      const isLast = globalIdx === all.length - 1;
      const isLocked = Boolean(seg.locked);

      const classes = ['sm-studio-seg', isLocked ? 'sm-studio-seg--locked' : 'sm-studio-seg--earned'];
      if (isFirst) classes.push('sm-studio-seg--first');
      if (isLast) classes.push('sm-studio-seg--last');

      const nextSeg = all[globalIdx + 1];
      const isFrontierBoundary = !isLocked && nextSeg && nextSeg.locked;
      const gapPx = isLast ? 0 : (isFrontierBoundary ? 4 : 2);
      const widthExpr = gapPx > 0 ? `max(3px, calc(${widthPct}% - ${gapPx}px))` : `max(3px, ${widthPct}%)`;
      const maxWidthExpr = `calc(100% - ${leftPct}%)`;
      const segKey = `${keyPrefix}${sk.id || rowIdx}:${seg.id || globalIdx}`;
      const segTitle = (seg.title !== undefined && String(seg.title).trim() !== '')
        ? seg.title
        : (seg.reason || sk.name || '未命名阶段');
      const segDesc = seg.desc || '';
      const segStackJson = JSON.stringify((seg.stack || []).map(normalizeStackItem).filter(Boolean));

      if (!isLocked) {
        const eIdx = earned.indexOf(seg);
        const eCount = earned.length;
        const stepFactor = eCount <= 1 ? 1.0 : 0.76 + (eIdx / (eCount - 1)) * 0.36;
        const cDark = smShadeHex(baseHex, stepFactor * 0.84);
        const cMid = smShadeHex(baseHex, Math.min(1.22, stepFactor * 1.12));
        const cBright = smShadeHex(baseHex, Math.min(1.52, stepFactor * 1.42));
        const sweepDelay = (rowIdx * 0.42 + (leftPct / 100) * 0.72).toFixed(2);
        const flowDelay = (rowIdx * 0.6 + eIdx * 0.35).toFixed(2);
        const breatheDelay = (rowIdx * 0.5).toFixed(2);
        const isEarnedFrontier = eIdx === eCount - 1;

        return `
          <button
            type="button"
            class="${classes.join(' ')}"
            data-seg-key="${escAttr(segKey)}"
            data-seg-id="${escAttr(seg.id || '')}"
            data-bind-to=""
            data-locked="0"
            data-skill-name="${escAttr(sk.name)}"
            data-skill-color="${escAttr(baseHex)}"
            data-delta="${escAttr(d)}"
            data-tag=""
            data-title="${escAttr(segTitle)}"
            data-desc="${escAttr(segDesc)}"
            data-stack="${escAttr(segStackJson)}"
            style="
              left:${leftPct}%;
              width:${widthExpr};
              max-width:${maxWidthExpr};
              --seg-rgb:${sRgb.r}, ${sRgb.g}, ${sRgb.b};
              --sweep-delay:${sweepDelay}s;
              --flow-delay:-${flowDelay}s;
              --breathe-delay:-${breatheDelay}s;
              background-image:linear-gradient(90deg, ${cDark} 0%, ${cMid} 36%, ${cBright} 56%, ${cMid} 80%, ${cDark} 100%);
            "
          >${isEarnedFrontier ? '<span class="sm-studio-tip"></span>' : ''}</button>
        `;
      } else {
        const lIdx = locked.indexOf(seg);
        const sweepDelay = (rowIdx * 0.55 + lIdx * 0.4).toFixed(2);

        return `
          <button
            type="button"
            class="${classes.join(' ')}"
            data-seg-key="${escAttr(segKey)}"
            data-seg-id="${escAttr(seg.id || '')}"
            data-bind-to="${escAttr(seg.bindTo || '')}"
            data-locked="1"
            data-skill-name="${escAttr(sk.name)}"
            data-skill-color="${escAttr(baseHex)}"
            data-delta="${escAttr(d)}"
            data-tag="${escAttr(seg.tag || '')}"
            data-title="${escAttr(segTitle)}"
            data-desc="${escAttr(segDesc)}"
            data-stack="${escAttr(segStackJson)}"
            style="
              left:${leftPct}%;
              width:${widthExpr};
              max-width:${maxWidthExpr};
              --seg-rgb:${sRgb.r}, ${sRgb.g}, ${sRgb.b};
              --sweep-delay:${sweepDelay}s;
            "
          ></button>
        `;
      }
    }).join('');
  }

  function createSkillMatrixBlock(data) {
    const div = document.createElement('div');
    div.className = 'ob-embed';
    div.dataset.block = 'skills';
    div.dataset.skillJson = JSON.stringify(data);
    const blockKey = smUid('blk') + '-';

    const rowsHtml = (data.skills || []).map((sk, rowIdx) => {
      const rgb = smHexToRgb(sk.color);
      const labelText = sk.label || '';
      return `
        <div class="sm-studio-row">
          <div class="sm-studio-name-col">
            <span class="sm-studio-dot" style="background:${escAttr(sk.color)};box-shadow:0 0 10px rgba(${rgb.r},${rgb.g},${rgb.b},0.9);"></span>
            <span class="sm-studio-name" title="${escAttr(sk.name)}">${escHtml(sk.name)}</span>
          </div>
          <div class="sm-studio-track-col">
            <div class="sm-studio-track" data-sm-track>
              <div class="sm-studio-ticks">
                <span class="sm-studio-tick" style="left:25%;"></span>
                <span class="sm-studio-tick" style="left:50%;"></span>
                <span class="sm-studio-tick" style="left:75%;"></span>
              </div>
              <div class="sm-studio-track-inner">
                ${buildStudioSkillSegmentsHtml(sk, rowIdx, blockKey)}
              </div>
            </div>
          </div>
          <div class="sm-studio-pct" style="color:${escAttr(sk.color)};text-shadow:0 0 12px rgba(${rgb.r},${rgb.g},${rgb.b},0.45);" title="${escAttr(labelText)}">
            ${escHtml(labelText)}
          </div>
        </div>
      `;
    }).join('');

    div.innerHTML = `
      <div class="sm-studio-card">
        <div class="sm-embed-actions">
          <button type="button" class="sm-act-edit btn-primary-glow" style="padding:2px 9px;font-size:11px;">✎ 编辑条目</button>
          <button type="button" class="sm-act-raw glass-btn xs" style="background:rgba(10,6,20,0.82);">&lt;/&gt; 源码</button>
        </div>
        <div class="sm-studio-head">
          <div class="sm-studio-head-top">
            <span class="sm-studio-hud">${escHtml(data.badge || 'SKILL MATRIX')}</span>
            <span class="sm-studio-title">${escHtml(data.title || '个人能力成长档案')}</span>
          </div>
          ${data.subtitle ? `<div class="sm-studio-sub">${escHtml(data.subtitle)}</div>` : ''}
        </div>
        <div>${rowsHtml}</div>
      </div>
    `;

    wireStudioSkillSegments(div);
    div.querySelector('.sm-act-edit').onclick = (e) => {
      e.stopPropagation();
      openSkillModal(div);
    };
    div.querySelector('.sm-act-raw').onclick = (e) => {
      e.stopPropagation();
      const cb = createCodeBlock('skills', serializeSkillsInnerDsl(data));
      div.replaceWith(cb);
      setActiveBlock(cb);
      cb.querySelector('.ob-code-body').focus();
      syncCanvasToDoc();
      showToast('已转为 ```skills 源码块（移出焦点自动重新渲染为能力卡片）');
    };

    return div;
  }

  function loadMarkdownIntoCanvas(doc, md) {
    docCanvasEl.innerHTML = '';
    activeLineEl = null;
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    let inCode = false;
    let codeLang = '';
    let codeBuf = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('```')) {
        if (!inCode) {
          inCode = true;
          codeLang = trimmed.slice(3).trim();
          codeBuf = [];
        } else {
          const codeBody = codeBuf.join('\n');
          if (/^(skills|skillmatrix)$/i.test(codeLang)) {
            const parsed = parseSkillsDsl(codeBody);
            if (parsed) {
              docCanvasEl.appendChild(createSkillMatrixBlock(parsed));
              inCode = false;
              continue;
            }
          }
          docCanvasEl.appendChild(createCodeBlock(codeLang, codeBody));
          inCode = false;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      if (trimmed === '') continue;

      const yt = trimmed.match(YT_RE);
      if (yt) { docCanvasEl.appendChild(createYouTubeBlock(yt[1], yt[2])); continue; }

      const img = trimmed.match(IMG_RE);
      if (img) { docCanvasEl.appendChild(createImageBlock(doc, img[1], img[2])); continue; }

      docCanvasEl.appendChild(createTextLineBlock(line));
    }

    if (inCode) {
      const codeBody = codeBuf.join('\n');
      if (/^(skills|skillmatrix)$/i.test(codeLang)) {
        const parsed = parseSkillsDsl(codeBody);
        if (parsed) docCanvasEl.appendChild(createSkillMatrixBlock(parsed));
        else docCanvasEl.appendChild(createCodeBlock(codeLang, codeBody));
      } else {
        docCanvasEl.appendChild(createCodeBlock(codeLang, codeBody));
      }
    }

    if (!docCanvasEl.lastElementChild || docCanvasEl.lastElementChild.dataset.block !== 'line') {
      docCanvasEl.appendChild(createTextLineBlock('', '继续写作，或按 Ctrl+V 直接粘贴截图...'));
    }
  }

  function canvasToMarkdown() {
    const chunks = [];
    for (const el of Array.from(docCanvasEl.children)) {
      const kind = el.dataset.block;
      if (kind === 'line') {
        const raw = el.dataset.raw || '';
        if (raw.trim() !== '') chunks.push(raw);
      } else if (kind === 'code') {
        const top = el.querySelector('.ob-code-fence-top').value.trim() || '```';
        const body = el.querySelector('.ob-code-body').value;
        chunks.push(`${top}\n${body}\n\`\`\``);
      } else if (kind === 'youtube') {
        chunks.push(`[${el.dataset.title}](${el.dataset.url})`);
      } else if (kind === 'image') {
        chunks.push(`![${el.dataset.alt}](${el.dataset.src})`);
      } else if (kind === 'skills') {
        try {
          chunks.push(serializeSkillsDsl(JSON.parse(el.dataset.skillJson || '{}')));
        } catch {
          /* ignore malformed block */
        }
      }
    }
    return chunks.join('\n\n');
  }

  let autoSaveTimer = null;
  function markDocDirtyAndAutoSave(doc) {
    if (!doc) return;
    doc.dirty = true;
    updateHeader();
    renderFileTree();
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      saveDocToDisk(doc, true);
    }, 1200);
  }

  async function saveDocToDisk(doc, silent = false) {
    if (!doc) return;
    clearTimeout(autoSaveTimer);
    try {
      const res = await apiPost('/__editor_api/save-doc', { doc });
      doc.dirty = false;
      if (res.gitChanges) GIT_CHANGES = res.gitChanges;
      updateHeader();
      renderFileTree();
      if (!silent) showToast(`已写入磁盘：${doc.filepath}`);
    } catch (err) {
      showToast(`保存失败：${err.message}`);
    }
  }

  function syncCanvasToDoc() {
    const doc = getDoc();
    if (!doc || !doc.languages[activeLangIdx]) return;
    doc.languages[activeLangIdx].body = canvasToMarkdown();
    markDocDirtyAndAutoSave(doc);
    if (rightTab === 'assets') renderAssetsPanel();
  }

  docCanvasEl.addEventListener('mousedown', (e) => {
    if (e.target === docCanvasEl) {
      let last = docCanvasEl.lastElementChild;
      if (!last || last.dataset.block !== 'line') {
        last = createTextLineBlock('');
        docCanvasEl.appendChild(last);
      }
      setTimeout(() => {
        last.focus();
        setLineOffsets(last, (last.dataset.raw || '').length);
      }, 0);
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (e.target.closest('.ctx-menu') || e.target.closest('.fmt-toggle-btn')) return;
    if (!docCanvasEl.contains(e.target)) setActiveBlock(null);
  });

  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    const lineEl = node?.nodeType === Node.TEXT_NODE ? node.parentElement?.closest('.ob-line') : node?.closest?.('.ob-line');
    if (lineEl && docCanvasEl.contains(lineEl)) {
      if (activeLineEl !== lineEl) setActiveBlock(lineEl);
      else updateInlineTokenReveal(lineEl);
      refreshFormatToolbarState();
    }
  });

  /* =====================================================================
     5. Inline Markdown Formatting Toggle Engine
  ===================================================================== */
  const FORMAT_DEFS = [
    { key: 'STRONG', open: '**', close: '**', label: '加粗 (Bold)', icon: 'B', style: 'font-weight:700;' },
    { key: 'EM', open: '*', close: '*', label: '斜体 (Italic)', icon: 'I', style: 'font-style:italic;' },
    { key: 'DEL', open: '~~', close: '~~', label: '删除线 (Strike)', icon: 'S', style: 'text-decoration:line-through;' },
    { key: 'MARK', open: '==', close: '==', label: '高亮 (Highlight)', icon: '✦', style: 'color:#f0abfc;' },
    { key: 'CODE', open: '`', close: '`', label: '行内代码 (Code)', icon: '<>', style: 'font-family:monospace;color:#c4b5fd;' },
    { key: 'KBD', open: '<kbd>', close: '</kbd>', label: '徽章 (<kbd>)', icon: '⌘', style: 'font-family:monospace;color:#ddd6fe;' },
  ];

  function findEnclosingFormatSpan(raw, start, end, fmt) {
    const oLen = fmt.open.length;
    const cLen = fmt.close.length;
    if (start >= oLen && raw.slice(start - oLen, start) === fmt.open && raw.slice(end, end + cLen) === fmt.close) {
      if (!(fmt.key === 'EM' && raw.slice(start - 2, start) === '**')) {
        return { wrapStart: start - oLen, wrapEnd: end + cLen };
      }
    }
    const selected = raw.slice(start, end);
    if (selected.length >= oLen + cLen && selected.startsWith(fmt.open) && selected.endsWith(fmt.close)) {
      if (!(fmt.key === 'EM' && selected.startsWith('**') && selected.endsWith('**'))) {
        return { wrapStart: start, wrapEnd: end };
      }
    }
    const re = fmt.key === 'KBD' ? /<kbd>([^<]+)<\/kbd>/g
      : fmt.key === 'MARK' ? /==([^=]+)==/g
      : fmt.key === 'CODE' ? /`([^`]+)`/g
      : fmt.key === 'STRONG' ? /\*\*([^*]+)\*\*/g
      : fmt.key === 'DEL' ? /~~([^~]+)~~/g
      : /(?<!\*)\*([^*]+)\*(?!\*)/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      const s = m.index;
      const e = s + m[0].length;
      if (start >= s && end <= e) return { wrapStart: s, wrapEnd: e };
    }
    return null;
  }

  function toggleMarkdownFormat(fmtKey, useSaved = false) {
    const fmt = FORMAT_DEFS.find((f) => f.key === fmtKey);
    if (!fmt) return;

    let lineEl = null;
    let start = 0;
    let end = 0;

    if (useSaved && savedLineSelection && document.contains(savedLineSelection.lineEl)) {
      lineEl = savedLineSelection.lineEl;
      start = savedLineSelection.start;
      end = savedLineSelection.end;
    } else if (activeLineEl && activeLineEl.dataset.block === 'line') {
      lineEl = activeLineEl;
      const offs = getLineOffsets(lineEl);
      if (!offs) { showToast('请先在正文行中选中文字'); return; }
      start = offs.start;
      end = offs.end;
    } else {
      showToast('请先在正文行中选中文字');
      return;
    }

    const raw = lineEl.dataset.raw || '';
    const existing = findEnclosingFormatSpan(raw, start, end, fmt);

    if (existing) {
      const inner = raw.slice(existing.wrapStart + fmt.open.length, existing.wrapEnd - fmt.close.length);
      const nextRaw = raw.slice(0, existing.wrapStart) + inner + raw.slice(existing.wrapEnd);
      renderLineElement(lineEl, nextRaw);
      lineEl.focus();
      setLineOffsets(lineEl, existing.wrapStart, existing.wrapStart + inner.length);
      updateInlineTokenReveal(lineEl);
      syncCanvasToDoc();
      refreshFormatToolbarState();
      showToast(`已取消 ${fmt.label}`);
      return;
    }

    if (start === end) { showToast('请先拖动选中要设置格式的文字'); return; }

    const selected = raw.slice(start, end);
    const nextRaw = raw.slice(0, start) + fmt.open + selected + fmt.close + raw.slice(end);
    renderLineElement(lineEl, nextRaw);
    lineEl.focus();
    const innerStart = start + fmt.open.length;
    setLineOffsets(lineEl, innerStart, innerStart + selected.length);
    updateInlineTokenReveal(lineEl);
    syncCanvasToDoc();
    refreshFormatToolbarState();
  }

  function refreshFormatToolbarState() {
    const lineEl = activeLineEl && activeLineEl.dataset.block === 'line' ? activeLineEl : null;
    const offs = lineEl ? getLineOffsets(lineEl) : null;
    const raw = lineEl ? (lineEl.dataset.raw || '') : '';
    document.querySelectorAll('.fmt-toggle-btn').forEach((btn) => {
      const fmt = FORMAT_DEFS.find((f) => f.key === btn.dataset.fmt);
      const act = Boolean(lineEl && offs && fmt && findEnclosingFormatSpan(raw, offs.start, offs.end, fmt));
      btn.classList.toggle('is-active', act);
    });
  }

  document.querySelectorAll('.fmt-toggle-btn').forEach((btn) => {
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => toggleMarkdownFormat(btn.dataset.fmt, false);
  });

  document.getElementById('btn-insert-codeblock').onclick = () => {
    if (editorMode !== 'live') setEditorMode('live');
    const cb = createCodeBlock('ts', '// 在这里编写代码');
    insertBlockAfterActive(cb);
    setActiveBlock(cb);
    cb.querySelector('.ob-code-body').focus();
    showToast('已插入代码块（点进显示 ``` 围栏，移开自动隐藏）');
  };

  /* =====================================================================
     6. Right-Click Menus (Text Format vs Component Actions)
  ===================================================================== */
  let activeEmbedEl = null;
  let ytEditEl = null;
  let skillEditEl = null;
  let skillDraft = null;
  let skillSelectedId = null;
  let skillDirty = false;
  let skillModalTab = 'skills';
  let skEarnedGroupOpen = true;
  let skLockedGroupOpen = true;
  let skSelectedSegId = null;
  let skConvertAmt = 5;
  let skConvertTarget = '__new__';
  let skPickerSegId = null;
  let skPickerMode = 'article'; // 'article' | 'create-svg'
  let skPickerSearch = '';
  let skSvgDraftName = 'custom-tool.svg';
  let skSvgDraftLabel = '';
  let skSvgDraftText = '3D';
  let skSvgDraftRaw = '';

  const SKILL_ICON_COLOR_SWATCHES = [
    { name: '纯白', hex: '#ffffff' },
    { name: '珊瑚橙', hex: '#fb923c' },
    { name: '赛博青', hex: '#38bdf8' },
    { name: '霓虹紫', hex: '#a78bfa' },
    { name: '翡翠绿', hex: '#34d399' },
    { name: '粉玫', hex: '#f472b6' },
    { name: '琥珀金', hex: '#fbbf24' },
  ];

  function markSkillDirty() {
    skillDirty = true;
    const badge = document.getElementById('skill-dirty-badge');
    if (badge) badge.classList.remove('hidden');
  }

  function resetSkillDirty() {
    skillDirty = false;
    const badge = document.getElementById('skill-dirty-badge');
    if (badge) badge.classList.add('hidden');
  }

  function forceCloseSkillModal() {
    hideStudioSkillTooltip(true);
    skPickerSegId = null;
    renderSkillAssetPicker();
    resetSkillDirty();
    document.getElementById('modal-skill').classList.add('hidden');
  }

  function requestCloseSkillModal() {
    if (!skillDirty) {
      forceCloseSkillModal();
      return;
    }
    openConfirmModal(
      '放弃未保存的能力修改？',
      '当前个人能力评估仍有未写入文档的修改，关闭后将丢弃本次编辑。',
      () => forceCloseSkillModal(),
      '放弃修改'
    );
  }

  function pulseSkillModalGuard() {
    const shell = document.querySelector('#modal-skill .skill-modal-shell');
    if (!shell) return;
    shell.classList.remove('is-guard-pulse');
    void shell.offsetWidth;
    shell.classList.add('is-guard-pulse');
    showToast('已防误触保护：点右上角「✓ 写入文档」保存，或点「取消」关闭');
  }

  function hideAllContextMenus() {
    document.getElementById('text-ctx-menu').classList.add('hidden');
    document.getElementById('comp-ctx-menu').classList.add('hidden');
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.ctx-menu')) hideAllContextMenus();
    if (!e.target.closest('.sm-studio-seg') && !e.target.closest('#sm-studio-tooltip')) hideStudioSkillTooltip(true);
    if (!e.target.closest('#comp-dropdown-wrap')) setCompDropdownOpen(false);
  });
  window.addEventListener('scroll', () => hideStudioSkillTooltip(true), true);

  function positionMenu(menu, x, y) {
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 236;
    const mh = menu.offsetHeight || 220;
    menu.style.left = Math.min(x, window.innerWidth - mw - 10) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - mh - 10) + 'px';
  }

  docCanvasEl.addEventListener('contextmenu', (e) => {
    hideAllContextMenus();

    const embed = e.target.closest('.ob-embed');
    if (embed) {
      e.preventDefault();
      activeEmbedEl = embed;
      let label = `🖼 图片 · ${embed.dataset.alt || (embed.dataset.src || '').split('/').pop()}`;
      if (embed.dataset.block === 'youtube') {
        label = `🎬 YouTube · ${embed.dataset.title}`;
      } else if (embed.dataset.block === 'skills') {
        let skTitle = '个人能力评价';
        try { skTitle = JSON.parse(embed.dataset.skillJson || '{}').title || skTitle; } catch {}
        label = `📊 SkillMatrix · ${skTitle}`;
      }
      document.getElementById('comp-ctx-header').textContent = label;
      const isEditable = embed.dataset.block === 'youtube' || embed.dataset.block === 'skills';
      document.getElementById('comp-ctx-edit').classList.toggle('hidden', !isEditable);
      positionMenu(document.getElementById('comp-ctx-menu'), e.clientX, e.clientY);
      return;
    }

    const lineEl = e.target.closest('.ob-line');
    if (lineEl) {
      const offs = getLineOffsets(lineEl);
      if (!offs) return;
      const raw = lineEl.dataset.raw || '';
      const hasSelection = offs.start !== offs.end;
      const insideAny = FORMAT_DEFS.some((f) => findEnclosingFormatSpan(raw, offs.start, offs.end, f));
      if (hasSelection || insideAny) {
        e.preventDefault();
        savedLineSelection = { lineEl, start: offs.start, end: offs.end };
        const list = document.getElementById('text-ctx-items');
        list.innerHTML = '';
        FORMAT_DEFS.forEach((f) => {
          const active = Boolean(findEnclosingFormatSpan(raw, offs.start, offs.end, f));
          const btn = document.createElement('button');
          btn.className = `ctx-item ${active ? 'is-act' : ''}`;
          btn.innerHTML = `
            <span style="display:flex;align-items:center;gap:8px;">
              <span style="width:20px;text-align:center;${f.style}">${f.icon}</span>
              <span>${f.label}</span>
            </span>
            <span class="mono" style="font-size:10px;color:${active ? '#ddd6fe' : 'rgba(196,181,253,0.45)'};">${active ? '✓ 点击取消' : '应用'}</span>
          `;
          btn.onmousedown = (ev) => ev.preventDefault();
          btn.onclick = () => {
            toggleMarkdownFormat(f.key, true);
            hideAllContextMenus();
          };
          list.appendChild(btn);
        });
        positionMenu(document.getElementById('text-ctx-menu'), e.clientX, e.clientY);
      }
    }
  });

  document.getElementById('comp-ctx-delete').onclick = () => {
    if (!activeEmbedEl) return;
    activeEmbedEl.remove();
    activeEmbedEl = null;
    hideAllContextMenus();
    syncCanvasToDoc();
    showToast('已删除该组件');
  };
  document.getElementById('comp-ctx-source').onclick = () => {
    if (!activeEmbedEl) return;
    if (activeEmbedEl.dataset.block === 'skills') {
      let data = createDefaultSkillMatrixData();
      try { data = JSON.parse(activeEmbedEl.dataset.skillJson || '{}'); } catch {}
      const cb = createCodeBlock('skills', serializeSkillsInnerDsl(data));
      activeEmbedEl.replaceWith(cb);
      activeEmbedEl = null;
      hideAllContextMenus();
      setActiveBlock(cb);
      cb.querySelector('.ob-code-body').focus();
      syncCanvasToDoc();
      showToast('已转为 ```skills 源码块（移出焦点自动重新渲染为能力卡片）');
      return;
    }
    const md = activeEmbedEl.dataset.block === 'youtube'
      ? `[${activeEmbedEl.dataset.title}](${activeEmbedEl.dataset.url})`
      : `![${activeEmbedEl.dataset.alt}](${activeEmbedEl.dataset.src})`;
    const ln = createTextLineBlock(md);
    activeEmbedEl.replaceWith(ln);
    activeEmbedEl = null;
    hideAllContextMenus();
    ln.focus();
    setLineOffsets(ln, md.length);
    syncCanvasToDoc();
    showToast('已转为源码行（移开光标自动重新渲染为卡片）');
  };
  document.getElementById('comp-ctx-up').onclick = () => {
    if (activeEmbedEl && activeEmbedEl.previousElementSibling) {
      activeEmbedEl.previousElementSibling.before(activeEmbedEl);
      syncCanvasToDoc();
    }
    hideAllContextMenus();
  };
  document.getElementById('comp-ctx-down').onclick = () => {
    if (activeEmbedEl && activeEmbedEl.nextElementSibling) {
      activeEmbedEl.nextElementSibling.after(activeEmbedEl);
      syncCanvasToDoc();
    }
    hideAllContextMenus();
  };
  document.getElementById('comp-ctx-copy').onclick = () => {
    if (!activeEmbedEl) return;
    let md = '';
    if (activeEmbedEl.dataset.block === 'skills') {
      try { md = serializeSkillsDsl(JSON.parse(activeEmbedEl.dataset.skillJson || '{}')); } catch {}
    } else if (activeEmbedEl.dataset.block === 'youtube') {
      md = `[${activeEmbedEl.dataset.title}](${activeEmbedEl.dataset.url})`;
    } else {
      md = `![${activeEmbedEl.dataset.alt}](${activeEmbedEl.dataset.src})`;
    }
    navigator.clipboard?.writeText(md);
    hideAllContextMenus();
    showToast('已复制组件 Markdown');
  };
  document.getElementById('comp-ctx-edit').onclick = () => {
    if (!activeEmbedEl) return;
    if (activeEmbedEl.dataset.block === 'skills') {
      const target = activeEmbedEl;
      hideAllContextMenus();
      openSkillModal(target);
      return;
    }
    if (activeEmbedEl.dataset.block !== 'youtube') return;
    ytEditEl = activeEmbedEl;
    document.getElementById('yt-modal-title').textContent = '编辑 YouTube 视频卡片';
    document.getElementById('yt-url-in').value = activeEmbedEl.dataset.url;
    document.getElementById('yt-title-in').value = activeEmbedEl.dataset.title;
    hideAllContextMenus();
    document.getElementById('modal-yt').classList.remove('hidden');
  };

  /* =========================================================
     7. Left Sidebar (6 Blog Folders + Devlog Zones + Sort + Delete)
  ========================================================= */
  function sortDocs(list) {
    const c = [...list];
    if (sortBy === 'name-asc') c.sort((a, b) => (a.frontmatter.title || a.filename).localeCompare(b.frontmatter.title || b.filename, 'zh-CN'));
    else if (sortBy === 'date-asc') c.sort((a, b) => (a.frontmatter.pubDate || '').localeCompare(b.frontmatter.pubDate || ''));
    else c.sort((a, b) => (b.frontmatter.pubDate || '').localeCompare(a.frontmatter.pubDate || ''));
    return c;
  }

  function updateHeader() {
    const doc = getDoc();
    document.getElementById('top-filepath').textContent = doc ? doc.filepath : '未选择文档';
    document.getElementById('auto-img-folder').textContent = doc ? doc.imgFolder + '/' : '';
    document.getElementById('dirty-pill').classList.toggle('hidden', !(doc && doc.dirty));
    document.getElementById('change-badge').textContent = String(GIT_CHANGES.length);
    document.getElementById('total-doc-count').textContent = String(DOCS.length);
  }

  function renderFileTree() {
    const q = document.getElementById('tree-search').value.trim().toLowerCase();
    const wrap = document.getElementById('file-tree');
    wrap.innerHTML = '';

    // Blog Folders
    const blogSec = document.createElement('div');
    blogSec.innerHTML = `<div class="tree-sec-title"><span>BLOG 分类 (${BLOG_FOLDERS.length} 文件夹)</span><span class="mono text-violet" style="opacity:0.75;">config.md</span></div>`;
    const bList = document.createElement('div');
    bList.className = 'tree-list';

    BLOG_FOLDERS.forEach((folder) => {
      const posts = sortDocs(
        DOCS.filter(
          (d) =>
            d.collection === 'blog' &&
            d.folder === folder.id &&
            (!q || d.filename.toLowerCase().includes(q) || (d.frontmatter.title || '').toLowerCase().includes(q) || folder.config.title.toLowerCase().includes(q))
        )
      );
      if (q && posts.length === 0 && !folder.config.title.toLowerCase().includes(q)) return;

      const isCfg = inspectorTarget.type === 'blogFolder' && inspectorTarget.id === folder.id;
      const iconSrc = folder.config.heroImage ? getAssetUrl({ collection: 'blog' }, folder.config.heroImage) : '';

      const box = document.createElement('div');
      box.className = 'tree-folder-box';

      const head = document.createElement('div');
      head.className = `tree-folder-head ${isCfg ? 'is-cfg' : ''}`;
      head.innerHTML = `
        <div class="tree-folder-left">
          <span style="font-size:10px;width:12px;color:rgba(196,181,253,0.65);">${folder.open ? '▾' : '▸'}</span>
          ${iconSrc ? `<img src="${escAttr(iconSrc)}" alt="" style="width:16px;height:16px;border-radius:4px;flex-shrink:0;object-fit:contain;" />` : ''}
          <span style="width:8px;height:8px;border-radius:999px;flex-shrink:0;background:${escAttr(folder.config.color)};box-shadow:0 0 8px ${escAttr(folder.config.color)};"></span>
          <span class="truncate" style="font-size:12px;font-weight:500;color:#ede9fe;">${escHtml(folder.config.title)}</span>
          <span class="mono" style="font-size:10px;color:rgba(196,181,253,0.5);">${posts.length}</span>
        </div>
        <div class="tree-folder-actions">
          <button class="bf-add icon-action-btn" title="新建文章">+</button>
          <button class="bf-cfg icon-action-btn" title="编辑分类 config.md">⚙</button>
        </div>
      `;
      head.onclick = (e) => {
        if (e.target.closest('button')) return;
        folder.open = !folder.open;
        folderOpenState[folder.id] = folder.open;
        renderFileTree();
      };
      head.querySelector('.bf-add').onclick = () => openNewPostModal('blog', folder.id);
      head.querySelector('.bf-cfg').onclick = () => {
        inspectorTarget = { type: 'blogFolder', id: folder.id };
        rightOpen = true; setRightTab('props'); applySidebarLayout(); renderFileTree(); renderPropsPanel();
      };
      box.appendChild(head);

      if (folder.open) {
        const itemsEl = document.createElement('div');
        itemsEl.className = 'tree-folder-items';
        if (!posts.length) itemsEl.innerHTML = `<div class="tree-empty-hint">空文件夹 · 点 + 新建</div>`;
        else posts.forEach((doc) => itemsEl.appendChild(makeDocRow(doc)));
        box.appendChild(itemsEl);
      }
      bList.appendChild(box);
    });
    blogSec.appendChild(bList);
    wrap.appendChild(blogSec);

    // Devlog Zones
    const devSec = document.createElement('div');
    devSec.innerHTML = `<div class="tree-sec-title">
      <span>DEVLOG 开发区 (${DEVLOG_ZONES.length})</span>
      <button id="btn-new-devzone" class="btn-accent-violet" style="padding:2px 7px;font-size:11px;">+ 开发区</button>
    </div>`;
    const dList = document.createElement('div');
    dList.className = 'tree-list';

    DEVLOG_ZONES.forEach((zone) => {
      const logs = sortDocs(
        DOCS.filter(
          (d) =>
            d.collection === 'devlog' &&
            d.folder === zone.id &&
            (!q || d.filename.toLowerCase().includes(q) || (d.frontmatter.title || '').toLowerCase().includes(q) || zone.config.title.toLowerCase().includes(q))
        )
      );
      if (q && logs.length === 0 && !zone.config.title.toLowerCase().includes(q)) return;

      const isCfg = inspectorTarget.type === 'devZone' && inspectorTarget.id === zone.id;
      const box = document.createElement('div');
      box.className = 'tree-folder-box';

      const head = document.createElement('div');
      head.className = `tree-folder-head ${isCfg ? 'is-cfg' : ''}`;
      head.innerHTML = `
        <div class="tree-folder-left">
          <span style="font-size:10px;width:12px;color:rgba(196,181,253,0.65);">${zone.open ? '▾' : '▸'}</span>
          <span class="truncate" style="font-size:12px;font-weight:500;color:#ede9fe;">${escHtml(zone.config.title)}</span>
          <span class="mono" style="font-size:10px;color:rgba(196,181,253,0.5);">${logs.length}</span>
        </div>
        <div class="tree-folder-actions">
          <button class="dz-add icon-action-btn" title="新增日志">+</button>
          <button class="dz-cfg icon-action-btn" title="编辑开发区 config.md">⚙</button>
          <button class="dz-del icon-action-btn danger" title="删除开发区">🗑</button>
        </div>
      `;
      head.onclick = (e) => {
        if (e.target.closest('button')) return;
        zone.open = !zone.open;
        folderOpenState[zone.id] = zone.open;
        renderFileTree();
      };
      head.querySelector('.dz-add').onclick = () => openNewPostModal('devlog', zone.id);
      head.querySelector('.dz-cfg').onclick = () => {
        inspectorTarget = { type: 'devZone', id: zone.id };
        rightOpen = true; setRightTab('props'); applySidebarLayout(); renderFileTree(); renderPropsPanel();
      };
      head.querySelector('.dz-del').onclick = () => {
        openConfirmModal(`删除开发区「${zone.config.title}」？`, `将从磁盘删除 src/content/devlog/${zone.id}/ 及内部 ${logs.length} 篇日志。`, async () => {
          try {
            const res = await apiPost('/__editor_api/delete-devzone', { id: zone.id });
            hydrateState(res.state, true);
            renderAll();
            showToast(`已删除开发区 ${zone.config.title}`);
          } catch (err) {
            showToast(`删除失败：${err.message}`);
          }
        });
      };
      box.appendChild(head);

      if (zone.open) {
        const itemsEl = document.createElement('div');
        itemsEl.className = 'tree-folder-items';
        if (!logs.length) itemsEl.innerHTML = `<div class="tree-empty-hint">暂无日志</div>`;
        else logs.forEach((doc) => itemsEl.appendChild(makeDocRow(doc)));
        box.appendChild(itemsEl);
      }
      dList.appendChild(box);
    });
    devSec.appendChild(dList);
    wrap.appendChild(devSec);
    devSec.querySelector('#btn-new-devzone').onclick = () => {
      document.getElementById('nz-id').value = '';
      document.getElementById('nz-title').value = '';
      document.getElementById('nz-desc').value = '';
      document.getElementById('modal-new-zone').classList.remove('hidden');
    };

    // Standalone Pages
    const abouts = DOCS.filter((d) => d.collection === 'about' && (!q || d.filename.toLowerCase().includes(q)));
    if (abouts.length) {
      const sec = document.createElement('div');
      sec.innerHTML = `<div class="tree-sec-title"><span>独立页面</span></div>`;
      abouts.forEach((doc) => sec.appendChild(makeDocRow(doc, false)));
      wrap.appendChild(sec);
    }
  }

  function makeDocRow(doc, deletable = true) {
    const isSel = doc.id === activeDocId && inspectorTarget.type === 'doc';
    const iconSrc = doc.frontmatter.heroImage ? getAssetUrl(doc, doc.frontmatter.heroImage) : '';
    const row = document.createElement('div');
    row.className = `doc-row ${isSel ? 'is-sel' : ''}`;
    row.innerHTML = `
      <div class="doc-row-main">
        ${iconSrc ? `<img src="${escAttr(iconSrc)}" alt="" style="width:16px;height:16px;border-radius:4px;flex-shrink:0;object-fit:contain;" />` : '<span style="width:16px;height:16px;border-radius:4px;background:rgba(139,92,246,0.2);flex-shrink:0;"></span>'}
        <div style="min-width:0;flex:1;">
          <div style="font-size:12px;font-weight:500;display:flex;align-items:center;gap:6px;">
            <span class="truncate">${escHtml(doc.frontmatter.title || doc.filename)}</span>
            ${doc.dirty ? '<span style="width:6px;height:6px;border-radius:999px;background:#fbbf24;flex-shrink:0;"></span>' : ''}
          </div>
          <div class="mono truncate" style="font-size:10.5px;color:rgba(196,181,253,0.52);">${escHtml(doc.frontmatter.pubDate || '')}</div>
        </div>
      </div>
      ${deletable ? `<button class="doc-del doc-row-del icon-action-btn danger" title="删除文章">🗑</button>` : ''}
    `;
    row.onclick = async (e) => {
      if (e.target.closest('button')) return;
      const prev = getDoc();
      if (prev && prev.dirty && prev.id !== doc.id) await saveDocToDisk(prev, true);
      activeDocId = doc.id;
      inspectorTarget = { type: 'doc', id: doc.id };
      activeLangIdx = Math.min(activeLangIdx, doc.languages.length - 1);
      if (window.innerWidth < 1024) { leftOpen = false; applySidebarLayout(); }
      renderAll();
    };
    const db = row.querySelector('.doc-del');
    if (db) db.onclick = () => confirmDeleteDoc(doc);
    return row;
  }

  function confirmDeleteDoc(doc) {
    openConfirmModal(`删除文章「${doc.frontmatter.title || doc.filename}」？`, `将从磁盘删除 ${doc.filepath}（图片目录保留，可在图片库清理）。`, async () => {
      try {
        const res = await apiPost('/__editor_api/delete-doc', { filepath: doc.filepath });
        hydrateState(res.state, true);
        renderAll();
        showToast(`已删除文章 ${doc.filename}`);
      } catch (err) {
        showToast(`删除失败：${err.message}`);
      }
    });
  }

  /* =========================================================
     8. Language Tabs (Add / Rename / Delete)
  ========================================================= */
  let langModalCtx = { mode: 'add', idx: -1 };
  function openLangModal(mode, idx = -1) {
    const doc = getDoc();
    if (!doc) return;
    langModalCtx = { mode, idx };
    document.getElementById('ml-heading').textContent = mode === 'add' ? '新增语言分区' : '编辑语言名称';
    document.getElementById('ml-name').value = mode === 'rename' ? doc.languages[idx].name : '';
    document.getElementById('modal-lang').classList.remove('hidden');
    setTimeout(() => document.getElementById('ml-name').focus(), 40);
  }

  function renderLangTabs() {
    const doc = getDoc();
    const wrap = document.getElementById('lang-tabs');
    wrap.innerHTML = '';
    if (!doc) return;

    doc.languages.forEach((lang, idx) => {
      const isAct = idx === activeLangIdx && editorMode === 'live';
      const pill = document.createElement('div');
      pill.className = `lang-pill ${isAct ? 'is-act' : ''}`;
      pill.innerHTML = `
        <span>${escHtml(lang.name)}</span>
        <button class="l-ren lang-pill-btn" title="重命名语言">✎</button>
        ${doc.languages.length > 1 ? `<button class="l-del lang-pill-btn del" title="删除语言">×</button>` : ''}
      `;
      pill.onclick = (e) => {
        if (e.target.closest('button')) return;
        activeLangIdx = idx;
        if (editorMode !== 'live') setEditorMode('live');
        else renderCenterWorkspace();
      };
      pill.ondblclick = () => openLangModal('rename', idx);
      pill.querySelector('.l-ren').onclick = () => openLangModal('rename', idx);
      const db = pill.querySelector('.l-del');
      if (db) {
        db.onclick = () => {
          openConfirmModal(`删除语言「${lang.name}」？`, `将移除 --Language-- ${lang.name} --Language-- 及其内容。`, () => {
            doc.languages.splice(idx, 1);
            activeLangIdx = Math.max(0, Math.min(activeLangIdx, doc.languages.length - 1));
            markDocDirtyAndAutoSave(doc);
            renderCenterWorkspace();
            showToast(`已删除语言「${lang.name}」`);
          });
        };
      }
      wrap.appendChild(pill);
    });

    const addBtn = document.createElement('button');
    addBtn.className = 'lang-add-btn';
    addBtn.textContent = '+ 语言';
    addBtn.onclick = () => openLangModal('add');
    wrap.appendChild(addBtn);
  }

  document.querySelectorAll('.lang-preset').forEach((b) => {
    b.onclick = () => { document.getElementById('ml-name').value = b.textContent; };
  });
  document.getElementById('ml-confirm').onclick = () => {
    const name = document.getElementById('ml-name').value.trim();
    const doc = getDoc();
    if (!name || !doc) return;
    if (langModalCtx.mode === 'add') {
      if (doc.languages.length === 1 && doc.languages[0].isSingleDefault) {
        doc.languages[0].isSingleDefault = false;
      }
      doc.languages.push({ name, body: `## ${doc.frontmatter.title}\n\n在这里编写 ${name} 内容...` });
      activeLangIdx = doc.languages.length - 1;
      showToast(`已添加语言「${name}」`);
    } else {
      doc.languages[langModalCtx.idx].name = name;
      doc.languages[langModalCtx.idx].isSingleDefault = false;
      showToast(`语言已重命名为「${name}」`);
    }
    markDocDirtyAndAutoSave(doc);
    document.getElementById('modal-lang').classList.add('hidden');
    renderCenterWorkspace();
  };

  /* =========================================================
     9. Center Workspace Rendering
  ========================================================= */
  function renderLiveHero() {
    const doc = getDoc();
    const heroEl = document.getElementById('live-doc-hero');
    if (!doc) { heroEl.innerHTML = ''; return; }
    const fm = doc.frontmatter;
    const accent = fm.color || '#a855f7';
    const iconSrc = fm.heroImage ? getAssetUrl(doc, fm.heroImage) : '';
    heroEl.innerHTML = `
      ${fm.detailImage ? `<div class="hero-cover-wrap">
        <img src="${escAttr(getAssetUrl(doc, fm.detailImage))}" alt="cover" class="hero-cover-img" />
        <div class="hero-cover-grad"></div>
      </div>` : ''}
      <div class="hero-body">
        ${iconSrc ? `<img src="${escAttr(iconSrc)}" alt="icon" class="hero-icon-img" />` : ''}
        <div style="min-width:0;flex:1;">
          <div class="hero-meta-row">
            <span class="mono" style="padding:2px 8px;border-radius:999px;font-size:11px;background:${escAttr(accent)}24;color:${escAttr(accent)};border:1px solid ${escAttr(accent)}66;">${doc.collection.toUpperCase()} / ${escHtml(doc.folder)}</span>
            ${fm.pubDate ? `<span class="mono text-muted">${formatPubDate(fm.pubDate)}</span>` : ''}
            ${fm.size ? `<span class="mono text-muted">· ${escHtml(fm.size)}</span>` : ''}
          </div>
          <input id="inline-doc-title" type="text" value="${escAttr(fm.title || '')}" class="hero-title-in" />
          ${fm.description !== undefined ? `<input id="inline-doc-desc" type="text" value="${escAttr(fm.description || '')}" class="hero-desc-in" placeholder="一句话介绍..." />` : ''}
        </div>
      </div>
    `;
    document.getElementById('inline-doc-title').oninput = (e) => {
      fm.title = e.target.value;
      markDocDirtyAndAutoSave(doc);
      if (inspectorTarget.type === 'doc') renderPropsPanel();
    };
    const di = document.getElementById('inline-doc-desc');
    if (di) {
      di.oninput = (e) => {
        fm.description = e.target.value;
        markDocDirtyAndAutoSave(doc);
        if (inspectorTarget.type === 'doc') renderPropsPanel();
      };
    }
  }

  function setEditorMode(mode) {
    editorMode = mode;
    document.querySelectorAll('.mode-btn').forEach((b) => {
      const act = b.dataset.mode === mode;
      b.dataset.active = String(act);
      b.style.background = act ? 'linear-gradient(135deg,#8b5cf6,#a855f7)' : '';
      b.style.color = act ? '#ffffff' : '#c4b5fd';
    });
    renderCenterWorkspace();
  }
  document.querySelectorAll('.mode-btn').forEach((b) => { b.onclick = () => setEditorMode(b.dataset.mode); });

  function renderCenterWorkspace() {
    const doc = getDoc();
    if (!doc) return;
    activeLangIdx = Math.min(activeLangIdx, doc.languages.length - 1);
    renderLangTabs();

    document.getElementById('view-live').classList.toggle('hidden', editorMode !== 'live');
    document.getElementById('view-split').classList.toggle('hidden', editorMode !== 'split');
    document.getElementById('view-raw').classList.toggle('hidden', editorMode !== 'raw');

    if (editorMode === 'live') {
      renderLiveHero();
      loadMarkdownIntoCanvas(doc, doc.languages[activeLangIdx].body);
    } else if (editorMode === 'split') {
      if (doc.languages.length < 2) {
        doc.languages.push({ name: '中文', body: '' });
        markDocDirtyAndAutoSave(doc);
      }
      splitLeftIdx = Math.min(splitLeftIdx, doc.languages.length - 1);
      splitRightIdx = Math.min(splitRightIdx === splitLeftIdx ? (splitLeftIdx + 1) % doc.languages.length : splitRightIdx, doc.languages.length - 1);
      const selL = document.getElementById('split-left-sel');
      const selR = document.getElementById('split-right-sel');
      [selL, selR].forEach((sel, s) => {
        sel.innerHTML = doc.languages.map((l, i) => `<option value="${i}" ${i === (s === 0 ? splitLeftIdx : splitRightIdx) ? 'selected' : ''}>${escHtml(l.name)}</option>`).join('');
      });
      document.getElementById('split-left-ta').value = doc.languages[splitLeftIdx].body;
      document.getElementById('split-right-ta').value = doc.languages[splitRightIdx].body;
    } else {
      document.getElementById('raw-code').textContent = serializeDocToMarkdown(doc);
    }
    updateHeader();
  }

  document.getElementById('split-left-sel').onchange = (e) => { splitLeftIdx = Number(e.target.value); renderCenterWorkspace(); };
  document.getElementById('split-right-sel').onchange = (e) => { splitRightIdx = Number(e.target.value); renderCenterWorkspace(); };
  document.getElementById('split-left-ta').oninput = (e) => {
    const d = getDoc();
    if (!d) return;
    d.languages[splitLeftIdx].body = e.target.value;
    markDocDirtyAndAutoSave(d);
  };
  document.getElementById('split-right-ta').oninput = (e) => {
    const d = getDoc();
    if (!d) return;
    d.languages[splitRightIdx].body = e.target.value;
    markDocDirtyAndAutoSave(d);
  };

  /* =========================================================
     10. Right Inspector: File-Driven Icons, Configs & Real Assets
  ========================================================= */
  function setRightTab(tab) {
    rightTab = tab;
    document.querySelectorAll('.right-tab').forEach((b) => {
      const act = b.dataset.rtab === tab;
      b.dataset.active = String(act);
      b.style.borderBottomColor = act ? '#a855f7' : 'transparent';
      b.style.color = act ? '#ffffff' : 'rgba(196,181,253,0.65)';
    });
    document.getElementById('rtab-props').classList.toggle('hidden', tab !== 'props');
    document.getElementById('rtab-assets').classList.toggle('hidden', tab !== 'assets');
    if (tab === 'props') renderPropsPanel();
    else renderAssetsPanel();
  }
  document.querySelectorAll('.right-tab').forEach((b) => { b.onclick = () => setRightTab(b.dataset.rtab); });

  let cfgSaveTimer = null;
  function scheduleSaveFolderConfig(kind, folderObj) {
    clearTimeout(cfgSaveTimer);
    cfgSaveTimer = setTimeout(async () => {
      try {
        const res = await apiPost('/__editor_api/save-folder-config', {
          kind,
          folderId: folderObj.id,
          config: folderObj.config,
          extraConfig: folderObj.extraConfig || {},
        });
        if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
      } catch (err) {
        showToast(`保存 config.md 失败：${err.message}`);
      }
    }, 500);
  }

  function buildFileDrivenIconWidgetHtml(inputId, uploadId, label, currentPath, targetFolder, docForResolve) {
    const previewSrc = currentPath ? getAssetUrl(docForResolve, currentPath) : '';
    const existingFiles = Object.keys(ASSET_MAP).filter((k) => k.startsWith(targetFolder + '/'));
    return `
      <div class="prop-group">
        <label class="prop-label">
          <span>${label}（文件驱动）</span>
          <label class="text-violet" style="cursor:pointer;text-decoration:underline;">
            上传 SVG / PNG
            <input id="${uploadId}" type="file" accept="image/*,.svg" class="hidden" />
          </label>
        </label>
        <div class="icon-picker-box">
          ${previewSrc ? `<img src="${escAttr(previewSrc)}" alt="icon file" class="icon-preview-box" />` : `<div class="icon-preview-box" style="border-style:dashed;">无文件</div>`}
          <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:4px;">
            <input id="${inputId}" type="text" value="${escAttr(currentPath || '')}" class="field-input mono" style="font-size:11px;padding:4px 8px;" />
            <div class="mono truncate" style="font-size:10px;color:rgba(196,181,253,0.55);">目录：${escHtml(targetFolder)}/</div>
          </div>
        </div>
        ${existingFiles.length ? `
          <div class="icon-chips-wrap">
            ${existingFiles.map((k) => {
              const fn = k.split('/').pop();
              const rel = '../../../' + k.replace(/^src\//, '');
              const active = currentPath === rel;
              return `<button class="file-icon-chip ${active ? 'is-act' : ''}" data-rel="${escAttr(rel)}">
                <img src="${escAttr(getAssetUrl(docForResolve, k))}" style="width:14px;height:14px;object-fit:contain;" />
                <span>${escHtml(fn)}</span>
              </button>`;
            }).join('')}
          </div>` : ''}
      </div>
    `;
  }

  function renderPropsPanel() {
    const wrap = document.getElementById('rtab-props');

    if (inspectorTarget.type === 'blogFolder') {
      const f = BLOG_FOLDERS.find((x) => x.id === inspectorTarget.id);
      if (!f) return;
      const cfg = f.config;
      const iconDir = 'src/content/blog/_images/Icon';
      wrap.innerHTML = `
        <div class="prop-banner violet">
          <div style="font-weight:600;color:#fff;display:flex;align-items:center;gap:8px;margin-bottom:4px;">
            <span style="width:10px;height:10px;border-radius:999px;background:${escAttr(cfg.color)};box-shadow:0 0 10px ${escAttr(cfg.color)};"></span>
            <span>Blog 分类配置 (${escHtml(f.id)}/config.md)</span>
          </div>
          <div class="mono text-muted" style="font-size:11px;">src/content/blog/${escHtml(f.id)}/config.md</div>
        </div>
        <div class="prop-group"><label class="prop-label">名称 (title)</label><input id="bf-title" value="${escAttr(cfg.title)}" class="field-input" /></div>
        <div class="prop-group"><label class="prop-label">描述 (description)</label><textarea id="bf-desc" rows="2" class="field-textarea">${escHtml(cfg.description)}</textarea></div>
        <div class="prop-grid-2">
          <div class="prop-group"><label class="prop-label">日期</label><input id="bf-date" type="date" value="${escAttr(cfg.pubDate)}" class="field-input mono" /></div>
          <div class="prop-group"><label class="prop-label">主题色 (color)</label><div style="display:flex;gap:6px;"><input id="bf-color" type="color" value="${escAttr(cfg.color)}" style="width:34px;height:30px;border-radius:6px;background:transparent;border:1px solid rgba(167,139,250,0.3);cursor:pointer;" /><input id="bf-hex" value="${escAttr(cfg.color)}" class="field-input mono" /></div></div>
        </div>
        ${buildFileDrivenIconWidgetHtml('bf-hero', 'bf-hero-up', '分类图标文件 (heroImage)', cfg.heroImage, iconDir, { collection: 'blog' })}
        <button id="btn-back-doc" class="glass-btn" style="width:100%;">← 返回当前文章属性</button>
      `;
      const syncF = () => { scheduleSaveFolderConfig('blog', f); renderFileTree(); };
      document.getElementById('bf-title').oninput = (e) => { cfg.title = e.target.value; syncF(); };
      document.getElementById('bf-desc').oninput = (e) => { cfg.description = e.target.value; syncF(); };
      document.getElementById('bf-date').oninput = (e) => { cfg.pubDate = e.target.value; syncF(); };
      document.getElementById('bf-hero').oninput = (e) => { cfg.heroImage = e.target.value; syncF(); };
      document.getElementById('bf-color').oninput = (e) => { cfg.color = e.target.value.toUpperCase(); document.getElementById('bf-hex').value = cfg.color; syncF(); };
      document.getElementById('bf-hex').oninput = (e) => { cfg.color = e.target.value; if (/^#[0-9a-f]{6}$/i.test(cfg.color)) document.getElementById('bf-color').value = cfg.color; syncF(); };
      wrap.querySelectorAll('.file-icon-chip').forEach((b) => { b.onclick = () => { cfg.heroImage = b.dataset.rel; syncF(); renderPropsPanel(); }; });
      document.getElementById('bf-hero-up').onchange = (e) => uploadIconFileToDisk(e.target.files?.[0], iconDir, (rel) => { cfg.heroImage = rel; syncF(); renderPropsPanel(); });
      document.getElementById('btn-back-doc').onclick = () => { inspectorTarget = { type: 'doc', id: activeDocId }; renderFileTree(); renderPropsPanel(); };
      return;
    }

    if (inspectorTarget.type === 'devZone') {
      const z = DEVLOG_ZONES.find((x) => x.id === inspectorTarget.id);
      if (!z) return;
      const cfg = z.config;
      const coverDir = 'src/content/devlog/_images/Cover';
      wrap.innerHTML = `
        <div class="prop-banner fuchsia">
          <div style="font-weight:600;color:#fff;margin-bottom:4px;">Devlog 开发区配置</div>
          <div class="mono text-muted" style="font-size:11px;">src/content/devlog/${escHtml(z.id)}/config.md</div>
        </div>
        <div class="prop-group"><label class="prop-label">名称 (title)</label><input id="dz-title" value="${escAttr(cfg.title)}" class="field-input" /></div>
        <div class="prop-group"><label class="prop-label">描述 (description)</label><textarea id="dz-desc" rows="2" class="field-textarea">${escHtml(cfg.description)}</textarea></div>
        <div class="prop-group"><label class="prop-label">立项日期 (pubDate)</label><input id="dz-date" type="date" value="${escAttr(cfg.pubDate)}" class="field-input mono" /></div>
        ${buildFileDrivenIconWidgetHtml('dz-hero', 'dz-hero-up', '书架封面文件 (heroImage)', cfg.heroImage, coverDir, { collection: 'devlog' })}
        <button id="btn-back-doc2" class="glass-btn" style="width:100%;">← 返回当前文章属性</button>
      `;
      const syncZ = () => { scheduleSaveFolderConfig('devlog', z); renderFileTree(); };
      document.getElementById('dz-title').oninput = (e) => { cfg.title = e.target.value; syncZ(); };
      document.getElementById('dz-desc').oninput = (e) => { cfg.description = e.target.value; syncZ(); };
      document.getElementById('dz-date').oninput = (e) => { cfg.pubDate = e.target.value; syncZ(); };
      document.getElementById('dz-hero').oninput = (e) => { cfg.heroImage = e.target.value; syncZ(); };
      wrap.querySelectorAll('.file-icon-chip').forEach((b) => { b.onclick = () => { cfg.heroImage = b.dataset.rel; syncZ(); renderPropsPanel(); }; });
      document.getElementById('dz-hero-up').onchange = (e) => uploadIconFileToDisk(e.target.files?.[0], coverDir, (rel) => { cfg.heroImage = rel; syncZ(); renderPropsPanel(); });
      document.getElementById('btn-back-doc2').onclick = () => { inspectorTarget = { type: 'doc', id: activeDocId }; renderFileTree(); renderPropsPanel(); };
      return;
    }

    const doc = getDoc();
    if (!doc) { wrap.innerHTML = '<div class="text-muted">请选择一篇文章</div>'; return; }
    const fm = doc.frontmatter;
    const isBlog = doc.collection === 'blog';
    const isAbout = doc.collection === 'about';

    wrap.innerHTML = `
      <div class="prop-banner" style="display:flex;align-items:center;justify-content:space-between;">
        <span class="text-muted">集合：<strong class="mono text-violet">${doc.collection}</strong></span>
        ${!isAbout ? `<button id="btn-del-active-doc" class="icon-action-btn danger" style="border:1px solid rgba(251,113,133,0.35);background:rgba(244,63,94,0.14);">🗑 删除文章</button>` : ''}
      </div>
      <div class="prop-group"><label class="prop-label">标题 (title)</label><input id="p-title" value="${escAttr(fm.title || '')}" class="field-input" /></div>
      ${!isAbout ? `<div class="prop-group"><label class="prop-label">简介 (description)</label><textarea id="p-desc" rows="2" class="field-textarea">${escHtml(fm.description || '')}</textarea></div>` : ''}
      <div class="prop-grid-2">
        <div class="prop-group"><label class="prop-label">发布日期</label><input id="p-pub" type="date" value="${escAttr(fm.pubDate || '')}" class="field-input mono" /></div>
        ${!isAbout ? `<div class="prop-group"><label class="prop-label">更新日期</label><input id="p-upd" type="date" value="${escAttr(fm.updatedDate || '')}" class="field-input mono" /></div>` : ''}
      </div>
      ${isBlog ? `
        <div class="prop-grid-2">
          <div class="prop-group"><label class="prop-label">主题色 (color)</label><div style="display:flex;gap:6px;"><input id="p-color" type="color" value="${escAttr(fm.color || '#A855F7')}" style="width:34px;height:30px;border-radius:6px;background:transparent;border:1px solid rgba(167,139,250,0.3);cursor:pointer;" /><input id="p-hex" value="${escAttr(fm.color || '#A855F7')}" class="field-input mono" /></div></div>
          <div class="prop-group"><label class="prop-label"><span>体积 (size)</span><button id="p-calc-size" class="text-violet" style="cursor:pointer;text-decoration:underline;font-size:11px;">真实计算</button></label><input id="p-size" value="${escAttr(fm.size || '')}" class="field-input mono" /></div>
        </div>` : ''}
      ${!isAbout ? buildFileDrivenIconWidgetHtml('p-hero', 'p-hero-up', '内容图标文件 (heroImage)', fm.heroImage, doc.iconFolder, doc) : ''}
      ${isBlog ? `
        <div class="prop-group">
          <label class="prop-label">
            <span>详情封面文件 (detailImage)</span>
            <label class="text-violet" style="cursor:pointer;text-decoration:underline;">上传封面<input id="p-cover-up" type="file" accept="image/*" class="hidden" /></label>
          </label>
          <input id="p-detail" value="${escAttr(fm.detailImage || '')}" class="field-input mono" style="font-size:11px;" />
        </div>` : ''}
    `;

    const bind = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.oninput = () => { fm[key] = el.value; markDocDirtyAndAutoSave(doc); renderLiveHero(); };
    };
    bind('p-title', 'title'); bind('p-desc', 'description'); bind('p-pub', 'pubDate');
    bind('p-upd', 'updatedDate'); bind('p-size', 'size'); bind('p-hero', 'heroImage'); bind('p-detail', 'detailImage');

    const db = document.getElementById('btn-del-active-doc');
    if (db) db.onclick = () => confirmDeleteDoc(doc);

    const pc = document.getElementById('p-color');
    const ph = document.getElementById('p-hex');
    if (pc && ph) {
      pc.oninput = () => { fm.color = pc.value.toUpperCase(); ph.value = fm.color; markDocDirtyAndAutoSave(doc); renderLiveHero(); };
      ph.oninput = () => { fm.color = ph.value; if (/^#[0-9a-f]{6}$/i.test(fm.color)) pc.value = fm.color; markDocDirtyAndAutoSave(doc); renderLiveHero(); };
    }
    const cs = document.getElementById('p-calc-size');
    if (cs) {
      cs.onclick = () => {
        const bytes = Object.values(ASSET_MAP)
          .filter((a) => a.path.startsWith(doc.imgFolder + '/'))
          .reduce((sum, a) => sum + (a.size || 0), 0);
        fm.size = formatBytesToMB(bytes);
        document.getElementById('p-size').value = fm.size;
        markDocDirtyAndAutoSave(doc);
        renderLiveHero();
        showToast(`按图库实际体积更新为 ${fm.size}`);
      };
    }
    wrap.querySelectorAll('.file-icon-chip').forEach((b) => {
      b.onclick = () => { fm.heroImage = b.dataset.rel; markDocDirtyAndAutoSave(doc); renderLiveHero(); renderPropsPanel(); };
    });
    const hu = document.getElementById('p-hero-up');
    if (hu) {
      hu.onchange = (e) => uploadIconFileToDisk(e.target.files?.[0], doc.iconFolder, (rel) => {
        fm.heroImage = rel; markDocDirtyAndAutoSave(doc); renderLiveHero(); renderPropsPanel();
      });
    }
    const cu = document.getElementById('p-cover-up');
    if (cu) {
      cu.onchange = (e) => uploadIconFileToDisk(e.target.files?.[0], doc.imgFolder, (rel) => {
        fm.detailImage = rel; markDocDirtyAndAutoSave(doc); renderLiveHero(); renderPropsPanel(); renderAssetsPanel();
      });
    }
  }

  function uploadIconFileToDisk(file, targetDir, onDone) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiPost('/__editor_api/upload-asset', {
          targetDir,
          filename: file.name,
          dataUrl: reader.result,
        });
        ASSET_MAP[res.diskPath] = { path: res.diskPath, size: res.size, mtime: Date.now() };
        if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
        onDone('../../../' + res.diskPath.replace(/^src\//, ''));
        showToast(`文件已落盘：${res.diskPath}`);
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  }

  function renderAssetsPanel() {
    const doc = getDoc();
    const wrap = document.getElementById('rtab-assets');
    if (!doc) { wrap.innerHTML = ''; return; }
    const fullMd = serializeDocToMarkdown(doc);
    const prefix = doc.imgFolder + '/';
    const keys = Object.keys(ASSET_MAP).filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'));
    document.getElementById('asset-count-pill').textContent = String(keys.length);
    const unused = keys.filter((k) => !fullMd.includes(k.split('/').pop()));

    wrap.innerHTML = `
      <div class="prop-banner" style="display:flex;flex-direction:column;gap:6px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="font-weight:500;color:#fff;">当前文章图片目录</span>
          ${unused.length ? `<button id="btn-clean-img" class="icon-action-btn danger" style="border:1px solid rgba(251,113,133,0.35);background:rgba(244,63,94,0.16);">清理 ${unused.length} 废图</button>` : '<span class="text-emerald">✓ 无废图</span>'}
        </div>
        <div class="mono text-violet" style="font-size:11px;word-break:break-all;opacity:0.85;">${escHtml(prefix)}</div>
      </div>
      ${keys.length ? `
        <div class="asset-grid">
          ${keys.map((k) => {
            const fn = k.split('/').pop();
            const used = fullMd.includes(fn);
            const rel = `${doc.relImgPrefix}/${fn}`;
            return `
              <div class="asset-card">
                <div class="asset-thumb-wrap">
                  <img src="${escAttr(getAssetUrl(doc, k))}" class="asset-thumb-img" />
                  <span class="asset-status-tag ${used ? 'used' : 'unused'}">${used ? '已用' : '未用'}</span>
                </div>
                <div style="padding:8px;display:flex;flex-direction:column;gap:6px;">
                  <div class="mono truncate" style="font-size:11px;color:#ede9fe;" title="${escAttr(fn)}">${escHtml(fn)}</div>
                  <button class="vault-ins glass-btn xs" style="width:100%;" data-rel="${escAttr(rel)}" data-name="${escAttr(fn)}">+ 插入正文</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>` : '<div class="text-muted" style="text-align:center;padding:24px 0;">该文章图库暂无图片 · 直接 Ctrl+V 粘贴截图即可自动落盘</div>'}
    `;

    const cl = document.getElementById('btn-clean-img');
    if (cl) {
      cl.onclick = () => {
        openConfirmModal(`清理 ${unused.length} 张未引用图片？`, `将从磁盘删除：\n${unused.map((u) => u.split('/').pop()).join(', ')}`, async () => {
          try {
            const res = await apiPost('/__editor_api/clean-unused-assets', { paths: unused });
            hydrateState(res.state, true);
            renderAssetsPanel();
            updateHeader();
            showToast(`已从磁盘清理 ${res.deleted} 张未引用图片`);
          } catch (err) {
            showToast(`清理失败：${err.message}`);
          }
        });
      };
    }
    wrap.querySelectorAll('.vault-ins').forEach((b) => {
      b.onclick = () => {
        insertBlockAfterActive(createImageBlock(doc, b.dataset.name.replace(/\.[^.]+$/, ''), b.dataset.rel));
        showToast(`已插入 ${b.dataset.rel}`);
      };
    });
  }

  /* =========================================================
     11. Insert Blocks + Real Ctrl+V / Drag-Drop Upload to Disk
  ========================================================= */
  function insertBlockAfterActive(node) {
    if (editorMode !== 'live') setEditorMode('live');
    const anchor = activeLineEl && activeLineEl.parentElement === docCanvasEl ? activeLineEl : docCanvasEl.lastElementChild;
    if (anchor) anchor.after(node);
    else docCanvasEl.appendChild(node);
    if (!node.nextElementSibling || node.nextElementSibling.dataset.block !== 'line') {
      node.after(createTextLineBlock(''));
    }
    syncCanvasToDoc();
  }

  async function uploadBodyImageFile(file) {
    const doc = getDoc();
    if (!doc || !file || !file.type.startsWith('image/')) return;
    const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const fname = file.name && file.name !== 'image.png'
      ? file.name.replace(/\s+/g, '_')
      : `paste_${String(pasteCounter++).padStart(2, '0')}.${ext}`;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiPost('/__editor_api/upload-asset', {
          targetDir: doc.imgFolder,
          filename: fname,
          dataUrl: reader.result,
        });
        ASSET_MAP[res.diskPath] = { path: res.diskPath, size: res.size, mtime: Date.now() };
        if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
        const relPath = `${doc.relImgPrefix}/${res.filename}`;
        insertBlockAfterActive(createImageBlock(doc, res.filename.replace(/\.[^.]+$/, ''), relPath));
        renderAssetsPanel();
        showToast(`图片已自动落盘：${res.diskPath}`);
      } catch (err) {
        showToast(`图片保存失败：${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  }

  document.addEventListener('paste', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        uploadBodyImageFile(item.getAsFile());
        return;
      }
    }
  });

  const dz = document.getElementById('center-dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drop-active'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drop-active'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drop-active');
    if (e.dataTransfer?.files?.[0]) uploadBodyImageFile(e.dataTransfer.files[0]);
  });
  document.getElementById('file-img-upload').onchange = (e) => {
    if (e.target.files?.[0]) uploadBodyImageFile(e.target.files[0]);
    e.target.value = '';
  };

  /* =========================================================
     12. Modals, Sort, Save & Real Git Publish
  ========================================================= */
  document.querySelectorAll('.close-modal').forEach((b) => {
    b.onclick = () => {
      hideStudioSkillTooltip(true);
      if (b.dataset.target === 'modal-skill') { skPickerSegId = null; renderSkillAssetPicker(); }
      document.getElementById(b.dataset.target).classList.add('hidden');
    };
  });
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) {
        if (m.id === 'modal-skill') {
          pulseSkillModalGuard();
          return;
        }
        hideStudioSkillTooltip(true);
        m.classList.add('hidden');
      }
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const confirmModal = document.getElementById('modal-confirm');
      if (confirmModal && !confirmModal.classList.contains('hidden')) {
        confirmModal.classList.add('hidden');
        return;
      }
      if (skPickerSegId) {
        skPickerSegId = null;
        renderSkillAssetPicker();
        return;
      }
      const skillModal = document.getElementById('modal-skill');
      if (skillModal && !skillModal.classList.contains('hidden')) {
        requestCloseSkillModal();
        return;
      }
      hideAllContextMenus();
      hideStudioSkillTooltip(true);
      setCompDropdownOpen(false);
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    }
  });

  let confirmCb = null;
  function openConfirmModal(title, desc, onOk, okLabel = '确认删除') {
    document.getElementById('cf-title').textContent = title;
    document.getElementById('cf-desc').textContent = desc;
    const okBtn = document.getElementById('cf-ok');
    if (okBtn) okBtn.textContent = okLabel;
    confirmCb = onOk;
    document.getElementById('modal-confirm').classList.remove('hidden');
  }
  document.getElementById('cf-ok').onclick = () => {
    document.getElementById('modal-confirm').classList.add('hidden');
    confirmCb && confirmCb();
  };

  let newPostKind = 'blog';
  function openNewPostModal(kind = 'blog', preFolder = '') {
    newPostKind = kind;
    const sel = document.getElementById('np-folder');
    const list = kind === 'blog' ? BLOG_FOLDERS : DEVLOG_ZONES;
    sel.innerHTML = list.map((x) => `<option value="${escAttr(x.id)}" ${x.id === preFolder ? 'selected' : ''}>${escHtml(x.config.title)}</option>`).join('');
    document.querySelectorAll('.new-kind-btn').forEach((b) => {
      const act = b.dataset.kind === kind;
      b.style.background = act ? 'rgba(139,92,246,0.28)' : '';
      b.style.borderColor = act ? '#c084fc' : '';
    });
    const nextNum = String(DOCS.filter((d) => d.collection === 'devlog' && d.folder === sel.value).length + 1).padStart(3, '0');
    document.getElementById('np-title').value = kind === 'devlog' ? `Devlog_${nextNum}` : '';
    updateNpPaths();
    document.getElementById('modal-new-post').classList.remove('hidden');
  }
  function updateNpPaths() {
    const folder = document.getElementById('np-folder').value;
    const slug = (document.getElementById('np-title').value.trim() || 'New_Post').replace(/\s+/g, '_');
    document.getElementById('np-path-md').textContent = newPostKind === 'blog' ? `src/content/blog/${folder}/${slug}.md` : `src/content/devlog/${folder}/${slug}.md`;
    document.getElementById('np-path-img').textContent = newPostKind === 'blog' ? `src/content/blog/_images/${folder}_${slug}/` : `src/content/devlog/_images/${folder}/`;
  }
  document.getElementById('btn-new-post').onclick = () => openNewPostModal('blog', BLOG_FOLDERS[0]?.id || '');
  document.querySelectorAll('.new-kind-btn').forEach((b) => { b.onclick = () => openNewPostModal(b.dataset.kind); });
  document.getElementById('np-folder').onchange = updateNpPaths;
  document.getElementById('np-title').oninput = updateNpPaths;
  document.getElementById('np-confirm').onclick = async () => {
    const folder = document.getElementById('np-folder').value;
    const title = document.getElementById('np-title').value.trim() || 'Untitled_Post';
    const fObj = BLOG_FOLDERS.find((f) => f.id === folder);
    try {
      const res = await apiPost('/__editor_api/create-doc', {
        collection: newPostKind,
        folder,
        title,
        heroImage: newPostKind === 'blog' ? fObj?.config.heroImage : '',
        color: newPostKind === 'blog' ? fObj?.config.color : '',
      });
      folderOpenState[folder] = true;
      hydrateState(res.state, true);
      activeDocId = res.id;
      inspectorTarget = { type: 'doc', id: res.id };
      activeLangIdx = 1;
      document.getElementById('modal-new-post').classList.add('hidden');
      renderAll();
      showToast(`已创建文章并自动建立图库目录`);
    } catch (err) {
      showToast(`创建失败：${err.message}`);
    }
  };

  document.getElementById('nz-confirm').onclick = async () => {
    const id = document.getElementById('nz-id').value.trim().replace(/\s+/g, '_');
    if (!id) return;
    const title = document.getElementById('nz-title').value.trim() || id;
    const desc = document.getElementById('nz-desc').value.trim() || 'New development project';
    try {
      const res = await apiPost('/__editor_api/create-devzone', { id, title, description: desc });
      folderOpenState[res.id] = true;
      hydrateState(res.state, true);
      document.getElementById('modal-new-zone').classList.add('hidden');
      inspectorTarget = { type: 'devZone', id: res.id };
      rightOpen = true; applySidebarLayout(); renderAll();
      showToast(`已创建开发区「${title}」`);
    } catch (err) {
      showToast(`创建开发区失败：${err.message}`);
    }
  };

  function setCompDropdownOpen(open) {
    const btn = document.getElementById('btn-add-comp');
    const menu = document.getElementById('comp-dropdown-menu');
    if (!btn || !menu) return;
    menu.classList.toggle('hidden', !open);
    btn.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
  }

  const addCompBtn = document.getElementById('btn-add-comp');
  if (addCompBtn) {
    addCompBtn.onclick = (e) => {
      e.stopPropagation();
      const menu = document.getElementById('comp-dropdown-menu');
      setCompDropdownOpen(menu.classList.contains('hidden'));
    };
  }

  document.getElementById('btn-insert-yt').onclick = () => {
    setCompDropdownOpen(false);
    ytEditEl = null;
    document.getElementById('yt-modal-title').textContent = '插入 YouTube 视频卡片';
    document.getElementById('modal-yt').classList.remove('hidden');
  };
  document.getElementById('yt-confirm').onclick = () => {
    const raw = document.getElementById('yt-url-in').value.trim();
    const title = document.getElementById('yt-title-in').value.trim() || 'YouTube Video';
    const url = raw.startsWith('http') ? raw : `https://www.youtube.com/watch?v=${raw}`;
    if (ytEditEl) {
      ytEditEl.replaceWith(createYouTubeBlock(title, url));
      ytEditEl = null;
      syncCanvasToDoc();
      showToast('已更新 YouTube 组件');
    } else {
      insertBlockAfterActive(createYouTubeBlock(title, url));
      showToast('已插入 YouTube 卡片（右键可删除或转源码）');
    }
    document.getElementById('modal-yt').classList.add('hidden');
  };

  document.querySelectorAll('[data-sk-mtab]').forEach((btn) => {
    btn.onclick = () => {
      skillModalTab = btn.dataset.skMtab || 'skills';
      hideStudioSkillTooltip(true);
      renderSkillModalBody(false);
    };
  });

  function resetConvertDraftForSeg(seg) {
    if (!seg || !seg.locked) return;
    const mx = Math.max(0.5, Number(seg.delta) || 0.5);
    skConvertAmt = Math.min(mx, Math.max(0.5, Math.round(mx * 0.5 * 2) / 2));
    skConvertTarget = '__new__';
  }

  function pickDefaultSegId(skill) {
    if (!skill) return null;
    const { earned, locked } = getOrderedSkillSegments(skill);
    return earned[0]?.id || locked[0]?.id || null;
  }

  function openSkillModal(targetEl = null) {
    setCompDropdownOpen(false);
    hideStudioSkillTooltip(true);
    skillEditEl = targetEl;
    if (targetEl && targetEl.dataset.skillJson) {
      try {
        skillDraft = JSON.parse(targetEl.dataset.skillJson);
      } catch {
        skillDraft = createDefaultSkillMatrixData();
      }
      document.getElementById('skill-modal-title').textContent = '编辑个人能力评价组件';
    } else {
      skillDraft = createDefaultSkillMatrixData();
      document.getElementById('skill-modal-title').textContent = '插入个人能力评价组件';
    }
    (skillDraft.skills || []).forEach((s) => {
      if (!s.id) s.id = smUid('sk');
      s.segments = (s.segments || []).map(normalizeSkillSegment);
      const earnedIds = new Set(s.segments.filter((x) => !x.locked).map((x) => x.id));
      s.segments.forEach((seg) => {
        if (seg.locked && seg.bindTo && !earnedIds.has(seg.bindTo)) seg.bindTo = '';
      });
    });
    skillSelectedId = skillDraft.skills?.[0]?.id || null;
    const firstSkill = skillDraft.skills?.find((s) => s.id === skillSelectedId) || null;
    skSelectedSegId = pickDefaultSegId(firstSkill);
    const firstSeg = firstSkill?.segments.find((s) => s.id === skSelectedSegId) || null;
    resetConvertDraftForSeg(firstSeg);
    skillModalTab = 'skills';
    skEarnedGroupOpen = true;
    skLockedGroupOpen = true;
    skPickerSegId = null;
    resetSkillDirty();
    renderSkillAssetPicker();
    renderSkillModalBody(false);
    document.getElementById('modal-skill').classList.remove('hidden');
  }

  function getArticleSkillAssets(doc) {
    if (!doc || !doc.imgFolder) return [];
    const prefix = doc.imgFolder + '/';
    return Object.keys(ASSET_MAP)
      .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .sort()
      .map((diskPath) => {
        const filename = diskPath.slice(prefix.length);
        const relPath = `${doc.relImgPrefix}/${filename}`;
        return {
          relPath,
          diskPath,
          filename,
          defaultLabel: inferStackIconLabel(filename),
          previewUrl: getAssetUrl(doc, relPath),
        };
      });
  }

  function countSkillAssetUsage(src) {
    if (!skillDraft || !skillDraft.skills) return 0;
    let c = 0;
    skillDraft.skills.forEach((sk) => {
      (sk.segments || []).forEach((seg) => {
        if ((seg.stack || []).some((it) => it && it.src === src)) c++;
      });
    });
    return c;
  }

  function uploadFileToDocImageLibrary(file, onDone) {
    const doc = getDoc();
    if (!file || !doc || !doc.imgFolder) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiPost('/__editor_api/upload-asset', {
          targetDir: doc.imgFolder,
          filename: file.name,
          dataUrl: reader.result,
        });
        ASSET_MAP[res.diskPath] = { path: res.diskPath, size: res.size, mtime: Date.now() };
        if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
        renderAssetsPanel();
        const relPath = `${doc.relImgPrefix}/${res.filename}`;
        showToast(`已写入当前文章图片库：${res.diskPath}`);
        onDone && onDone({ relPath, filename: res.filename, defaultLabel: inferStackIconLabel(res.filename) });
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  }

  async function saveSvgToDocImageLibrary(rawFilename, svgCode, onDone) {
    const doc = getDoc();
    if (!doc || !doc.imgFolder) {
      showToast('未检测到当前文章图库目录');
      return;
    }
    let fname = String(rawFilename || 'custom-icon.svg').trim().replace(/\s+/g, '_');
    if (!fname.toLowerCase().endsWith('.svg')) fname += '.svg';
    const dataUrl = `data:image/svg+xml;base64,${utf8ToBase64(svgCode)}`;
    try {
      const res = await apiPost('/__editor_api/upload-asset', {
        targetDir: doc.imgFolder,
        filename: fname,
        dataUrl,
      });
      ASSET_MAP[res.diskPath] = { path: res.diskPath, size: res.size, mtime: Date.now() };
      if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
      renderAssetsPanel();
      const relPath = `${doc.relImgPrefix}/${res.filename}`;
      showToast(`✨ 已保存纯白 SVG 至文章图库：${res.diskPath}`);
      onDone && onDone({ relPath, filename: res.filename, defaultLabel: inferStackIconLabel(res.filename) });
    } catch (err) {
      showToast(`保存 SVG 失败：${err.message}`);
    }
  }

  function renderSkillAssetPicker() {
    const overlay = document.getElementById('skill-asset-picker');
    if (!overlay) return;
    if (!skPickerSegId || !skillDraft) {
      overlay.classList.add('hidden');
      overlay.innerHTML = '';
      return;
    }
    const activeSkill = (skillDraft.skills || []).find((s) => s.id === skillSelectedId);
    const seg = activeSkill?.segments.find((s) => s.id === skPickerSegId);
    if (!seg) {
      skPickerSegId = null;
      overlay.classList.add('hidden');
      overlay.innerHTML = '';
      return;
    }
    if (!Array.isArray(seg.stack)) seg.stack = [];

    const doc = getDoc();
    const articleAssets = getArticleSkillAssets(doc);
    const pickedSet = new Set(seg.stack.map((it) => it.src));
    const q = skPickerSearch.trim().toLowerCase();

    const filtered = articleAssets.filter((a) => !q || a.filename.toLowerCase().includes(q) || a.defaultLabel.toLowerCase().includes(q));

    const previewSvgCode = skSvgDraftRaw.trim().startsWith('<svg')
      ? skSvgDraftRaw.trim()
      : buildGeneratedWhiteSvg(skSvgDraftText);
    const previewSvgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSvgCode)}`;

    overlay.classList.remove('hidden');
    overlay.innerHTML = `
      <div class="sk-picker-dialog">
        <div class="sk-picker-head">
          <div style="min-width:0;">
            <div class="truncate" style="font-size:13px;font-weight:600;color:#fff;">为「${escHtml(seg.title || '当前阶段')}」选取或创建图标</div>
            <div class="mono truncate" style="font-size:11px;color:#7dd3fc;margin-top:1px;">当前文章图片库：${escHtml(doc?.imgFolder || 'src/content/_Images_About')} · 已选 ${seg.stack.length} 项</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <div class="sk-modal-tabs">
              <button type="button" data-pk-mode="article" class="sk-mtab-btn ${skPickerMode !== 'create-svg' ? 'is-active' : ''}">🖼 当前文章图库 (${articleAssets.length})</button>
              <button type="button" data-pk-mode="create-svg" class="sk-mtab-btn ${skPickerMode === 'create-svg' ? 'is-active' : ''}">✎ 新建纯白 SVG</button>
            </div>
            <button type="button" data-pk-close class="icon-action-btn" title="关闭">✕</button>
          </div>
        </div>

        ${skPickerMode !== 'create-svg' ? `
          <div class="sk-picker-bar">
            <input data-pk-search type="text" class="field-input" style="max-width:250px;padding:4px 9px;" value="${escAttr(skPickerSearch)}" placeholder="按软件名或文件名筛选..." />
            <div style="display:flex;align-items:center;gap:8px;">
              <label class="btn-accent-cyan" style="cursor:pointer;">
                <span>⬆ 上传 SVG / PNG 到当前图库</span>
                <input data-pk-upload type="file" accept="image/*,.svg" multiple class="hidden" />
              </label>
            </div>
          </div>
          <div class="sk-picker-scroll">
            <div class="sk-asset-grid">
              ${filtered.map((a) => {
                const isPicked = pickedSet.has(a.relPath);
                return `
                  <div class="sk-asset-tile ${isPicked ? 'is-picked' : ''}" data-pk-toggle="${escAttr(a.relPath)}" data-pk-label="${escAttr(a.defaultLabel)}">
                    <span class="sk-asset-check">✓</span>
                    <div class="sk-asset-thumb"><img src="${escAttr(a.previewUrl)}" alt="${escAttr(a.filename)}" /></div>
                    <div style="width:100%;text-align:center;min-width:0;">
                      <div class="truncate" style="font-size:11.5px;font-weight:500;color:#fff;">${escHtml(a.defaultLabel)}</div>
                      <div class="mono truncate" style="font-size:10px;color:rgba(196,181,253,0.55);">${escHtml(a.filename)}</div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
            ${!filtered.length ? `<div class="text-muted" style="text-align:center;padding:34px 0;">当前文章图库暂无匹配图片，可点右上角直接上传或切换「✎ 新建纯白 SVG」</div>` : ''}
          </div>
        ` : `
          <div class="sk-picker-scroll" style="display:flex;flex-direction:column;gap:12px;">
            <div class="sk-svg-preview-card">
              <div class="sk-svg-preview-box"><img id="sk-svg-prev-img" src="${escAttr(previewSvgUrl)}" alt="SVG Preview" /></div>
              <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:3px;">
                <div style="font-size:12px;font-weight:600;color:#fff;">新建纯白 SVG 图标（落盘到当前文章图片库）</div>
                <div class="mono truncate" style="font-size:11px;color:#7dd3fc;">保存目录：${escHtml(doc?.imgFolder || 'src/content/_Images_About')}/<span id="sk-svg-prev-fname">${escHtml(skSvgDraftName)}</span></div>
                <div class="text-muted" style="font-size:11px;">生成纯白矢量图形，添加到技术栈后即可在主界面自由染色</div>
              </div>
            </div>

            <div class="sk-create-grid-3">
              <div class="prop-group">
                <label class="prop-label">保存文件名 (.svg)</label>
                <input data-pk-svg="name" type="text" class="field-input mono" value="${escAttr(skSvgDraftName)}" placeholder="my-tool.svg" />
              </div>
              <div class="prop-group">
                <label class="prop-label">展示名称（可留空）</label>
                <input data-pk-svg="label" type="text" class="field-input" value="${escAttr(skSvgDraftLabel)}" placeholder="留空则纯图标" />
              </div>
              <div class="prop-group">
                <label class="prop-label">快捷纯白徽章字 (1-4字)</label>
                <input data-pk-svg="text" type="text" maxlength="4" class="field-input mono" style="text-align:center;" value="${escAttr(skSvgDraftText)}" placeholder="3D" />
              </div>
            </div>

            <div class="prop-group">
              <label class="prop-label">
                <span>或直接粘贴外部 &lt;svg&gt;...&lt;/svg&gt; 源码（填写后优先使用源码）</span>
                <button type="button" data-pk-svg-clear class="glass-btn xs">清空源码</button>
              </label>
              <textarea data-pk-svg="raw" rows="5" class="field-textarea mono" style="font-size:11.5px;min-height:92px;" placeholder="<svg xmlns=&quot;http://www.w3.org/2000/svg&quot; viewBox=&quot;0 0 24 24&quot;>...</svg>">${escHtml(skSvgDraftRaw)}</textarea>
            </div>

            <div style="display:flex;justify-content:flex-end;">
              <button type="button" data-pk-svg-save class="btn-primary-glow">✨ 保存到当前文章图库并立即引用</button>
            </div>
          </div>
        `}

        <div class="sk-picker-foot">
          <span class="text-muted" style="font-size:11px;">点图标即可多选/取消 · 返回后可为每个图标单独选色染色</span>
          <button type="button" data-pk-close class="btn-primary-glow">完成 (${seg.stack.length})</button>
        </div>
      </div>
    `;

    overlay.querySelectorAll('[data-pk-close]').forEach((b) => {
      b.onclick = () => { skPickerSegId = null; renderSkillAssetPicker(); };
    });
    overlay.onclick = (e) => {
      if (e.target === overlay) { skPickerSegId = null; renderSkillAssetPicker(); }
    };
    overlay.querySelectorAll('[data-pk-mode]').forEach((b) => {
      b.onclick = () => { skPickerMode = b.dataset.pkMode; renderSkillAssetPicker(); };
    });

    const searchIn = overlay.querySelector('[data-pk-search]');
    if (searchIn) {
      searchIn.oninput = () => {
        skPickerSearch = searchIn.value;
        renderSkillAssetPicker();
        const again = overlay.querySelector('[data-pk-search]');
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
      };
    }

    const upIn = overlay.querySelector('[data-pk-upload]');
    if (upIn) {
      upIn.onchange = (e) => {
        const files = Array.from(e.target.files || []);
        files.forEach((f) => {
          uploadFileToDocImageLibrary(f, (uploaded) => {
            if (!seg.stack.some((it) => it.src === uploaded.relPath)) {
              seg.stack.push({ src: uploaded.relPath, label: uploaded.defaultLabel, color: '#ffffff' });
              markSkillDirty();
            }
            skPickerMode = 'article';
            renderSkillModalBody(true);
            renderSkillAssetPicker();
          });
        });
        e.target.value = '';
      };
    }

    overlay.querySelectorAll('[data-pk-toggle]').forEach((tile) => {
      tile.onclick = () => {
        const rel = tile.dataset.pkToggle;
        const defLbl = tile.dataset.pkLabel || '';
        const idx = seg.stack.findIndex((it) => it.src === rel);
        if (idx >= 0) seg.stack.splice(idx, 1);
        else seg.stack.push({ src: rel, label: defLbl, color: '#ffffff' });
        markSkillDirty();
        renderSkillModalBody(true);
        renderSkillAssetPicker();
      };
    });

    const syncSvgPrev = () => {
      const code = skSvgDraftRaw.trim().startsWith('<svg')
        ? skSvgDraftRaw.trim()
        : buildGeneratedWhiteSvg(skSvgDraftText);
      const img = document.getElementById('sk-svg-prev-img');
      if (img) img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code)}`;
      const fn = document.getElementById('sk-svg-prev-fname');
      if (fn) fn.textContent = skSvgDraftName.toLowerCase().endsWith('.svg') ? skSvgDraftName : `${skSvgDraftName || 'icon'}.svg`;
    };
    overlay.querySelectorAll('[data-pk-svg]').forEach((el) => {
      el.oninput = () => {
        const f = el.dataset.pkSvg;
        if (f === 'name') skSvgDraftName = el.value;
        else if (f === 'label') skSvgDraftLabel = el.value;
        else if (f === 'text') skSvgDraftText = el.value;
        else if (f === 'raw') skSvgDraftRaw = el.value;
        syncSvgPrev();
      };
    });
    const clearBtn = overlay.querySelector('[data-pk-svg-clear]');
    if (clearBtn) clearBtn.onclick = () => { skSvgDraftRaw = ''; renderSkillAssetPicker(); };

    const saveSvgBtn = overlay.querySelector('[data-pk-svg-save]');
    if (saveSvgBtn) {
      saveSvgBtn.onclick = () => {
        const code = skSvgDraftRaw.trim().startsWith('<svg')
          ? skSvgDraftRaw.trim()
          : buildGeneratedWhiteSvg(skSvgDraftText);
        saveSvgToDocImageLibrary(skSvgDraftName, code, (saved) => {
          if (!seg.stack.some((it) => it.src === saved.relPath)) {
            seg.stack.push({ src: saved.relPath, label: skSvgDraftLabel.trim(), color: '#ffffff' });
            markSkillDirty();
          }
          skPickerMode = 'article';
          renderSkillModalBody(true);
          renderSkillAssetPicker();
        });
      };
    }
  }

  function executeSkillConversion(skill, lockedSegId, amount, explicitTargetId) {
    const lockedSeg = (skill.segments || []).find((s) => s.id === lockedSegId && s.locked);
    if (!lockedSeg) return;
    const maxAmt = Math.max(0, Number(lockedSeg.delta) || 0);
    const amt = Math.min(maxAmt, Math.max(0.5, Number(amount) || 0));
    if (amt <= 0) return;

    let targetEarned = null;
    if (lockedSeg.bindTo) {
      targetEarned = skill.segments.find((s) => s.id === lockedSeg.bindTo && !s.locked);
    } else if (explicitTargetId && explicitTargetId !== '__new__') {
      targetEarned = skill.segments.find((s) => s.id === explicitTargetId && !s.locked);
    }

    const isFull = Math.abs(maxAmt - amt) < 0.001;
    if (targetEarned) {
      targetEarned.delta = Number((Number(targetEarned.delta) + amt).toFixed(1));
      if (!lockedSeg.bindTo && !isFull) lockedSeg.bindTo = targetEarned.id;
    } else {
      const created = {
        id: smUid('seg'),
        delta: Number(amt.toFixed(1)),
        locked: false,
        tag: '',
        bindTo: '',
        title: lockedSeg.title || '已达成阶段',
        desc: lockedSeg.desc || '',
        color: '',
        stack: JSON.parse(JSON.stringify(lockedSeg.stack || [])),
      };
      skill.segments.push(created);
      targetEarned = created;
      if (!isFull) lockedSeg.bindTo = created.id;
    }

    if (isFull) {
      skill.segments = skill.segments.filter((s) => s.id !== lockedSeg.id);
      skSelectedSegId = targetEarned.id;
      showToast(`✨ 「${lockedSeg.title || '未达成目标'}」已全部 +${amt}% 转化并合入「${targetEarned.title || '已达成'}」`);
    } else {
      lockedSeg.delta = Number((maxAmt - amt).toFixed(1));
      resetConvertDraftForSeg(lockedSeg);
      showToast(`⚡ 已转化 +${amt}% 至「${targetEarned.title || '已达成'}」，该未达成剩余 ${lockedSeg.delta}%`);
    }

    markSkillDirty();
    renderSkillModalBody(true);
  }

  function renderInlineTooltipPreviewHtml(skill, seg) {
    if (!skill || !seg) return '';
    const isLocked = Boolean(seg.locked);
    const color = seg.color || skill.color || '#8b5cf6';
    const rgb = smHexToRgb(color);
    const lockedTag = (seg.tag || '').trim();
    const titleText = (seg.title || skill.name || '未命名阶段').trim();
    const descText = (seg.desc || '').trim();
    const stack = (seg.stack || []).map(normalizeStackItem).filter(Boolean);

    const dotHtml = isLocked
      ? `<span class="sm-studio-dot" style="border:1.5px dashed rgba(${rgb.r},${rgb.g},${rgb.b},0.85);background:rgba(${rgb.r},${rgb.g},${rgb.b},0.16);"></span>`
      : `<span class="sm-studio-dot" style="background:${escAttr(color)};box-shadow:0 0 8px rgba(${rgb.r},${rgb.g},${rgb.b},0.95);"></span>`;

    const rightBadgeHtml = isLocked
      ? (lockedTag
        ? `<span class="truncate" style="font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;flex-shrink:0;max-width:120px;background:rgba(${rgb.r},${rgb.g},${rgb.b},0.12);color:rgba(${rgb.r},${rgb.g},${rgb.b},0.92);border:1px dashed rgba(${rgb.r},${rgb.g},${rgb.b},0.5);">${escHtml(lockedTag)}</span>`
        : '')
      : `<span class="mono" style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;flex-shrink:0;background:rgba(${rgb.r},${rgb.g},${rgb.b},0.22);color:${escAttr(color)};border:1px solid rgba(${rgb.r},${rgb.g},${rgb.b},0.58);">+${escHtml(seg.delta)}%</span>`;

    const stackHtml = stack.length ? `
      <div class="sm-studio-tip-stack">
        ${stack.map((item) => {
          const lbl = item.label.trim();
          const tint = (item.color || '#ffffff').trim();
          const isOrig = tint.toLowerCase() === 'original';
          const chipRgb = !isOrig && /^#[0-9a-f]{3,6}$/i.test(tint) && tint.toLowerCase() !== '#ffffff' && tint.toLowerCase() !== '#fff'
            ? smHexToRgb(tint)
            : rgb;
          const iconEl = renderStudioTintedIconHtml(item.src, tint, 'sm-studio-tip-mask', 'sm-studio-tip-img', lbl);
          return `<span class="sm-studio-tip-chip ${lbl ? '' : 'is-icon-only'}" style="--chip-rgb:${chipRgb.r}, ${chipRgb.g}, ${chipRgb.b};">${iconEl}${lbl ? `<span>${escHtml(lbl)}</span>` : ''}</span>`;
        }).join('')}
      </div>
    ` : '';

    return `
      <div class="sk-inline-tip-wrap ${isLocked ? 'is-locked-tip' : ''}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;${descText ? 'margin-bottom:7px;' : ''}">
          <div style="display:flex;align-items:center;gap:7px;min-width:0;">
            ${dotHtml}
            <span class="truncate" style="font-size:13px;font-weight:600;color:${isLocked ? '#e2e8f0' : '#f8fafc'};">${escHtml(titleText)}</span>
          </div>
          ${rightBadgeHtml}
        </div>
        ${descText ? `<div style="font-size:12px;line-height:1.6;color:${isLocked ? 'rgba(203,213,225,0.88)' : '#dbeafe'};white-space:pre-line;word-break:break-word;">${escHtml(descText)}</div>` : ''}
        ${stackHtml}
      </div>
    `;
  }

  function wireModalLiveTrack(trackEl) {
    if (!trackEl) return;
    trackEl.querySelectorAll('.sm-studio-seg').forEach((segBtn) => {
      segBtn.classList.toggle('is-selected-seg', segBtn.dataset.segId === skSelectedSegId);
      segBtn.addEventListener('mouseenter', () => {
        highlightStudioTrack(trackEl, segBtn);
        showStudioSkillTooltip(segBtn, false);
      });
      segBtn.addEventListener('mouseleave', () => {
        hideStudioSkillTooltip(true);
      });
      segBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        hideStudioSkillTooltip(true);
        const sid = segBtn.dataset.segId;
        if (!sid || sid === skSelectedSegId) return;
        skSelectedSegId = sid;
        const activeSkill = (skillDraft?.skills || []).find((s) => s.id === skillSelectedId);
        const segObj = activeSkill?.segments.find((s) => s.id === sid);
        resetConvertDraftForSeg(segObj);
        renderSkillModalBody(true);
      });
    });
  }

  function updateSkillModalMiniBar(skill) {
    const wrap = document.getElementById('skill-modal-body');
    if (!wrap || !skill) return;
    const stats = getSkillStats(skill);
    const { earned, locked } = getOrderedSkillSegments(skill);
    const scale = Math.max(100, stats.total);
    const rgb = smHexToRgb(skill.color);

    const leftCard = wrap.querySelector(`[data-sk-select="${skill.id}"]`);
    if (leftCard) {
      const leftName = leftCard.querySelector('[data-sk-left-name]');
      if (leftName) leftName.textContent = skill.name || '未命名能力';
      const leftLabel = leftCard.querySelector('[data-sk-pct]');
      if (leftLabel) {
        leftLabel.textContent = (skill.label || '').trim() || `${stats.earnedTotal}%`;
        leftLabel.style.color = skill.color;
      }
      const leftEarned = leftCard.querySelector('[data-sk-left-earned]');
      if (leftEarned) leftEarned.textContent = `${stats.earnedTotal}%`;
      const leftLocked = leftCard.querySelector('[data-sk-left-locked]');
      if (leftLocked) leftLocked.textContent = `${stats.lockedTotal}%`;

      const leftMiniBar = leftCard.querySelector('.sk-mini-bar');
      if (leftMiniBar) {
        const visEarned = earned.filter((seg) => (Number(seg.delta) || 0) > 0);
        const visLocked = locked.filter((seg) => (Number(seg.delta) || 0) > 0);
        leftMiniBar.innerHTML = [
          ...visEarned.map((seg, sIdx) => {
            const w = (seg.delta / scale) * 100;
            const op = (0.62 + (sIdx / Math.max(1, visEarned.length)) * 0.38).toFixed(2);
            return `<span class="sk-mini-seg" style="width:${w}%;background:${escAttr(seg.color || skill.color)};opacity:${op};"></span>`;
          }),
          ...visLocked.map((seg) => {
            const w = (seg.delta / scale) * 100;
            return `<span class="sk-mini-seg sk-mini-seg--locked" style="width:${w}%;--seg-rgb:${rgb.r}, ${rgb.g}, ${rgb.b};"></span>`;
          }),
        ].join('');
      }
    }

    const activeTot = wrap.querySelector('[data-sk-active-total]');
    if (activeTot) {
      activeTot.textContent = `已达成 ${stats.earnedTotal}% · 未达成 ${stats.lockedTotal}% · 共 ${stats.total}%${stats.total > 100 ? ' (超100%)' : ''}`;
      activeTot.style.color = stats.total > 100 ? '#fbbf24' : 'rgba(196,181,253,0.82)';
    }
    const earnedMeta = wrap.querySelector('[data-sk-earned-meta]');
    if (earnedMeta) earnedMeta.textContent = `${earned.length} 项 · ${stats.earnedTotal}%`;
    const lockedMeta = wrap.querySelector('[data-sk-locked-meta]');
    if (lockedMeta) lockedMeta.textContent = `${locked.length} 项 · ${stats.lockedTotal}%`;

    const miniInner = wrap.querySelector('[data-sk-mini-inner]');
    if (miniInner) {
      miniInner.innerHTML = buildStudioSkillSegmentsHtml(skill, 0, 'modal-mini-');
      wireModalLiveTrack(miniInner.closest('[data-sk-modal-track]'));
    }

    const activeSeg = skill.segments.find((s) => s.id === skSelectedSegId);
    const tipHost = wrap.querySelector('[data-sk-inline-tip]');
    if (tipHost && activeSeg) {
      tipHost.innerHTML = renderInlineTooltipPreviewHtml(skill, activeSeg);
    }
  }

  function renderSkillModalBody(preserveScroll = false) {
    const wrap = document.getElementById('skill-modal-body');
    if (!wrap || !skillDraft) return;
    const prevLeftScroll = preserveScroll ? (wrap.querySelector('[data-sk-scroll="left"]')?.scrollTop || 0) : 0;
    const prevMidScroll = preserveScroll ? (wrap.querySelector('[data-sk-scroll="mid"]')?.scrollTop || 0) : 0;
    const prevRightScroll = preserveScroll ? (wrap.querySelector('[data-sk-scroll="right"]')?.scrollTop || 0) : 0;

    document.querySelectorAll('[data-sk-mtab]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.skMtab === skillModalTab);
    });

    /* ----- TAB 2: Dedicated Spacious Title & Multi-line Subtitle View ----- */
    if (skillModalTab === 'meta') {
      wrap.innerHTML = `
        <div class="sk-meta-view">
          <div class="sk-meta-inner">
            <div class="sk-meta-top">
              <div class="prop-group">
                <label class="prop-label">组件标题 (title)</label>
                <input data-sk-meta="title" type="text" class="field-input" value="${escAttr(skillDraft.title || '')}" placeholder="个人能力成长档案" />
              </div>
              <div class="prop-group">
                <label class="prop-label">HUD 角标 (badge)</label>
                <input data-sk-meta="badge" type="text" class="field-input mono" value="${escAttr(skillDraft.badge || '')}" placeholder="SKILL MATRIX" />
              </div>
            </div>
            <div class="prop-group">
              <label class="prop-label">
                <span>副标题提示 (subtitle · 支持按 Enter 换行，可拖拽右下角放大)</span>
                <span class="mono text-muted" style="font-size:10.5px;">多行文本</span>
              </label>
              <textarea data-sk-meta="subtitle" rows="7" class="field-textarea sk-subtitle-ta" placeholder="输入免责声明、阶段说明或更新记录，支持任意换行...">${escHtml(skillDraft.subtitle || '')}</textarea>
            </div>
            <div class="sk-meta-preview">
              <div class="mono text-muted" style="font-size:11px;">头部即时预览</div>
              <div class="sm-studio-head-top">
                <span class="sm-studio-hud" data-sk-meta-prev-badge>${escHtml(skillDraft.badge || 'SKILL MATRIX')}</span>
                <span class="sm-studio-title" data-sk-meta-prev-title>${escHtml(skillDraft.title || '个人能力成长档案')}</span>
              </div>
              <div class="sm-studio-sub" data-sk-meta-prev-sub>${escHtml(skillDraft.subtitle || '')}</div>
            </div>
          </div>
        </div>
      `;
      wrap.querySelectorAll('[data-sk-meta]').forEach((inp) => {
        inp.oninput = () => {
          skillDraft[inp.dataset.skMeta] = inp.value;
          markSkillDirty();
          const b = wrap.querySelector('[data-sk-meta-prev-badge]');
          const t = wrap.querySelector('[data-sk-meta-prev-title]');
          const s = wrap.querySelector('[data-sk-meta-prev-sub]');
          if (b) b.textContent = skillDraft.badge || 'SKILL MATRIX';
          if (t) t.textContent = skillDraft.title || '个人能力成长档案';
          if (s) s.textContent = skillDraft.subtitle || '';
        };
      });
      return;
    }

    /* ----- TAB 3: Current Article Image Library ----- */
    if (skillModalTab === 'assets') {
      const doc = getDoc();
      const articleAssets = getArticleSkillAssets(doc);
      wrap.innerHTML = `
        <div class="sk-meta-view" style="padding:18px 24px;">
          <div style="max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:16px;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 15px;border-radius:12px;background:rgba(255,255,255,0.025);border:1px solid rgba(167,139,250,0.18);">
              <div>
                <div style="font-size:12.5px;font-weight:600;color:#fff;">当前文章图片库 <span class="mono" style="color:#7dd3fc;">${escHtml(doc?.imgFolder || 'src/content/_Images_About')}</span></div>
                <div class="text-muted" style="font-size:11px;margin-top:2px;">图库中的所有 SVG / PNG 均可在「能力与分段 → 右侧属性检查器」中引用、修改展示名称并自由染色</div>
              </div>
              <label class="btn-accent-cyan" style="cursor:pointer;">
                <span>⬆ 上传 SVG / PNG 到文章图库</span>
                <input data-sk-lib-upload type="file" accept="image/*,.svg" multiple class="hidden" />
              </label>
            </div>

            ${articleAssets.length ? `
              <div>
                <div style="font-size:12px;font-weight:600;color:#ddd6fe;margin-bottom:8px;">当前文章图片库 (${articleAssets.length})</div>
                <div class="sk-asset-grid">
                  ${articleAssets.map((a) => {
                    const used = countSkillAssetUsage(a.relPath);
                    return `
                      <div class="sk-asset-tile" style="cursor:default;">
                        <span class="sk-asset-usage mono" style="background:${used ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.05)'};color:${used ? '#7dd3fc' : 'rgba(196,181,253,0.48)'};">引用 ${used}</span>
                        <div class="sk-asset-thumb"><img src="${escAttr(a.previewUrl)}" alt="${escAttr(a.filename)}" /></div>
                        <div style="width:100%;text-align:center;min-width:0;">
                          <div class="truncate" style="font-size:11.5px;font-weight:500;color:#fff;">${escHtml(a.defaultLabel)}</div>
                          <div class="mono truncate" style="font-size:10px;color:rgba(196,181,253,0.55);">${escHtml(a.filename)}</div>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : `<div class="text-muted" style="text-align:center;padding:24px;border:1px dashed rgba(167,139,250,0.2);border-radius:10px;">当前文章图片库中暂无文件，可点上方上传</div>`}
          </div>
        </div>
      `;
      const libUp = wrap.querySelector('[data-sk-lib-upload]');
      if (libUp) {
        libUp.onchange = (e) => {
          Array.from(e.target.files || []).forEach((f) => {
            uploadFileToDocImageLibrary(f, () => renderSkillModalBody(false));
          });
          e.target.value = '';
        };
      }
      return;
    }

    /* ----- TAB 1: Pro 3-Column Master-Detail Workbench ----- */
    if (!skillDraft.skills.some((s) => s.id === skillSelectedId)) {
      skillSelectedId = skillDraft.skills[0]?.id || null;
    }
    const activeSkill = skillDraft.skills.find((s) => s.id === skillSelectedId) || null;
    if (activeSkill && !activeSkill.segments.some((s) => s.id === skSelectedSegId)) {
      skSelectedSegId = pickDefaultSegId(activeSkill);
      const nextSeg = activeSkill.segments.find((s) => s.id === skSelectedSegId);
      resetConvertDraftForSeg(nextSeg);
    }
    const activeSeg = activeSkill ? (activeSkill.segments.find((s) => s.id === skSelectedSegId) || null) : null;

    const leftCardsHtml = skillDraft.skills.map((sk, idx) => {
      const stats = getSkillStats(sk);
      const { earned, locked } = getOrderedSkillSegments(sk);
      const scale = Math.max(100, stats.total);
      const rgb = smHexToRgb(sk.color);
      const isSel = sk.id === skillSelectedId;

      return `
        <div class="sk-list-card ${isSel ? 'is-sel' : ''}" data-sk-select="${escAttr(sk.id)}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:5px;">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
              <span class="sm-studio-dot" style="background:${escAttr(sk.color)};box-shadow:0 0 8px ${escAttr(sk.color)};"></span>
              <span data-sk-left-name class="truncate" style="font-size:12px;font-weight:600;color:#fff;">${escHtml(sk.name)}</span>
            </div>
            <span class="sk-nav-actions">
              <button data-sk-move="${escAttr(sk.id)}" data-dir="-1" type="button" class="glass-btn xs" style="padding:1px 4px;" ${idx === 0 ? 'disabled' : ''} title="上移">↑</button>
              <button data-sk-move="${escAttr(sk.id)}" data-dir="1" type="button" class="glass-btn xs" style="padding:1px 4px;" ${idx === skillDraft.skills.length - 1 ? 'disabled' : ''} title="下移">↓</button>
              <button data-sk-del="${escAttr(sk.id)}" type="button" class="glass-btn xs text-rose" style="padding:1px 4px;" title="删除能力">✕</button>
            </span>
          </div>
          <div class="sk-mini-bar">
            ${(() => {
              const visEarned = earned.filter((seg) => (Number(seg.delta) || 0) > 0);
              const visLocked = locked.filter((seg) => (Number(seg.delta) || 0) > 0);
              return [
                ...visEarned.map((seg, sIdx) => {
                  const w = (seg.delta / scale) * 100;
                  const op = (0.62 + (sIdx / Math.max(1, visEarned.length)) * 0.38).toFixed(2);
                  return `<span class="sk-mini-seg" style="width:${w}%;background:${escAttr(seg.color || sk.color)};opacity:${op};"></span>`;
                }),
                ...visLocked.map((seg) => {
                  const w = (seg.delta / scale) * 100;
                  return `<span class="sk-mini-seg sk-mini-seg--locked" style="width:${w}%;--seg-rgb:${rgb.r}, ${rgb.g}, ${rgb.b};"></span>`;
                }),
              ].join('');
            })()}
          </div>
          <div class="mono" style="margin-top:5px;display:flex;justify-content:space-between;align-items:center;gap:4px;font-size:10px;color:rgba(196,181,253,0.56);">
            <span data-sk-pct class="truncate" style="color:${escAttr(sk.color)};font-family:inherit;font-weight:500;">${escHtml((sk.label || '').trim() || `${stats.earnedTotal}%`)}</span>
            <span style="flex-shrink:0;"><span data-sk-left-earned>${stats.earnedTotal}%</span> / <span data-sk-left-locked>${stats.lockedTotal}%</span></span>
          </div>
        </div>
      `;
    }).join('');

    const renderSkRowMiniStack = (seg) => {
      const stack = (seg.stack || []).map(normalizeStackItem).filter(Boolean);
      if (!stack.length) return '';
      return `
        <span class="sk-row-mini-stack" data-sk-row-stack="${escAttr(seg.id)}">
          ${stack.slice(0, 3).map((it) => `<span class="sk-row-mini-box" title="${escAttr(it.label || it.src)}">${renderStudioTintedIconHtml(it.src, it.color, 'sk-row-mini-mask', 'sk-row-mini-img', it.label)}</span>`).join('')}
          ${stack.length > 3 ? `<span class="mono" style="font-size:9.5px;color:rgba(196,181,253,0.6);">+${stack.length - 3}</span>` : ''}
        </span>
      `;
    };

    let stageHtml = '<div class="text-muted" style="text-align:center;padding:64px 0;">请在左侧选择或新增一项能力</div>';

    if (activeSkill) {
      const stats = getSkillStats(activeSkill);
      const { earned, locked } = getOrderedSkillSegments(activeSkill);

      const topBarHtml = `
        <div class="sk-skill-topbar">
          <div class="sk-skill-topbar-row">
            <div class="sk-identity-inline">
              <span class="sm-studio-dot" style="background:${escAttr(activeSkill.color)};box-shadow:0 0 10px ${escAttr(activeSkill.color)};"></span>
              <input data-sk-field="name" type="text" class="sk-inline-input sk-inline-input--name" value="${escAttr(activeSkill.name)}" placeholder="能力名称" title="能力名称" />
              <input data-sk-field="label" type="text" class="sk-inline-input sk-inline-input--label" value="${escAttr(activeSkill.label || '')}" placeholder="右侧评价(如小有所成)" title="进度条右侧展示的评价文字" style="color:${escAttr(activeSkill.color)};" />
              <div class="sk-color-row" title="切换能力主题色">
                ${SKILL_COLOR_PRESETS.map((c) => `
                  <button type="button" data-sk-pick-color="${c.hex}" title="${c.name}" class="sk-swatch ${activeSkill.color.toLowerCase() === c.hex ? 'is-act' : ''}" style="background:${c.hex};"></button>
                `).join('')}
                <label class="sk-color-custom-pill" title="自定义主题色">
                  <input data-sk-field="color" type="color" value="${escAttr(activeSkill.color)}" />
                </label>
              </div>
            </div>
            <span data-sk-active-total class="mono" style="font-size:11px;flex-shrink:0;color:${stats.total > 100 ? '#fbbf24' : 'rgba(196,181,253,0.82)'};">已达成 ${stats.earnedTotal}% · 未达成 ${stats.lockedTotal}% · 共 ${stats.total}%${stats.total > 100 ? ' (超100%)' : ''}</span>
          </div>
          <div class="sk-bar-hint-row">
            <div class="sm-studio-track" data-sm-track data-sk-modal-track>
              <div class="sm-studio-ticks">
                <span class="sm-studio-tick" style="left:25%;"></span>
                <span class="sm-studio-tick" style="left:50%;"></span>
                <span class="sm-studio-tick" style="left:75%;"></span>
              </div>
              <div class="sm-studio-track-inner" data-sk-mini-inner>
                ${buildStudioSkillSegmentsHtml(activeSkill, 0, 'modal-mini-')}
              </div>
            </div>
            <span class="text-muted hide-sm" style="font-size:10.5px;flex-shrink:0;">点击进度段可直接选中</span>
          </div>
        </div>
      `;

      /* Column 2: Clean Segment Outline List (Zero Accordion Forms!) */
      const earnedOutlineHtml = earned.map((seg, idx) => {
        const isSel = seg.id === skSelectedSegId;
        const boundChildren = locked.filter((l) => l.bindTo === seg.id);
        return `
          <div class="sk-seg-nav-row ${isSel ? 'is-sel' : ''}" data-sk-select-seg="${escAttr(seg.id)}">
            <div class="sk-seg-nav-top">
              <span data-sk-row-title="${escAttr(seg.id)}" class="truncate" style="font-size:12px;font-weight:600;color:#fff;flex:1;">${escHtml(seg.title || '未命名分段')}</span>
              <span data-sk-row-delta="${escAttr(seg.id)}" class="mono" style="font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;flex-shrink:0;background:rgba(139,92,246,0.2);color:${seg.delta > 0 ? escAttr(activeSkill.color) : 'rgba(196,181,253,0.52)'};">+${seg.delta}%</span>
            </div>
            <div class="sk-seg-nav-sub">
              <div style="display:flex;align-items:center;gap:5px;min-width:0;">
                ${boundChildren.length ? `<span class="mono" style="color:#7dd3fc;">🔗 ${boundChildren.length}</span>` : '<span>已达成</span>'}
                ${renderSkRowMiniStack(seg)}
              </div>
              <span class="sk-nav-actions">
                <button data-seg-move="${escAttr(seg.id)}" data-dir="-1" type="button" class="glass-btn xs" style="padding:0 4px;" ${idx === 0 ? 'disabled' : ''} title="上移">↑</button>
                <button data-seg-move="${escAttr(seg.id)}" data-dir="1" type="button" class="glass-btn xs" style="padding:0 4px;" ${idx === earned.length - 1 ? 'disabled' : ''} title="下移">↓</button>
              </span>
            </div>
          </div>
        `;
      }).join('') || '<div class="text-muted" style="text-align:center;padding:10px 0;font-size:11px;">暂无已达成分段</div>';

      const lockedOutlineHtml = locked.map((seg, idx) => {
        const isSel = seg.id === skSelectedSegId;
        const boundParent = earned.find((e) => e.id === seg.bindTo) || null;
        return `
          <div class="sk-seg-nav-row is-locked ${isSel ? 'is-sel' : ''}" data-sk-select-seg="${escAttr(seg.id)}">
            <div class="sk-seg-nav-top">
              <div style="display:flex;align-items:center;gap:5px;min-width:0;flex:1;">
                <span data-sk-row-title="${escAttr(seg.id)}" class="truncate" style="font-size:12px;font-weight:600;color:#e2e8f0;">${escHtml(seg.title || '未命名目标')}</span>
                <span data-sk-row-tag="${escAttr(seg.id)}" style="font-size:10px;padding:0 5px;border-radius:4px;flex-shrink:0;border:1px dashed rgba(196,181,253,0.35);color:rgba(203,213,225,0.8);${seg.tag ? '' : 'display:none;'}">${escHtml(seg.tag || '')}</span>
              </div>
              <span data-sk-row-delta="${escAttr(seg.id)}" class="mono" style="font-size:11px;flex-shrink:0;color:rgba(196,181,253,0.76);">~${seg.delta}%</span>
            </div>
            <div class="sk-seg-nav-sub">
              <div style="display:flex;align-items:center;gap:5px;min-width:0;">
                <span class="truncate">${boundParent ? `↳ ${escHtml(boundParent.title || '已达成')}` : '独立未达成'}</span>
                ${renderSkRowMiniStack(seg)}
              </div>
              <span class="sk-nav-actions">
                <button data-seg-move="${escAttr(seg.id)}" data-dir="-1" type="button" class="glass-btn xs" style="padding:0 4px;" ${idx === 0 ? 'disabled' : ''} title="上移">↑</button>
                <button data-seg-move="${escAttr(seg.id)}" data-dir="1" type="button" class="glass-btn xs" style="padding:0 4px;" ${idx === locked.length - 1 ? 'disabled' : ''} title="下移">↓</button>
              </span>
            </div>
          </div>
        `;
      }).join('') || '<div class="text-muted" style="text-align:center;padding:10px 0;font-size:11px;">暂无未达成分段</div>';

      /* Column 3: Spacious Dedicated Segment Inspector */
      let inspectorHtml = '<div class="text-muted" style="text-align:center;padding:64px 0;">请在中间列表点选任意分段，或点击「+ 新增」创建分段</div>';

      if (activeSeg) {
        const isLocked = Boolean(activeSeg.locked);
        const boundParent = isLocked ? (earned.find((e) => e.id === activeSeg.bindTo) || null) : null;
        const boundChildren = !isLocked ? locked.filter((l) => l.bindTo === activeSeg.id) : [];
        const stack = (activeSeg.stack || []).map(normalizeStackItem).filter(Boolean);

        const segMax = Math.max(0.5, Number(activeSeg.delta) || 0.5);
        const curAmt = Math.min(segMax, Math.max(0.5, Number(skConvertAmt) || Math.min(segMax, 5)));
        const remainAmt = Number((segMax - curAmt).toFixed(1));
        const gainRatio = (curAmt / segMax) * 100;
        const remainRatio = Math.max(0, 100 - gainRatio);

        inspectorHtml = `
          <div class="sk-inspector-inner">
            <!-- Header -->
            <div class="sk-insp-header">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="sk-type-pill ${isLocked ? 'sk-type-pill--locked' : 'sk-type-pill--earned'}">
                  <span class="${isLocked ? 'sk-dot-locked' : 'sk-dot-earned'}"></span>
                  <span>${isLocked ? '未达成分段' : '已达成分段'}</span>
                </span>
                ${!isLocked && boundChildren.length ? `<span class="mono" style="font-size:11px;color:#7dd3fc;">已关联 ${boundChildren.length} 个未达成目标</span>` : ''}
                ${isLocked && boundParent ? `<span style="font-size:11.5px;color:#7dd3fc;">↳ 绑定至：${escHtml(boundParent.title || '已达成')} (+${boundParent.delta}%)</span>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                ${!isLocked ? `<button data-sk-add-bound-locked="${escAttr(activeSeg.id)}" type="button" class="btn-accent-locked">+ 绑定未达成分段</button>` : ''}
                <button data-seg-del="${escAttr(activeSeg.id)}" type="button" class="glass-btn xs text-rose">🗑 删除此分段</button>
              </div>
            </div>

            <!-- Section 1: Core Fields -->
            <div class="sk-insp-card">
              <div class="sk-form-row-title">
                <div class="prop-group">
                  <label class="prop-label">短标题（悬浮卡片顶部标题）</label>
                  <input data-seg-id="${escAttr(activeSeg.id)}" data-seg-field="title" type="text" class="field-input" value="${escAttr(activeSeg.title || '')}" placeholder="输入该阶段的短标题..." />
                </div>
                <div class="prop-group">
                  <label class="prop-label">占比 (%)</label>
                  <input data-seg-id="${escAttr(activeSeg.id)}" data-seg-field="delta" type="number" min="0" max="100" step="0.5" class="field-input mono" style="text-align:center;" value="${escAttr(activeSeg.delta)}" />
                </div>
              </div>

              ${isLocked ? `
                <div class="prop-grid-2">
                  <div class="prop-group">
                    <label class="prop-label">悬浮右上角角标（留空隐藏）</label>
                    <input data-seg-id="${escAttr(activeSeg.id)}" data-seg-field="tag" type="text" class="field-input" value="${escAttr(activeSeg.tag || '')}" placeholder="如：进阶目标 / 待解锁" />
                  </div>
                  <div class="prop-group">
                    <label class="prop-label">绑定到已达成（0 或 1 个）</label>
                    <select data-seg-id="${escAttr(activeSeg.id)}" data-seg-field="bindTo" class="field-select">
                      <option value="" ${!boundParent ? 'selected' : ''}>不绑定（独立未达成）</option>
                      ${earned.map((e) => `<option value="${escAttr(e.id)}" ${activeSeg.bindTo === e.id ? 'selected' : ''}>${escHtml(e.title || '未命名')} (+${e.delta}%)</option>`).join('')}
                    </select>
                  </div>
                </div>
              ` : ''}

              <div class="prop-group">
                <label class="prop-label">详细描述（悬浮卡片正文 · 支持按 Enter 换行）</label>
                <textarea data-seg-id="${escAttr(activeSeg.id)}" data-seg-field="desc" rows="4" class="field-textarea sk-desc-ta" placeholder="${isLocked ? '写下该阶段的达成标准或目标内容...' : '输入成长记录、作品实践或掌握详情...'}">${escHtml(activeSeg.desc || '')}</textarea>
              </div>
            </div>

            <!-- Section 2 (Locked Only): Always-Ready Tactile Drag Conversion -->
            ${isLocked && Number(activeSeg.delta) > 0 ? `
              <div class="sk-insp-card sk-insp-card--convert">
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                  <span style="font-size:12px;font-weight:600;color:#6ee7b7;">
                    ⚡ 拖动滑杆将未达成转化为已达成 → ${boundParent ? `合入「${escHtml(boundParent.title || '已达成')}」` : '选择或新建已达成'}
                  </span>
                  <button data-sk-confirm-convert="${escAttr(activeSeg.id)}" type="button" class="btn-convert-confirm">✓ 确认转化</button>
                </div>

                ${!boundParent ? `
                  <select data-sk-convert-target class="field-select">
                    <option value="__new__" ${skConvertTarget === '__new__' ? 'selected' : ''}>✨ 自动新建同名「已达成」并绑定剩余未达成</option>
                    ${earned.map((e) => `<option value="${escAttr(e.id)}" ${skConvertTarget === e.id ? 'selected' : ''}>合入已有：${escHtml(e.title || '未命名')} (+${e.delta}%)</option>`).join('')}
                  </select>
                ` : ''}

                <div class="sk-cv-visual-bar">
                  <div data-sk-cv-gain class="sk-cv-gain" style="width:${gainRatio}%;"></div>
                  <div data-sk-cv-rem class="sk-cv-remain" style="width:${remainRatio}%;${remainRatio <= 0.1 ? 'display:none;' : ''}"></div>
                </div>

                <div class="sk-cv-slider-row">
                  <input data-sk-cv-slider type="range" class="sk-cv-range" min="0.5" max="${segMax}" step="0.5" value="${curAmt}" />
                  <button data-sk-cv-max="${segMax}" type="button" class="glass-btn xs">拉满</button>
                </div>

                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;">
                  <div class="mono" style="display:flex;align-items:center;gap:12px;">
                    <span style="color:#6ee7b7;">本次转化 <strong data-sk-cv-amt>+${curAmt}%</strong></span>
                    <span style="color:rgba(196,181,253,0.72);" data-sk-cv-rem-txt>${remainAmt <= 0 ? '✨ 该项将全部达成' : `剩余未达成 ${remainAmt}%`}</span>
                  </div>
                  ${boundParent ? `<span class="mono" style="color:rgba(203,213,225,0.85);" data-sk-cv-parent-txt>${boundParent.delta}% → ${Number((boundParent.delta + curAmt).toFixed(1))}%</span>` : ''}
                </div>
              </div>
            ` : ''}

            <!-- Section 3: Spacious Bottom Tech-Stack Icons Editor -->
            <div class="sk-insp-card">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <div>
                  <div style="font-size:12px;font-weight:600;color:#f3e8ff;">🧩 悬浮底部图标 (${stack.length})</div>
                  <div class="text-muted" style="font-size:11px;margin-top:2px;">可自由修改显示名称（留空则仅显示纯图标），点击色点或取色器给纯白 SVG / PNG 染色</div>
                </div>
                <button type="button" data-sk-open-picker="${escAttr(activeSeg.id)}" class="btn-accent-cyan">+ 从文章图库选取 / 新建 SVG</button>
              </div>

              ${stack.length ? `
                <div class="sk-icon-list">
                  ${stack.map((item, sIdx) => {
                    const isOrig = (item.color || '#ffffff').toLowerCase() === 'original';
                    const pickerVal = /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#ffffff';
                    const fname = String(item.src || '').split('/').pop() || item.src;
                    return `
                      <div class="sk-icon-row">
                        <span class="sk-icon-row-thumb" data-sk-chip-thumb="${escAttr(activeSeg.id)}:${sIdx}">
                          ${renderStudioTintedIconHtml(item.src, item.color, 'sk-stack-thumb-mask', 'sk-stack-thumb-img', item.label)}
                        </span>
                        <div class="sk-icon-row-name">
                          <input
                            type="text"
                            class="field-input"
                            style="padding:4px 8px;font-size:12px;"
                            data-sk-stack-label="${escAttr(activeSeg.id)}"
                            data-sk-stack-idx="${sIdx}"
                            value="${escAttr(item.label || '')}"
                            placeholder="输入显示名称（留空=纯图标）"
                          />
                          <span class="sk-icon-row-file mono truncate" title="${escAttr(item.src)}">${escHtml(fname)}</span>
                        </div>
                        <div class="sk-icon-row-colors">
                          ${SKILL_ICON_COLOR_SWATCHES.map((sw) => `
                            <button
                              type="button"
                              class="sk-icon-swatch ${!isOrig && (item.color || '#ffffff').toLowerCase() === sw.hex ? 'is-act' : ''}"
                              style="background:${sw.hex};"
                              data-sk-stack-preset="${escAttr(activeSeg.id)}"
                              data-sk-stack-idx="${sIdx}"
                              data-val="${sw.hex}"
                              title="染为${sw.name}"
                            ></button>
                          `).join('')}
                          <label class="sk-stack-color-pill ${isOrig ? 'is-orig' : ''}" data-sk-chip-dot="${escAttr(activeSeg.id)}:${sIdx}" style="${isOrig ? '' : `background:${escAttr(pickerVal)};`}" title="自定义颜色">
                            <input type="color" data-sk-stack-color="${escAttr(activeSeg.id)}" data-sk-stack-idx="${sIdx}" value="${escAttr(pickerVal)}" />
                          </label>
                          <button type="button" class="sk-stack-mode-btn ${isOrig ? 'is-act' : ''}" data-sk-stack-preset="${escAttr(activeSeg.id)}" data-sk-stack-idx="${sIdx}" data-val="original" title="保留图片原色（适合彩色 PNG）">原色</button>
                        </div>
                        <div style="display:flex;align-items:center;gap:3px;flex-shrink:0;">
                          <button type="button" class="glass-btn xs" data-sk-stack-move="${escAttr(activeSeg.id)}" data-sk-stack-idx="${sIdx}" data-dir="-1" ${sIdx === 0 ? 'disabled' : ''} title="上移">↑</button>
                          <button type="button" class="glass-btn xs" data-sk-stack-move="${escAttr(activeSeg.id)}" data-sk-stack-idx="${sIdx}" data-dir="1" ${sIdx === stack.length - 1 ? 'disabled' : ''} title="下移">↓</button>
                          <button type="button" class="glass-btn xs text-rose" data-sk-stack-del="${escAttr(activeSeg.id)}" data-sk-stack-idx="${sIdx}" title="移除">✕</button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : `<div class="text-muted" style="text-align:center;padding:14px 0;font-size:11.5px;border:1px dashed rgba(167,139,250,0.18);border-radius:8px;">尚未添加图标 · 点右上角从当前文章图库挑选或新建纯白 SVG</div>`}
            </div>

            <!-- Section 4: Real-Time Inline Hover Card Preview -->
            <div class="sk-insp-card" style="background:rgba(9,6,18,0.5);">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span class="text-muted" style="font-size:11px;">👁 悬浮卡片实时预览（所见即所得，0% 占位段也能直接看效果）</span>
              </div>
              <div data-sk-inline-tip>${renderInlineTooltipPreviewHtml(activeSkill, activeSeg)}</div>
            </div>
          </div>
        `;
      }

      stageHtml = `
        ${topBarHtml}
        <div class="sk-detail-split">
          <div class="sk-col-segments">
            <div class="sk-col-scroll" data-sk-scroll="mid" style="display:flex;flex-direction:column;gap:10px;">
              <div class="sk-group-box ${skEarnedGroupOpen ? '' : 'is-collapsed'}">
                <div class="sk-group-header" data-sk-toggle-group="earned">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                    <span class="sk-group-chevron">▾</span>
                    <span class="sk-dot-earned"></span>
                    <span style="font-size:11.5px;font-weight:600;color:#fff;">已达成</span>
                    <span data-sk-earned-meta class="mono" style="font-size:10.5px;color:rgba(196,181,253,0.65);">${earned.length} 项 · ${stats.earnedTotal}%</span>
                  </div>
                  <button data-sk-act="add-earned" type="button" class="btn-primary-glow" style="padding:2px 8px;font-size:11px;">+ 新增</button>
                </div>
                <div class="sk-group-body">${earnedOutlineHtml}</div>
              </div>

              <div class="sk-group-box ${skLockedGroupOpen ? '' : 'is-collapsed'}">
                <div class="sk-group-header" data-sk-toggle-group="locked">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                    <span class="sk-group-chevron">▾</span>
                    <span class="sk-dot-locked"></span>
                    <span style="font-size:11.5px;font-weight:600;color:#e2e8f0;">未达成</span>
                    <span data-sk-locked-meta class="mono" style="font-size:10.5px;color:rgba(196,181,253,0.62);">${locked.length} 项 · ${stats.lockedTotal}%</span>
                  </div>
                  <button data-sk-act="add-locked" type="button" class="btn-accent-locked" style="padding:2px 8px;font-size:11px;">+ 新增</button>
                </div>
                <div class="sk-group-body">${lockedOutlineHtml}</div>
              </div>
            </div>
          </div>

          <div class="sk-col-inspector">
            <div class="sk-inspector-scroll" data-sk-scroll="right">${inspectorHtml}</div>
          </div>
        </div>
      `;
    }

    wrap.innerHTML = `
      <div class="sk-workbench">
        <div class="sk-col-skills">
          <div class="sk-col-head">
            <span style="font-size:12px;font-weight:600;color:#ddd6fe;">能力列表 (${skillDraft.skills.length})</span>
            <button data-sk-act="add-skill" type="button" class="btn-accent-cyan" style="padding:2px 8px;font-size:11px;">+ 新增</button>
          </div>
          <div class="sk-col-scroll" data-sk-scroll="left" style="display:flex;flex-direction:column;gap:7px;">
            ${leftCardsHtml}
          </div>
        </div>

        <div class="sk-stage">${stageHtml}</div>
      </div>
    `;

    if (preserveScroll) {
      const ls = wrap.querySelector('[data-sk-scroll="left"]');
      const ms = wrap.querySelector('[data-sk-scroll="mid"]');
      const rs = wrap.querySelector('[data-sk-scroll="right"]');
      if (ls) ls.scrollTop = prevLeftScroll;
      if (ms) ms.scrollTop = prevMidScroll;
      if (rs) rs.scrollTop = prevRightScroll;
    }

    wireModalLiveTrack(wrap.querySelector('[data-sk-modal-track]'));

    /* Left Column: Select / Add / Reorder / Delete Skill */
    wrap.querySelectorAll('[data-sk-select]').forEach((card) => {
      card.onclick = (e) => {
        if (e.target.closest('button')) return;
        skillSelectedId = card.dataset.skSelect;
        const nextSk = skillDraft.skills.find((s) => s.id === skillSelectedId);
        skSelectedSegId = pickDefaultSegId(nextSk);
        const nextSeg = nextSk?.segments.find((s) => s.id === skSelectedSegId);
        resetConvertDraftForSeg(nextSeg);
        renderSkillModalBody(false);
      };
    });

    const addSkBtn = wrap.querySelector('[data-sk-act="add-skill"]');
    if (addSkBtn) {
      addSkBtn.onclick = () => {
        const color = SKILL_COLOR_PRESETS[skillDraft.skills.length % SKILL_COLOR_PRESETS.length].hex;
        const firstEarnedId = smUid('seg');
        const nextSk = {
          id: smUid('sk'),
          name: '新能力',
          color,
          label: '起步阶段',
          segments: [
            { id: firstEarnedId, delta: 10, locked: false, tag: '', bindTo: '', title: '基础入门', desc: '记录这项能力的首次突破。', color: '', stack: [] },
            { id: smUid('seg'), delta: 15, locked: true, tag: '进阶目标', bindTo: firstEarnedId, title: '实战进阶', desc: '下一阶段的进阶目标或里程碑。', color: '', stack: [] },
          ],
        };
        skillDraft.skills.push(nextSk);
        skillSelectedId = nextSk.id;
        skSelectedSegId = firstEarnedId;
        markSkillDirty();
        renderSkillModalBody(false);
      };
    }

    wrap.querySelectorAll('[data-sk-move]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const i = skillDraft.skills.findIndex((s) => s.id === btn.dataset.skMove);
        const t = i + Number(btn.dataset.dir);
        if (i < 0 || t < 0 || t >= skillDraft.skills.length) return;
        [skillDraft.skills[i], skillDraft.skills[t]] = [skillDraft.skills[t], skillDraft.skills[i]];
        markSkillDirty();
        renderSkillModalBody(true);
      };
    });

    wrap.querySelectorAll('[data-sk-del]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.skDel;
        const target = skillDraft.skills.find((s) => s.id === id);
        openConfirmModal('删除能力条目？', `确定要删除「${target?.name || '该能力'}」及其下所有分段吗？`, () => {
          skillDraft.skills = skillDraft.skills.filter((s) => s.id !== id);
          if (skillSelectedId === id) {
            skillSelectedId = skillDraft.skills[0]?.id || null;
            const nextSk = skillDraft.skills.find((s) => s.id === skillSelectedId);
            skSelectedSegId = pickDefaultSegId(nextSk);
          }
          markSkillDirty();
          renderSkillModalBody(false);
        });
      };
    });

    if (activeSkill) {
      /* Top Bar: Skill Identity Inputs */
      const nameIn = wrap.querySelector('[data-sk-field="name"]');
      if (nameIn) {
        nameIn.oninput = () => {
          activeSkill.name = nameIn.value;
          markSkillDirty();
          updateSkillModalMiniBar(activeSkill);
        };
      }
      const labelIn = wrap.querySelector('[data-sk-field="label"]');
      if (labelIn) {
        labelIn.oninput = () => {
          activeSkill.label = labelIn.value;
          markSkillDirty();
          updateSkillModalMiniBar(activeSkill);
        };
      }
      const colorIn = wrap.querySelector('[data-sk-field="color"]');
      if (colorIn) {
        colorIn.oninput = () => {
          activeSkill.color = colorIn.value;
          markSkillDirty();
          renderSkillModalBody(true);
        };
      }
      wrap.querySelectorAll('[data-sk-pick-color]').forEach((btn) => {
        btn.onclick = () => {
          activeSkill.color = btn.dataset.skPickColor;
          markSkillDirty();
          renderSkillModalBody(true);
        };
      });

      /* Middle Column: Group Fold, Segment Selection (No Collapse Jump!), Add, Reorder */
      wrap.querySelectorAll('[data-sk-toggle-group]').forEach((head) => {
        head.onclick = (e) => {
          if (e.target.closest('button')) return;
          if (head.dataset.skToggleGroup === 'earned') skEarnedGroupOpen = !skEarnedGroupOpen;
          else skLockedGroupOpen = !skLockedGroupOpen;
          renderSkillModalBody(true);
        };
      });

      wrap.querySelectorAll('[data-sk-select-seg]').forEach((row) => {
        row.onclick = (e) => {
          if (e.target.closest('button')) return;
          const sid = row.dataset.skSelectSeg;
          if (sid === skSelectedSegId) return;
          skSelectedSegId = sid;
          const nextSeg = activeSkill.segments.find((s) => s.id === sid);
          resetConvertDraftForSeg(nextSeg);
          // Preserve left & mid scroll, reset inspector (right) scroll to top for the newly selected segment!
          const ls = wrap.querySelector('[data-sk-scroll="left"]')?.scrollTop || 0;
          const ms = wrap.querySelector('[data-sk-scroll="mid"]')?.scrollTop || 0;
          renderSkillModalBody(false);
          const ls2 = wrap.querySelector('[data-sk-scroll="left"]');
          const ms2 = wrap.querySelector('[data-sk-scroll="mid"]');
          if (ls2) ls2.scrollTop = ls;
          if (ms2) ms2.scrollTop = ms;
        };
      });

      const addEarnedBtn = wrap.querySelector('[data-sk-act="add-earned"]');
      if (addEarnedBtn) {
        addEarnedBtn.onclick = (e) => {
          e.stopPropagation();
          const n = { id: smUid('seg'), delta: 5, locked: false, tag: '', bindTo: '', title: '新已达成阶段', desc: '', color: '', stack: [] };
          activeSkill.segments.push(n);
          skEarnedGroupOpen = true;
          skSelectedSegId = n.id;
          markSkillDirty();
          renderSkillModalBody(true);
        };
      }

      const addLockedBtn = wrap.querySelector('[data-sk-act="add-locked"]');
      if (addLockedBtn) {
        addLockedBtn.onclick = (e) => {
          e.stopPropagation();
          const n = { id: smUid('seg'), delta: 10, locked: true, tag: '进阶目标', bindTo: '', title: '新未达成目标', desc: '', color: '', stack: [] };
          activeSkill.segments.push(n);
          skLockedGroupOpen = true;
          skSelectedSegId = n.id;
          resetConvertDraftForSeg(n);
          markSkillDirty();
          renderSkillModalBody(true);
        };
      }

      wrap.querySelectorAll('[data-seg-move]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const sid = btn.dataset.segMove;
          const dir = Number(btn.dataset.dir);
          const { earned, locked } = getOrderedSkillSegments(activeSkill);
          const group = locked.some((s) => s.id === sid) ? locked : earned;
          const i = group.findIndex((s) => s.id === sid);
          const t = i + dir;
          if (i < 0 || t < 0 || t >= group.length) return;
          [group[i], group[t]] = [group[t], group[i]];
          activeSkill.segments = [...earned, ...locked];
          markSkillDirty();
          renderSkillModalBody(true);
        };
      });

      /* Right Inspector Controls */
      wrap.querySelectorAll('[data-sk-add-bound-locked]').forEach((btn) => {
        btn.onclick = () => {
          const pid = btn.dataset.skAddBoundLocked;
          const parent = activeSkill.segments.find((s) => s.id === pid);
          const n = {
            id: smUid('seg'),
            delta: 10,
            locked: true,
            tag: '进阶目标',
            bindTo: pid,
            title: parent ? `${parent.title || '阶段'} · 进阶` : '绑定未达成',
            desc: '',
            color: '',
            stack: JSON.parse(JSON.stringify(parent?.stack || [])),
          };
          activeSkill.segments.push(n);
          skLockedGroupOpen = true;
          skSelectedSegId = n.id;
          resetConvertDraftForSeg(n);
          markSkillDirty();
          renderSkillModalBody(true);
          showToast(`已新增绑定到「${parent?.title || '已达成'}」的未达成项`);
        };
      });

      wrap.querySelectorAll('[data-seg-del]').forEach((btn) => {
        btn.onclick = () => {
          const id = btn.dataset.segDel;
          const seg = activeSkill.segments.find((s) => s.id === id);
          openConfirmModal('删除该分段？', `确定要删除分段「${seg?.title || '未命名'}」吗？`, () => {
            activeSkill.segments = activeSkill.segments.filter((s) => s.id !== id);
            activeSkill.segments.forEach((s) => { if (s.bindTo === id) s.bindTo = ''; });
            if (skSelectedSegId === id) {
              skSelectedSegId = pickDefaultSegId(activeSkill);
              resetConvertDraftForSeg(activeSkill.segments.find((s) => s.id === skSelectedSegId));
            }
            markSkillDirty();
            renderSkillModalBody(true);
          });
        };
      });

      const targetSel = wrap.querySelector('[data-sk-convert-target]');
      if (targetSel) targetSel.onchange = () => { skConvertTarget = targetSel.value; };

      const slider = wrap.querySelector('[data-sk-cv-slider]');
      if (slider && activeSeg && activeSeg.locked) {
        const segMax = Math.max(0.5, Number(activeSeg.delta) || 0.5);
        const parent = activeSeg.bindTo ? activeSkill.segments.find((e) => e.id === activeSeg.bindTo && !e.locked) : null;
        const syncSliderVisual = (val) => {
          skConvertAmt = val;
          const rem = Number((segMax - val).toFixed(1));
          const gRatio = (val / segMax) * 100;
          const rRatio = Math.max(0, 100 - gRatio);
          const gb = wrap.querySelector('[data-sk-cv-gain]');
          const rb = wrap.querySelector('[data-sk-cv-rem]');
          const at = wrap.querySelector('[data-sk-cv-amt]');
          const rt = wrap.querySelector('[data-sk-cv-rem-txt]');
          const pt = wrap.querySelector('[data-sk-cv-parent-txt]');
          if (gb) gb.style.width = `${gRatio}%`;
          if (rb) { rb.style.width = `${rRatio}%`; rb.style.display = rRatio <= 0.1 ? 'none' : ''; }
          if (at) at.textContent = `+${val}%`;
          if (rt) rt.textContent = rem <= 0 ? '✨ 该项将全部达成' : `剩余未达成 ${rem}%`;
          if (pt && parent) pt.textContent = `${parent.delta}% → ${Number((parent.delta + val).toFixed(1))}%`;
        };
        slider.oninput = () => syncSliderVisual(Number(slider.value));
        const maxBtn = wrap.querySelector('[data-sk-cv-max]');
        if (maxBtn) {
          maxBtn.onclick = () => {
            slider.value = String(segMax);
            syncSliderVisual(segMax);
          };
        }
      }

      const confirmConvBtn = wrap.querySelector('[data-sk-confirm-convert]');
      if (confirmConvBtn) {
        confirmConvBtn.onclick = () => {
          executeSkillConversion(activeSkill, confirmConvBtn.dataset.skConfirmConvert, skConvertAmt, skConvertTarget);
        };
      }

      // Tech Stack Picker & Spacious Per-Icon Controls
      wrap.querySelectorAll('[data-sk-open-picker]').forEach((btn) => {
        btn.onclick = () => {
          skPickerSegId = btn.dataset.skOpenPicker;
          skPickerMode = 'article';
          skPickerSearch = '';
          renderSkillAssetPicker();
        };
      });

      wrap.querySelectorAll('[data-sk-stack-label]').forEach((inp) => {
        inp.oninput = () => {
          const seg = activeSkill.segments.find((s) => s.id === inp.dataset.skStackLabel);
          const idx = Number(inp.dataset.skStackIdx);
          if (!seg || !Array.isArray(seg.stack) || !seg.stack[idx]) return;
          seg.stack[idx].label = inp.value;
          markSkillDirty();
          updateSkillModalMiniBar(activeSkill);
        };
      });

      wrap.querySelectorAll('[data-sk-stack-color]').forEach((inp) => {
        inp.oninput = () => {
          const seg = activeSkill.segments.find((s) => s.id === inp.dataset.skStackColor);
          const idx = Number(inp.dataset.skStackIdx);
          if (!seg || !Array.isArray(seg.stack) || !seg.stack[idx]) return;
          const item = seg.stack[idx];
          item.color = inp.value;
          markSkillDirty();

          const thumb = wrap.querySelector(`[data-sk-chip-thumb="${seg.id}:${idx}"]`);
          if (thumb) thumb.innerHTML = renderStudioTintedIconHtml(item.src, item.color, 'sk-stack-thumb-mask', 'sk-stack-thumb-img', item.label);
          const dot = wrap.querySelector(`[data-sk-chip-dot="${seg.id}:${idx}"]`);
          if (dot) { dot.classList.remove('is-orig'); dot.style.background = item.color; }
          const row = inp.closest('.sk-icon-row');
          if (row) {
            row.querySelectorAll('.sk-icon-swatch, .sk-stack-mode-btn').forEach((b) => {
              b.classList.toggle('is-act', (b.dataset.val || '').toLowerCase() === item.color.toLowerCase());
            });
          }
          const rowStack = wrap.querySelector(`[data-sk-row-stack="${seg.id}"]`);
          if (rowStack) rowStack.outerHTML = renderSkRowMiniStack(seg);
          updateSkillModalMiniBar(activeSkill);
        };
      });

      wrap.querySelectorAll('[data-sk-stack-preset]').forEach((btn) => {
        btn.onclick = () => {
          const seg = activeSkill.segments.find((s) => s.id === btn.dataset.skStackPreset);
          const idx = Number(btn.dataset.skStackIdx);
          if (!seg || !Array.isArray(seg.stack) || !seg.stack[idx]) return;
          seg.stack[idx].color = btn.dataset.val || '#ffffff';
          markSkillDirty();
          renderSkillModalBody(true);
        };
      });

      wrap.querySelectorAll('[data-sk-stack-move]').forEach((btn) => {
        btn.onclick = () => {
          const seg = activeSkill.segments.find((s) => s.id === btn.dataset.skStackMove);
          const idx = Number(btn.dataset.skStackIdx);
          const t = idx + Number(btn.dataset.dir);
          if (!seg || !Array.isArray(seg.stack) || idx < 0 || t < 0 || t >= seg.stack.length) return;
          [seg.stack[idx], seg.stack[t]] = [seg.stack[t], seg.stack[idx]];
          markSkillDirty();
          renderSkillModalBody(true);
        };
      });

      wrap.querySelectorAll('[data-sk-stack-del]').forEach((btn) => {
        btn.onclick = () => {
          const seg = activeSkill.segments.find((s) => s.id === btn.dataset.skStackDel);
          const idx = Number(btn.dataset.skStackIdx);
          if (!seg || !Array.isArray(seg.stack)) return;
          seg.stack.splice(idx, 1);
          markSkillDirty();
          renderSkillModalBody(true);
        };
      });

      wrap.querySelectorAll('[data-seg-field]').forEach((inp) => {
        const handler = () => {
          const seg = activeSkill.segments.find((s) => s.id === inp.dataset.segId);
          if (!seg) return;
          const field = inp.dataset.segField;
          if (field === 'delta') {
            const parsed = Number(inp.value);
            seg.delta = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
          } else seg[field] = inp.value;
          markSkillDirty();

          if (field === 'bindTo') {
            renderSkillModalBody(true);
            return;
          }
          if (field === 'title') {
            const rt = wrap.querySelector(`[data-sk-row-title="${seg.id}"]`);
            if (rt) rt.textContent = seg.title || (seg.locked ? '未命名目标' : '未命名分段');
          }
          if (field === 'delta') {
            const rd = wrap.querySelector(`[data-sk-row-delta="${seg.id}"]`);
            if (rd) rd.textContent = seg.locked ? `~${seg.delta}%` : `+${seg.delta}%`;
            if (seg.locked) {
              const sl = wrap.querySelector('[data-sk-cv-slider]');
              if (sl) {
                const segMax = Math.max(0.5, Number(seg.delta) || 0.5);
                sl.max = String(segMax);
                if (skConvertAmt > segMax) {
                  skConvertAmt = segMax;
                  sl.value = String(segMax);
                }
                sl.dispatchEvent(new Event('input'));
              }
            }
          }
          if (field === 'tag') {
            const rtag = wrap.querySelector(`[data-sk-row-tag="${seg.id}"]`);
            if (rtag) {
              rtag.textContent = seg.tag || '';
              rtag.style.display = seg.tag ? '' : 'none';
            }
          }
          updateSkillModalMiniBar(activeSkill);
        };
        if (inp.tagName === 'SELECT') inp.onchange = handler;
        else inp.oninput = handler;
      });
    }
  }

  function confirmSkillModal() {
    if (!skillDraft || !skillDraft.skills || !skillDraft.skills.length) {
      showToast('请至少保留一项能力条目');
      return;
    }
    const cleanData = JSON.parse(JSON.stringify(skillDraft));
    if (skillEditEl) {
      skillEditEl.replaceWith(createSkillMatrixBlock(cleanData));
      skillEditEl = null;
      syncCanvasToDoc();
      showToast('✓ 已更新个人能力评价组件');
    } else {
      insertBlockAfterActive(createSkillMatrixBlock(cleanData));
      showToast('✓ 已插入个人能力评价组件（右键可编辑或转源码）');
    }
    forceCloseSkillModal();
  }

  document.getElementById('btn-insert-skill').onclick = () => openSkillModal(null);
  document.getElementById('skill-confirm').onclick = confirmSkillModal;
  const skCancelBtn = document.getElementById('skill-cancel-btn');
  if (skCancelBtn) skCancelBtn.onclick = requestCloseSkillModal;
  const skCloseXBtn = document.getElementById('skill-close-x');
  if (skCloseXBtn) skCloseXBtn.onclick = requestCloseSkillModal;

  document.querySelectorAll('.sort-btn').forEach((b) => {
    b.onclick = () => {
      sortBy = b.dataset.sort;
      document.querySelectorAll('.sort-btn').forEach((x) => {
        const act = x.dataset.sort === sortBy;
        x.dataset.active = String(act);
        x.style.background = act ? 'rgba(139,92,246,0.48)' : '';
        x.style.color = act ? '#ffffff' : 'rgba(196,181,253,0.72)';
      });
      renderFileTree();
    };
  });

  document.getElementById('btn-save').onclick = () => saveDocToDisk(getDoc(), false);
  document.getElementById('btn-copy-raw').onclick = () => {
    const d = getDoc();
    if (d) { navigator.clipboard?.writeText(serializeDocToMarkdown(d)); showToast('已复制源码'); }
  };
  document.getElementById('tree-search').oninput = renderFileTree;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      const skillModal = document.getElementById('modal-skill');
      if (skillModal && !skillModal.classList.contains('hidden')) {
        confirmSkillModal();
        saveDocToDisk(getDoc(), false);
        return;
      }
      saveDocToDisk(getDoc(), false);
    }
  });

  document.getElementById('btn-publish').onclick = async () => {
    const cur = getDoc();
    if (cur && cur.dirty) await saveDocToDisk(cur, true);
    try {
      const fresh = await apiGet('/__editor_api/state');
      GIT_CHANGES = fresh.gitChanges || [];
      GIT_META = fresh.gitMeta || {};
      updateHeader();
    } catch {}
    const modeEl = document.getElementById('pub-mode-txt');
    const btnTortoise = document.getElementById('pub-tortoise');
    if (modeEl) {
      if (GIT_META.pushChannel === 'tortoise-plink') {
        const route = GIT_META.branch && GIT_META.remote ? `${GIT_META.branch} → ${GIT_META.remote}` : 'TortoiseGitPlink';
        modeEl.textContent = 'TortoiseGitPlink (.ppk)';
        modeEl.title = `${route} | ${GIT_META.puttyKeyFile || ''}`;
      } else {
        modeEl.textContent = 'Git 默认 SSH';
        modeEl.title = '未检测到 puttykeyfile 或 TortoiseGitPlink，将使用默认 git push';
      }
    }
    if (btnTortoise) {
      const hasGui = Boolean(GIT_META.tortoiseProc);
      btnTortoise.disabled = !hasGui;
      btnTortoise.title = hasGui
        ? '提交变更后呼出 TortoiseGit 原生推送窗口'
        : '未检测到 TortoiseGitProc.exe';
    }
    document.getElementById('pub-count-txt').textContent = String(GIT_CHANGES.length);
    document.getElementById('pub-diff').innerHTML = GIT_CHANGES.length
      ? GIT_CHANGES.map((c) => `<div class="${c.status === 'D' ? 'text-rose' : c.status === 'A' ? 'text-emerald' : 'text-amber'}">${escHtml(c.status)}  ${escHtml(c.path)}</div>`).join('')
      : '<div class="text-muted">工作区干净，暂无待提交变更</div>';
    const d = getDoc();
    document.getElementById('pub-msg').value = d ? `feat(${d.collection}): update ${d.frontmatter.title || d.filename}` : 'chore(content): update blog content';
    document.getElementById('pub-log').classList.add('hidden');
    document.getElementById('modal-publish').classList.remove('hidden');
  };

  async function runPublish(mode) {
    const log = document.getElementById('pub-log');
    const btnOk = document.getElementById('pub-ok');
    const btnCommit = document.getElementById('pub-commit-only');
    const btnTortoise = document.getElementById('pub-tortoise');
    btnOk.disabled = true;
    btnCommit.disabled = true;
    if (btnTortoise) btnTortoise.disabled = true;
    log.classList.remove('hidden');
    log.textContent =
      mode === 'push'
        ? '▶ 正在执行 Git 提交并静默推送，请稍候...'
        : mode === 'tortoise-gui'
          ? '▶ 正在提交变更并呼出 TortoiseGit 推送窗口...'
          : '▶ 正在执行 Git 提交，请稍候...';
    try {
      const res = await apiPost('/__editor_api/publish', {
        message: document.getElementById('pub-msg').value.trim(),
        mode,
        push: mode === 'push',
      });
      log.textContent = (res.logs || []).join('\n');
      if (res.gitChanges) { GIT_CHANGES = res.gitChanges; updateHeader(); }
      document.getElementById('pub-count-txt').textContent = String(GIT_CHANGES.length);
      showToast(
        mode === 'push'
          ? '已成功提交并推送到 GitHub！'
          : mode === 'tortoise-gui'
            ? '已打开 TortoiseGit 推送窗口！'
            : '已成功提交到本地仓库！'
      );
    } catch (err) {
      const logs = err.data?.logs ? err.data.logs.join('\n') : err.message;
      log.textContent = logs;
      if (err.data?.gitChanges) { GIT_CHANGES = err.data.gitChanges; updateHeader(); }
      showToast('提交或推送失败，请查看日志');
    } finally {
      btnOk.disabled = false;
      btnCommit.disabled = false;
      if (btnTortoise) btnTortoise.disabled = !GIT_META.tortoiseProc;
    }
  }
  document.getElementById('pub-commit-only').onclick = () => runPublish('commit');
  document.getElementById('pub-tortoise').onclick = () => runPublish('tortoise-gui');
  document.getElementById('pub-ok').onclick = () => runPublish('push');

  window.addEventListener('beforeunload', (e) => {
    if (DOCS.some((d) => d.dirty)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  function renderAll() {
    renderFileTree();
    renderCenterWorkspace();
    renderPropsPanel();
    renderAssetsPanel();
    updateHeader();
  }

  /* =========================================================
     13. Boot & Hydrate from Local Disk
  ========================================================= */
  (async function boot() {
    try {
      document.querySelector('.sort-btn[data-active="true"]').click();
      const data = await apiGet('/__editor_api/state');
      hydrateState(data, false);
      setEditorMode('live');
      setRightTab('props');
      applySidebarLayout();
      renderAll();
    } catch (err) {
      document.getElementById('top-filepath').textContent = '加载失败：' + err.message;
      showToast('无法连接本地编辑器 API：' + err.message);
    }
  })();
})();
