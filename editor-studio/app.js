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

  function clearStudioTrackHighlight(track) {
    if (!track) return;
    track.classList.remove('has-hover');
    track.querySelectorAll('.sm-studio-seg').forEach((s) => s.classList.remove('is-hovered', 'is-linked'));
    track.querySelectorAll('.sm-studio-link-bridge').forEach((b) => b.remove());
  }

  function renderStudioTrackLinkBridge(track, hoveredSeg, linkedSegs) {
    track.querySelectorAll('.sm-studio-link-bridge').forEach((b) => b.remove());
    if (!linkedSegs.length) return;
    const trackRect = track.getBoundingClientRect();
    if (trackRect.width <= 0) return;

    const centerPct = (el) => {
      const r = el.getBoundingClientRect();
      const pct = ((r.left - trackRect.left + r.width / 2) / trackRect.width) * 100;
      return Math.max(0.8, Math.min(99.2, pct));
    };

    const hx = centerPct(hoveredSeg);
    const lxs = linkedSegs.map(centerPct);
    const minX = Math.min(hx, ...lxs);
    const maxX = Math.max(hx, ...lxs);
    const rgb = smHexToRgb(hoveredSeg.dataset.skillColor || '#8b5cf6');

    const bridge = document.createElement('div');
    bridge.className = 'sm-studio-link-bridge';
    bridge.setAttribute('aria-hidden', 'true');
    bridge.style.setProperty('--bridge-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    bridge.innerHTML = `
      <span class="sm-studio-link-bridge__rail" style="left:${minX.toFixed(3)}%;width:${Math.max(0.6, maxX - minX).toFixed(3)}%;"></span>
      <span class="sm-studio-link-bridge__tick" style="left:${hx.toFixed(3)}%;"></span>
      <span class="sm-studio-link-bridge__dot" style="left:${hx.toFixed(3)}%;"></span>
      ${lxs.map((lx) => `
        <span class="sm-studio-link-bridge__caret" style="left:${lx.toFixed(3)}%;"></span>
        <span class="sm-studio-link-bridge__tick is-target" style="left:${lx.toFixed(3)}%;"></span>
        <span class="sm-studio-link-bridge__dot is-target" style="left:${lx.toFixed(3)}%;"></span>
      `).join('')}
    `;
    track.appendChild(bridge);
  }

  function highlightStudioTrack(track, seg) {
    if (studioHoveredTrack && studioHoveredTrack !== track) {
      clearStudioTrackHighlight(studioHoveredTrack);
    }
    studioHoveredTrack = track;
    track.classList.add('has-hover');
    const hoveredId = seg.dataset.segId || '';
    const hoveredBindTo = seg.dataset.bindTo || '';
    const linkedSegs = [];
    track.querySelectorAll('.sm-studio-seg').forEach((s) => {
      const isSelf = s === seg;
      const isLinked = Boolean(!isSelf && (
        (hoveredBindTo && s.dataset.segId === hoveredBindTo) ||
        (hoveredId && s.dataset.bindTo === hoveredId)
      ));
      s.classList.toggle('is-hovered', isSelf);
      s.classList.toggle('is-linked', isLinked);
      if (isLinked) linkedSegs.push(s);
    });
    renderStudioTrackLinkBridge(track, seg, linkedSegs);
  }

  function hideStudioSkillTooltip(force = false) {
    if (!studioSkillTooltipEl) return;
    if (studioPinnedSegKey && !force) return;
    if (force) studioPinnedSegKey = null;
    studioSkillTooltipEl.classList.remove('is-visible', 'is-pinned', 'is-locked-tip');
    if (studioHoveredTrack) {
      clearStudioTrackHighlight(studioHoveredTrack);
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
        if (sknGrabState) {
          sknEndGrab(false);
          return;
        }
        const addMenu = document.getElementById('skn-add-menu');
        if (addMenu && addMenu.classList.contains('is-open')) {
          addMenu.classList.remove('is-open');
          return;
        }
        const ae = document.activeElement;
        if (ae && skillModal.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) {
          ae.blur();
          return;
        }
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
      if (skillModalTab === 'skills') {
        requestAnimationFrame(() => sknEnsureLayoutAndFrame());
      }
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
    sknHydrateDraftLayout(skillDraft);
    skillSelectedId = skillDraft.skills?.[0]?.id || null;
    const firstSkill = skillDraft.skills?.find((s) => s.id === skillSelectedId) || null;
    skSelectedSegId = pickDefaultSegId(firstSkill);
    sknSelectedNodes = new Set(skSelectedSegId ? [skSelectedSegId] : []);
    sknSelectedFrames = new Set();
    sknNOpen = false;
    sknGrabState = null;
    sknSpaceDown = false;
    skillModalTab = 'skills';
    skPickerSegId = null;
    resetSkillDirty();
    renderSkillAssetPicker();
    document.getElementById('modal-skill').classList.remove('hidden');
    renderSkillModalBody(false);
    requestAnimationFrame(() => sknEnsureLayoutAndFrame());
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

  /* =====================================================================
     Blender-Style Multi-Skill Infinite Node Graph Editor (v3 Integrated)
  ===================================================================== */
  const SKN_FRAME_COLORS = [
    { name: '星云紫', rgb: '139, 92, 246', hex: '#8b5cf6' },
    { name: '霓虹粉', rgb: '244, 114, 182', hex: '#f472b6' },
    { name: '天青蓝', rgb: '56, 189, 248', hex: '#38bdf8' },
    { name: '翡翠绿', rgb: '52, 211, 153', hex: '#34d399' },
    { name: '琥珀金', rgb: '251, 191, 36', hex: '#fbbf24' },
  ];

  let sknSelectedNodes = new Set();
  let sknSelectedFrames = new Set();
  let sknNOpen = false;
  let sknSfxOn = true;
  let sknAudioCtx = null;
  let sknSpaceDown = false;
  let sknGrabState = null;
  let sknMouseClient = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  let sknRenderedWires = [];
  let sknParticles = [];
  let sknFxRaf = null;

  function sknPlayTone(f, d = 0.055, t = 'sine', v = 0.04, f2 = null) {
    if (!sknSfxOn) return;
    try {
      if (!sknAudioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) sknAudioCtx = new Ctx();
      }
      if (!sknAudioCtx) return;
      if (sknAudioCtx.state === 'suspended') sknAudioCtx.resume();
      const now = sknAudioCtx.currentTime;
      const o = sknAudioCtx.createOscillator();
      const g = sknAudioCtx.createGain();
      o.type = t;
      o.frequency.setValueAtTime(f, now);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, now + d);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(v, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, now + d);
      o.connect(g);
      g.connect(sknAudioCtx.destination);
      o.start(now);
      o.stop(now + d + 0.01);
    } catch {}
  }
  const sknSfx = {
    tick: () => sknPlayTone(500 + Math.random() * 65, 0.025, 'triangle', 0.022),
    link: () => sknPlayTone(420, 0.1, 'sine', 0.05, 760),
    cut: () => sknPlayTone(650, 0.085, 'sawtooth', 0.03, 210),
    err: () => sknPlayTone(210, 0.11, 'sawtooth', 0.036, 150),
    sync: (v = 0) => sknPlayTone(360 + v * 6, 0.045, 'sine', 0.036, 440 + v * 6),
  };

  function sknSpark(clientX, clientY, color = '#34d399', count = 12) {
    const cvs = document.getElementById('skn-fx-canvas');
    if (!cvs) return;
    const r = cvs.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const s = 1.4 + Math.random() * 3.4;
      sknParticles.push({
        x, y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        r: 1.7 + Math.random() * 2, a: 1, d: 0.035,
        c: i % 3 === 0 ? '#ffffff' : color,
      });
    }
    if (!sknFxRaf) {
      const tick = () => {
        const c = document.getElementById('skn-fx-canvas');
        if (!c || !sknParticles.length) {
          if (c) { const ctx0 = c.getContext('2d'); ctx0 && ctx0.clearRect(0, 0, c.width, c.height); }
          sknFxRaf = null;
          return;
        }
        const rect = c.getBoundingClientRect();
        if (c.width !== Math.round(rect.width) || c.height !== Math.round(rect.height)) {
          c.width = Math.max(1, Math.round(rect.width));
          c.height = Math.max(1, Math.round(rect.height));
        }
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, c.width, c.height);
        for (let i = sknParticles.length - 1; i >= 0; i--) {
          const p = sknParticles[i];
          p.x += p.vx; p.y += p.vy; p.a -= p.d;
          if (p.a <= 0) { sknParticles.splice(i, 1); continue; }
          ctx.save();
          ctx.globalAlpha = p.a;
          ctx.fillStyle = p.c;
          ctx.shadowBlur = 8;
          ctx.shadowColor = p.c;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        sknFxRaf = requestAnimationFrame(tick);
      };
      sknFxRaf = requestAnimationFrame(tick);
    }
  }

  function sknGetStorageKey() {
    const doc = getDoc();
    return `dreamchime_skn_layout_v2:${doc ? doc.id : 'default'}`;
  }

  function sknSegSig(seg, idx) {
    return `${seg.locked ? 'L' : 'E'}:${(seg.title || '').trim()}:${idx}`;
  }

  function sknDescToItems(desc, prevItems = []) {
    const rawLines = String(desc || '').replace(/\r\n/g, '\n').split('\n');
    const items = [];
    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (/^[·•]\s*/.test(trimmed)) {
        const idx = items.length;
        items.push({ id: prevItems[idx]?.id || smUid('si'), text: trimmed.replace(/^[·•]\s*/, '').trim() });
      } else if (/^\s{2,}/.test(raw) && items.length > 0) {
        items[items.length - 1].text += `\n${trimmed}`;
      } else {
        const idx = items.length;
        items.push({ id: prevItems[idx]?.id || smUid('si'), text: trimmed });
      }
    }
    return items;
  }

  function sknSyncSegDescFromItems(seg) {
    if (!seg || !Array.isArray(seg.items)) return;
    const outLines = [];
    seg.items.forEach((item) => {
      const subLines = String(item.text || '').replace(/\r\n/g, '\n').split('\n');
      const cleaned = [];
      subLines.forEach((l) => {
        const t = l.trim();
        if (t !== '') cleaned.push(t);
      });
      if (!cleaned.length) return;
      outLines.push(`· ${cleaned[0]}`);
      for (let i = 1; i < cleaned.length; i++) {
        outLines.push(`  ${cleaned[i]}`);
      }
    });
    seg.desc = outLines.join('\n');
  }

  function sknAutoSizeTextarea(ta) {
    if (!ta) return;
    ta.style.height = '0px';
    ta.style.height = `${Math.max(18, ta.scrollHeight)}px`;
  }

  function sknAutoSizeAllTextareas() {
    const worldEl = document.getElementById('skn-world');
    if (!worldEl) return;
    worldEl.querySelectorAll('textarea.skn-sub-in').forEach(sknAutoSizeTextarea);
  }

  function sknHydrateDraftLayout(draft) {
    if (!draft || !Array.isArray(draft.skills)) return;
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(sknGetStorageKey()) || 'null');
    } catch { saved = null; }

    draft.skills.forEach((sk, skIdx) => {
      const savedSk = saved?.skills?.[sk.name] || saved?.skillsByIdx?.[skIdx] || null;
      sk.panX = Number.isFinite(savedSk?.panX) ? savedSk.panX : 96;
      sk.panY = Number.isFinite(savedSk?.panY) ? savedSk.panY : 124;
      sk.zoom = Number.isFinite(savedSk?.zoom) ? savedSk.zoom : 0.94;
      sk.frames = Array.isArray(savedSk?.frames)
        ? savedSk.frames.map((f) => ({
          id: f.id || smUid('fr'),
          title: f.title || '分组框',
          rgb: f.rgb || '139, 92, 246',
          x: Number(f.x) || 0,
          y: Number(f.y) || 0,
          w: Number(f.w) || 260,
          h: Number(f.h) || 128,
        }))
        : [];
      const frameIds = new Set(sk.frames.map((f) => f.id));

      const earned = sk.segments.filter((s) => !s.locked);
      const locked = sk.segments.filter((s) => s.locked);
      const earnedYMap = new Map();
      const lockedPerEarned = new Map();
      let unboundRow = 0;

      earned.forEach((seg, eIdx) => {
        const y = 24 + eIdx * 320;
        earnedYMap.set(seg.id, y);
        seg._autoX = 40;
        seg._autoY = y;
      });
      locked.forEach((seg) => {
        if (seg.bindTo && earnedYMap.has(seg.bindTo)) {
          const cnt = lockedPerEarned.get(seg.bindTo) || 0;
          lockedPerEarned.set(seg.bindTo, cnt + 1);
          seg._autoX = 592;
          seg._autoY = earnedYMap.get(seg.bindTo) + cnt * 280;
        } else {
          seg._autoX = 592;
          seg._autoY = 24 + (earned.length + unboundRow++) * 300;
        }
      });

      const oldToNewSegId = new Map();
      const oldToNewItemId = new Map();
      let matchedSavedCount = 0;

      sk.segments.forEach((seg, idx) => {
        if (!Array.isArray(seg.items)) seg.items = sknDescToItems(seg.desc);
        const sig = sknSegSig(seg, idx);
        const sMeta = savedSk?.nodes?.[sig] || null;
        if (sMeta) {
          matchedSavedCount++;
          seg.x = Number.isFinite(sMeta.x) ? sMeta.x : seg._autoX;
          seg.y = Number.isFinite(sMeta.y) ? sMeta.y : seg._autoY;
          seg.folded = Boolean(sMeta.folded);
          seg.frameId = sMeta.frameId && frameIds.has(sMeta.frameId) ? sMeta.frameId : null;
          if (sMeta.oldId) oldToNewSegId.set(sMeta.oldId, seg.id);
          if (Array.isArray(sMeta.itemOldIds)) {
            sMeta.itemOldIds.forEach((oid, ii) => {
              if (oid && seg.items[ii]) oldToNewItemId.set(`${sMeta.oldId}:${oid}`, seg.items[ii].id);
            });
          }
        } else {
          seg.x = seg._autoX;
          seg.y = seg._autoY;
          seg.folded = false;
          seg.frameId = null;
        }
        delete seg._autoX;
        delete seg._autoY;
      });
      sk._needsAutoLayout = matchedSavedCount === 0 && sk.segments.length > 0;

      sk.subLinks = [];
      if (Array.isArray(savedSk?.subLinks)) {
        savedSk.subLinks.forEach((sl) => {
          const fn = oldToNewSegId.get(sl.fromNodeId);
          const tn = oldToNewSegId.get(sl.toNodeId);
          const fi = oldToNewItemId.get(`${sl.fromNodeId}:${sl.fromItemId}`);
          const ti = oldToNewItemId.get(`${sl.toNodeId}:${sl.toItemId}`);
          if (fn && tn && fi && ti) {
            sk.subLinks.push({ id: smUid('sl'), fromNodeId: fn, fromItemId: fi, toNodeId: tn, toItemId: ti });
          }
        });
      }
      sknPruneOrphanSubLinks(sk);
    });
  }

  function sknSaveDraftLayout(draft) {
    if (!draft || !Array.isArray(draft.skills)) return;
    try {
      const payload = { skills: {}, skillsByIdx: {} };
      draft.skills.forEach((sk, skIdx) => {
        const nodes = {};
        (sk.segments || []).forEach((seg, idx) => {
          nodes[sknSegSig(seg, idx)] = {
            oldId: seg.id,
            x: Math.round(Number(seg.x) || 0),
            y: Math.round(Number(seg.y) || 0),
            folded: Boolean(seg.folded),
            frameId: seg.frameId || null,
            itemOldIds: (seg.items || []).map((i) => i.id),
          };
        });
        const entry = {
          panX: sk.panX,
          panY: sk.panY,
          zoom: sk.zoom,
          frames: (sk.frames || []).map((f) => ({ id: f.id, title: f.title, rgb: f.rgb, x: f.x, y: f.y, w: f.w, h: f.h })),
          nodes,
          subLinks: sk.subLinks || [],
        };
        payload.skills[sk.name] = entry;
        payload.skillsByIdx[skIdx] = entry;
      });
      localStorage.setItem(sknGetStorageKey(), JSON.stringify(payload));
    } catch {}
  }

  function sknGetActiveSkill() {
    if (!skillDraft || !Array.isArray(skillDraft.skills) || !skillDraft.skills.length) return null;
    let sk = skillDraft.skills.find((s) => s.id === skillSelectedId);
    if (!sk) { sk = skillDraft.skills[0]; skillSelectedId = sk.id; }
    return sk;
  }

  function sknIsCanvasActive() {
    const modal = document.getElementById('modal-skill');
    const confirmModal = document.getElementById('modal-confirm');
    return Boolean(
      modal && !modal.classList.contains('hidden') &&
      skillModalTab === 'skills' &&
      !skPickerSegId &&
      (!confirmModal || confirmModal.classList.contains('hidden')) &&
      document.getElementById('skn-viewport')
    );
  }

  function sknIsTyping() {
    const el = document.activeElement;
    return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
  }

  function sknAreParentLinked(a, b) {
    if (!a || !b || a.locked === b.locked) return false;
    const e = a.locked ? b : a;
    const l = a.locked ? a : b;
    return l.bindTo === e.id;
  }

  function sknHasAnyParentLink(sk, node) {
    if (!sk || !node) return false;
    if (node.locked) return Boolean(node.bindTo && sk.segments.some((n) => n.id === node.bindTo && !n.locked));
    return sk.segments.some((n) => n.locked && n.bindTo === node.id);
  }

  function sknPruneOrphanSubLinks(sk) {
    if (!sk) return;
    if (!Array.isArray(sk.subLinks)) sk.subLinks = [];
    sk.subLinks = sk.subLinks.filter((sl) => {
      const a = sk.segments.find((n) => n.id === sl.fromNodeId);
      const b = sk.segments.find((n) => n.id === sl.toNodeId);
      if (!a || !b || !sknAreParentLinked(a, b)) return false;
      return (a.items || []).some((i) => i.id === sl.fromItemId) && (b.items || []).some((i) => i.id === sl.toItemId);
    });
  }

  function sknScreenToWorld(cx, cy) {
    const sk = sknGetActiveSkill();
    const vp = document.getElementById('skn-viewport');
    if (!sk || !vp) return { x: 0, y: 0 };
    const r = vp.getBoundingClientRect();
    return { x: (cx - r.left - sk.panX) / sk.zoom, y: (cy - r.top - sk.panY) / sk.zoom };
  }

  function sknApplyTransform() {
    const sk = sknGetActiveSkill();
    const worldEl = document.getElementById('skn-world');
    const gridEl = document.getElementById('skn-grid-bg');
    if (!sk || !worldEl) return;
    worldEl.style.transform = `translate(${sk.panX}px, ${sk.panY}px) scale(${sk.zoom})`;
    if (gridEl) {
      const minor = 28 * sk.zoom;
      const major = 112 * sk.zoom;
      gridEl.style.backgroundSize = `100% 100%, 100% 100%, ${minor}px ${minor}px, ${minor}px ${minor}px, ${major}px ${major}px, ${major}px ${major}px`;
      gridEl.style.backgroundPosition = `0 0, 0 0, ${sk.panX}px ${sk.panY}px, ${sk.panX}px ${sk.panY}px, ${sk.panX}px ${sk.panY}px, ${sk.panX}px ${sk.panY}px`;
    }
    const zEl = document.getElementById('skn-zoom-txt');
    if (zEl) zEl.textContent = `${Math.round(sk.zoom * 100)}%`;
  }

  function sknGetNodeSize(node) {
    const worldEl = document.getElementById('skn-world');
    const dom = worldEl?.querySelector(`.skn-node[data-nid="${node.id}"]`);
    return { w: dom ? dom.offsetWidth : 304, h: dom ? dom.offsetHeight : (node.folded ? 38 : 196) };
  }

  function sknGetFrameChildren(sk, frId) {
    return (sk?.segments || []).filter((n) => n.frameId === frId);
  }

  function sknSyncAllFrameBounds(sk) {
    const worldEl = document.getElementById('skn-world');
    if (!sk || !worldEl) return;
    (sk.frames || []).forEach((fr) => {
      const kids = sknGetFrameChildren(sk, fr.id);
      if (kids.length > 0) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        kids.forEach((n) => {
          const sz = sknGetNodeSize(n);
          minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
          maxX = Math.max(maxX, n.x + sz.w); maxY = Math.max(maxY, n.y + sz.h);
        });
        fr.x = minX - 24;
        fr.y = minY - 44;
        fr.w = maxX - minX + 48;
        fr.h = maxY - minY + 66;
      } else {
        fr.w = 260;
        fr.h = 126;
      }
      const fDom = worldEl.querySelector(`.skn-frame[data-fid="${fr.id}"]`);
      if (fDom) {
        fDom.style.left = `${fr.x}px`;
        fDom.style.top = `${fr.y}px`;
        fDom.style.width = `${fr.w}px`;
        fDom.style.height = `${fr.h}px`;
        const meta = fDom.querySelector('.skn-frame-meta');
        if (meta) meta.textContent = kids.length ? `${kids.length} 个节点 · 自动包裹` : '空分组';
        const emptyEl = fDom.querySelector('.skn-frame-empty');
        if (emptyEl) emptyEl.style.display = kids.length ? 'none' : 'flex';
      }
    });
  }

  function sknAutoLayoutSkill(sk, showFeedback = false) {
    const vp = document.getElementById('skn-viewport');
    const worldEl = document.getElementById('skn-world');
    if (!sk || !Array.isArray(sk.segments) || !sk.segments.length) return;
    sknAutoSizeAllTextareas();

    const NODE_W = 304;
    const WIRE_GAP = 290;
    const PAIR_W = NODE_W + WIRE_GAP + NODE_W;
    const ROW_GAP = 64;
    const SUB_LOCKED_GAP = 38;
    const COL_GAP = 160;

    const getH = (n) => {
      const dom = worldEl?.querySelector(`.skn-node[data-nid="${n.id}"]`);
      if (dom && dom.offsetHeight > 0) return dom.offsetHeight;
      if (n.folded) return 40;
      const itemCnt = Math.max(1, (n.items || []).length);
      const stackExtra = (n.stack || []).length ? 36 : 0;
      return 126 + itemCnt * 32 + stackExtra + (n.locked ? 30 : 0);
    };

    const earned = sk.segments.filter((s) => !s.locked);
    const locked = sk.segments.filter((s) => s.locked);
    const usedLocked = new Set();
    const units = [];

    earned.forEach((e) => {
      const kids = locked.filter((l) => l.bindTo === e.id);
      kids.forEach((k) => usedLocked.add(k.id));
      const eH = getH(e);
      if (kids.length > 0) {
        const lH = kids.reduce((sum, k) => sum + getH(k), 0) + SUB_LOCKED_GAP * (kids.length - 1);
        units.push({ earned: e, locked: kids, w: PAIR_W, h: Math.max(eH, lH) });
      } else {
        units.push({ earned: e, locked: [], w: NODE_W, h: eH });
      }
    });
    locked.forEach((l) => {
      if (!usedLocked.has(l.id)) {
        units.push({ earned: null, locked: [l], w: NODE_W, h: getH(l) });
      }
    });

    const vw = Math.max(640, (vp?.clientWidth || 1200) - (sknNOpen ? 356 : 0) - 90);
    const vh = Math.max(360, (vp?.clientHeight || 680) - 180);
    const maxCols = Math.min(units.length, units.some((u) => u.w > NODE_W) ? 3 : 4);

    let bestCols = 1;
    let bestScore = -1;
    let bestPlan = null;

    for (let cols = 1; cols <= Math.max(1, maxCols); cols++) {
      const perCol = Math.ceil(units.length / cols);
      const buckets = [];
      for (let c = 0; c < cols; c++) {
        const slice = units.slice(c * perCol, (c + 1) * perCol);
        if (slice.length) buckets.push(slice);
      }
      const colWidths = buckets.map((b) => Math.max(...b.map((u) => u.w)));
      const colHeights = buckets.map((b) => b.reduce((s, u) => s + u.h, 0) + ROW_GAP * Math.max(0, b.length - 1));
      const totalW = colWidths.reduce((s, w) => s + w, 0) + COL_GAP * Math.max(0, buckets.length - 1);
      const totalH = Math.max(...colHeights, 120);
      const fitZ = Math.min(vw / totalW, vh / totalH);
      if (fitZ > bestScore) {
        bestScore = fitZ;
        bestCols = buckets.length;
        bestPlan = { buckets, colWidths };
      }
    }

    if (bestPlan) {
      let curX = 40;
      bestPlan.buckets.forEach((bucket, cIdx) => {
        let curY = 24;
        bucket.forEach((u) => {
          if (u.earned && u.locked.length > 0) {
            u.earned.x = curX;
            u.earned.y = curY;
            let ly = curY;
            u.locked.forEach((l) => {
              l.x = curX + NODE_W + WIRE_GAP;
              l.y = ly;
              ly += getH(l) + SUB_LOCKED_GAP;
            });
          } else if (u.earned) {
            u.earned.x = curX;
            u.earned.y = curY;
          } else if (u.locked[0]) {
            u.locked[0].x = curX;
            u.locked[0].y = curY;
          }
          curY += u.h + ROW_GAP;
        });
        curX += bestPlan.colWidths[cIdx] + COL_GAP;
      });
    }

    sk._needsAutoLayout = false;
    if (worldEl) {
      sk.segments.forEach((n) => {
        const dom = worldEl.querySelector(`.skn-node[data-nid="${n.id}"]`);
        if (dom) {
          dom.style.left = `${n.x}px`;
          dom.style.top = `${n.y}px`;
        }
      });
    }
    sknSyncAllFrameBounds(sk);
    sknFrameAll(false);
    sknDrawAllWires();
    if (showFeedback) {
      sknSfx.tick();
      showToast(`已按 ${bestCols} 列自动整理「${sk.name}」全部节点`);
    }
  }

  function sknEnsureLayoutAndFrame() {
    const sk = sknGetActiveSkill();
    const vp = document.getElementById('skn-viewport');
    if (!sk || !vp || vp.clientWidth === 0) return;
    sknAutoSizeAllTextareas();
    if (sk._needsAutoLayout) {
      sknAutoLayoutSkill(sk, false);
    } else {
      sknSyncAllFrameBounds(sk);
      sknFrameAll(false);
      sknDrawAllWires();
    }
  }

  function sknFrameAll(onlySelected = false) {
    const sk = sknGetActiveSkill();
    const vp = document.getElementById('skn-viewport');
    if (!sk || !vp || vp.clientWidth === 0) return;
    const nodes = onlySelected && sknSelectedNodes.size
      ? sk.segments.filter((n) => sknSelectedNodes.has(n.id))
      : sk.segments;
    const frames = onlySelected && sknSelectedFrames.size
      ? (sk.frames || []).filter((f) => sknSelectedFrames.has(f.id))
      : (onlySelected ? [] : (sk.frames || []));
    if (!nodes.length && !frames.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach((n) => {
      const sz = sknGetNodeSize(n);
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + sz.w); maxY = Math.max(maxY, n.y + sz.h);
    });
    frames.forEach((f) => {
      minX = Math.min(minX, f.x); minY = Math.min(minY, f.y);
      maxX = Math.max(maxX, f.x + f.w); maxY = Math.max(maxY, f.y + f.h);
    });
    const vw = vp.clientWidth - (sknNOpen ? 356 : 0);
    const vh = vp.clientHeight - 160;
    const z = Math.max(0.32, Math.min(1.12, Math.min((vw - 90) / Math.max(120, maxX - minX), (vh - 70) / Math.max(120, maxY - minY))));
    sk.zoom = z;
    sk.panX = (vw - (maxX - minX) * z) / 2 - minX * z;
    sk.panY = 98 + (vh - (maxY - minY) * z) / 2 - minY * z;
    sknApplyTransform();
  }

  function sknUpdateDockVisibility() {
    const dock = document.getElementById('skn-dock');
    if (dock) dock.classList.toggle('is-show', sknSelectedNodes.size > 0 || sknSelectedFrames.size > 0);
  }

  function sknUpdateSelectionClasses() {
    const worldEl = document.getElementById('skn-world');
    if (worldEl) {
      worldEl.querySelectorAll('.skn-node').forEach((el) => el.classList.toggle('is-sel', sknSelectedNodes.has(el.dataset.nid)));
      worldEl.querySelectorAll('.skn-frame').forEach((el) => el.classList.toggle('is-sel', sknSelectedFrames.has(el.dataset.fid)));
    }
    sknUpdateDockVisibility();
  }

  function sknUpdateNodeDeltaDom(node) {
    const worldEl = document.getElementById('skn-world');
    const dom = worldEl?.querySelector(`.skn-node[data-nid="${node.id}"]`);
    if (!dom) return;
    dom.classList.toggle('is-zero', Number(node.delta) === 0);
    const valEl = dom.querySelector('.skn-scrub-val');
    if (valEl) valEl.textContent = `${node.delta}%`;
    const fillEl = dom.querySelector('.skn-scrub-fill');
    if (fillEl) fillEl.style.width = `${Math.min(100, node.delta * 2.5)}%`;
    const tagEl = dom.querySelector('.skn-kind-tag');
    if (tagEl) tagEl.textContent = node.locked ? (node.delta === 0 ? '✓ 0%' : `${node.delta}%`) : (node.delta === 0 ? '0%' : `+${node.delta}%`);
  }

  function sknGetSocketWorldCenter(el) {
    const sk = sknGetActiveSkill();
    const vp = document.getElementById('skn-viewport');
    const vr = vp.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return {
      x: (r.left + r.width / 2 - vr.left - sk.panX) / sk.zoom,
      y: (r.top + r.height / 2 - vr.top - sk.panY) / sk.zoom,
    };
  }

  function sknCubicPath(x1, y1, x2, y2) {
    const dx = Math.max(64, Math.abs(x2 - x1) * 0.48);
    return {
      d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
      cx1: x1 + dx, cy1: y1, cx2: x2 - dx, cy2: y2,
    };
  }

  function sknRenderSkillTabs() {
    const wrap = document.getElementById('skn-skill-tabs');
    if (!wrap || !skillDraft) return;
    wrap.innerHTML = skillDraft.skills.map((sk) => {
      const rgb = smHexToRgb(sk.color);
      const st = getSkillStats(sk);
      return `
        <button type="button" class="skn-sk-tab ${sk.id === skillSelectedId ? 'is-active' : ''}" data-skn-sktab="${escAttr(sk.id)}" style="--sk-rgb:${rgb.r}, ${rgb.g}, ${rgb.b};" title="切换至「${escAttr(sk.name)}」节点画布">
          <span class="skn-sk-dot"></span>
          <span>${escHtml(sk.name || '未命名能力')}</span>
          <span class="skn-sk-pct mono">${st.earnedTotal}%/${st.total}%</span>
        </button>
      `;
    }).join('') + `<button type="button" class="skn-btn" id="skn-btn-new-skill" title="新增一个并行的能力节点图">＋ 新建能力图谱</button>`;

    wrap.querySelectorAll('[data-skn-sktab]').forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.sknSktab === skillSelectedId) return;
        skillSelectedId = btn.dataset.sknSktab;
        sknSelectedNodes.clear();
        sknSelectedFrames.clear();
        skSelectedSegId = null;
        sknSfx.tick();
        sknRefreshCanvasAll();
        requestAnimationFrame(() => sknEnsureLayoutAndFrame());
      };
    });
    const newSkBtn = document.getElementById('skn-btn-new-skill');
    if (newSkBtn) {
      newSkBtn.onclick = () => {
        const idx = skillDraft.skills.length;
        const col = SKILL_COLOR_PRESETS[idx % SKILL_COLOR_PRESETS.length].hex;
        const id = smUid('sk');
        const eId = smUid('seg');
        const lId = smUid('seg');
        const eItems = [{ id: smUid('si'), text: '基础阶段记录' }];
        const lItems = [{ id: smUid('si'), text: '下一步进阶目标' }];
        skillDraft.skills.push({
          id,
          name: `新能力 ${idx + 1}`,
          color: col,
          label: '初探中',
          panX: 96, panY: 124, zoom: 0.94,
          frames: [],
          subLinks: [],
          segments: [
            { id: eId, delta: 0, locked: false, tag: '', bindTo: '', title: '基础能力', desc: '· 基础阶段记录', items: eItems, color: '', stack: [], x: 24, y: 20, folded: false, frameId: null },
            { id: lId, delta: 15, locked: true, tag: '待解锁', bindTo: eId, title: '基础能力 · 进阶', desc: '· 下一步进阶目标', items: lItems, color: '', stack: [], x: 496, y: 20, folded: false, frameId: null },
          ],
        });
        skillSelectedId = id;
        sknSelectedNodes.clear();
        sknSelectedFrames.clear();
        sknNOpen = true;
        markSkillDirty();
        sknSfx.link();
        showToast('已创建并行能力图谱，可在右侧 N 面板修改名称与主题色');
        sknRefreshCanvasAll();
        requestAnimationFrame(() => sknFrameAll(false));
      };
    }
  }

  function sknRenderLiveBar() {
    const sk = sknGetActiveSkill();
    const inner = document.getElementById('skn-live-inner');
    if (!sk || !inner) return;
    const rgb = smHexToRgb(sk.color);
    const { earned, locked } = getOrderedSkillSegments(sk);
    const st = getSkillStats(sk);
    const scale = Math.max(100, st.total);
    const statsEl = document.getElementById('skn-stats-txt');
    if (statsEl) statsEl.textContent = `${sk.name} · 已完成 ${st.earnedTotal}% / 未完成 ${st.lockedTotal}%`;

    inner.style.setProperty('--sk-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    let cur = 0;
    inner.innerHTML = [...earned, ...locked].filter((n) => (Number(n.delta) || 0) > 0).map((n) => {
      const left = (cur / scale) * 100;
      const w = (n.delta / scale) * 100;
      cur += n.delta;
      return `
        <div class="skn-live-seg ${n.locked ? 'skn-live-seg--locked' : 'skn-live-seg--earned'} ${sknSelectedNodes.has(n.id) ? 'is-sel' : ''}" data-skn-live="${escAttr(n.id)}" style="left:${left}%;width:calc(${w}% - 2px);" title="${escAttr(n.title)} ${n.delta}%（点击聚焦 / 拖右边缘改百分比）">
          <div class="skn-live-resize" data-skn-lres="${escAttr(n.id)}"></div>
        </div>
      `;
    }).join('');

    inner.querySelectorAll('[data-skn-live]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-skn-lres]')) return;
        sknSelectedFrames.clear();
        sknSelectedNodes = new Set([el.dataset.sknLive]);
        skSelectedSegId = el.dataset.sknLive;
        sknSfx.tick();
        sknRefreshCanvasAll();
        sknFrameAll(true);
      };
    });
    inner.querySelectorAll('[data-skn-lres]').forEach((h) => {
      h.onpointerdown = (e) => {
        e.stopPropagation(); e.preventDefault();
        const node = sk.segments.find((n) => n.id === h.dataset.sknLres);
        if (!node) return;
        const trackW = document.getElementById('skn-live-track').getBoundingClientRect().width;
        const sx = e.clientX, sDelta = Number(node.delta) || 0;
        let last = sDelta;
        const onMove = (ev) => {
          const next = Math.max(0, Math.min(100, sDelta + Math.round(((ev.clientX - sx) / trackW) * Math.max(100, st.total))));
          if (next !== last) {
            node.delta = next; last = next;
            markSkillDirty();
            sknSfx.tick();
            sknUpdateNodeDeltaDom(node);
            sknRenderLiveBar();
            sknRenderSkillTabs();
            sknDrawAllWires();
            sknRenderNPanel();
          }
        };
        const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };
    });
  }

  function sknDrawAllWires() {
    const sk = sknGetActiveSkill();
    const vp = document.getElementById('skn-viewport');
    const worldEl = document.getElementById('skn-world');
    const svg = document.getElementById('skn-wires-svg');
    if (!sk || !vp || !worldEl || !svg || vp.clientWidth === 0) return;
    const skRgb = smHexToRgb(sk.color);
    worldEl.querySelectorAll('.skn-bridge-ctrl').forEach((b) => b.remove());
    sknRenderedWires = [];
    let defsHtml = '';
    let svgHtml = '';
    let wireIdx = 0;

    sk.segments.forEach((lNode) => {
      if (!lNode.locked || !lNode.bindTo) return;
      const eNode = sk.segments.find((n) => n.id === lNode.bindTo && !n.locked);
      if (!eNode) return;
      const sOut = worldEl.querySelector(`.skn-node[data-nid="${eNode.id}"] .skn-sock--out`);
      const sIn = worldEl.querySelector(`.skn-node[data-nid="${lNode.id}"] .skn-sock--in`);
      if (!sOut || !sIn) return;
      const p1 = sknGetSocketWorldCenter(sOut);
      const p2 = sknGetSocketWorldCenter(sIn);
      const c = sknCubicPath(p1.x, p1.y, p2.x, p2.y);
      const hot = sknSelectedNodes.has(eNode.id) || sknSelectedNodes.has(lNode.id);
      const gradId = `skn-gw-${wireIdx++}`;

      defsHtml += `
        <linearGradient id="${gradId}" gradientUnits="userSpaceOnUse" x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}">
          <stop offset="0%" stop-color="${escAttr(sk.color)}" />
          <stop offset="50%" stop-color="#c084fc" />
          <stop offset="100%" stop-color="#38bdf8" />
        </linearGradient>
      `;

      svgHtml += `<path class="skn-w-glow" d="${c.d}" stroke="url(#${gradId})" stroke-width="${hot ? 10 : 7.5}" stroke-opacity="${hot ? 0.28 : 0.16}" />`;
      svgHtml += `<path class="skn-w-main" d="${c.d}" stroke="url(#${gradId})" stroke-width="${hot ? 4.2 : 3.2}" stroke-opacity="${hot ? 1 : 0.88}" />`;
      svgHtml += `<path class="skn-w-flow" d="${c.d}" stroke="#ffffff" stroke-width="${hot ? 1.8 : 1.3}" stroke-opacity="${hot ? 0.55 : 0.28}" />`;
      sknRenderedWires.push({ kind: 'main', lNode, p1, p2, c });

      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const total = Number(eNode.delta) + Number(lNode.delta);
      const ratio = total > 0 ? (Number(eNode.delta) / total) * 100 : 50;

      const ctrl = document.createElement('div');
      ctrl.className = 'skn-bridge-ctrl';
      ctrl.style.left = `${mx}px`;
      ctrl.style.top = `${my}px`;
      ctrl.style.setProperty('--sk-rgb', `${skRgb.r}, ${skRgb.g}, ${skRgb.b}`);
      ctrl.innerHTML = `
        <span class="mono" data-wb-e style="font-size:11px;font-weight:700;color:${escAttr(sk.color)};">${eNode.delta}%</span>
        <div class="skn-wb-track" title="左右拖动圆点：向右推进已完成，向左无损回退（保留 0%）">
          <div class="skn-wb-fill" data-wb-fill style="width:${ratio}%;"></div>
          <div class="skn-wb-knob" data-wb-knob style="left:${ratio}%;"></div>
        </div>
        <span class="mono" data-wb-l style="font-size:11px;font-weight:700;color:#38bdf8;">${lNode.delta}%</span>
      `;
      const wbTrack = ctrl.querySelector('.skn-wb-track');
      const wbFill = ctrl.querySelector('[data-wb-fill]');
      const wbKnob = ctrl.querySelector('[data-wb-knob]');
      const wbE = ctrl.querySelector('[data-wb-e]');
      const wbL = ctrl.querySelector('[data-wb-l]');

      wbTrack.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation(); ev.preventDefault();
        const pairTot = Number(eNode.delta) + Number(lNode.delta);
        if (pairTot <= 0) return;
        let lastE = Number(eNode.delta);
        const update = (clientX) => {
          const tr = wbTrack.getBoundingClientRect();
          const r = Math.max(0, Math.min(1, (clientX - tr.left) / tr.width));
          const roundedE = Number.isInteger(pairTot) ? Math.round(r * pairTot) : Math.round(r * pairTot * 2) / 2;
          if (roundedE !== lastE) {
            eNode.delta = roundedE;
            lNode.delta = Number((pairTot - roundedE).toFixed(1));
            lastE = roundedE;
            markSkillDirty();
            const pct = (roundedE / pairTot) * 100;
            wbFill.style.width = `${pct}%`;
            wbKnob.style.left = `${pct}%`;
            wbE.textContent = `${eNode.delta}%`;
            wbL.textContent = `${lNode.delta}%`;
            sknUpdateNodeDeltaDom(eNode);
            sknUpdateNodeDeltaDom(lNode);
            sknRenderLiveBar();
            sknRenderSkillTabs();
            sknSfx.sync(roundedE);
            sknSpark(tr.left + tr.width * (pct / 100), tr.top + tr.height / 2, '#34d399', 4);
          }
        };
        update(ev.clientX);
        const onMove = (m) => update(m.clientX);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          sknRenderNPanel();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
      worldEl.appendChild(ctrl);
    });

    (sk.subLinks || []).forEach((sl) => {
      const aNode = sk.segments.find((n) => n.id === sl.fromNodeId);
      const bNode = sk.segments.find((n) => n.id === sl.toNodeId);
      if (!aNode || !bNode || aNode.folded || bNode.folded) return;
      const sOut = worldEl.querySelector(`.skn-node[data-nid="${sl.fromNodeId}"] [data-skn-subsock="${sl.fromItemId}"]`);
      const sIn = worldEl.querySelector(`.skn-node[data-nid="${sl.toNodeId}"] [data-skn-subsock="${sl.toItemId}"]`);
      if (!sOut || !sIn) return;
      const p1 = sknGetSocketWorldCenter(sOut);
      const p2 = sknGetSocketWorldCenter(sIn);
      const c = sknCubicPath(p1.x, p1.y, p2.x, p2.y);
      svgHtml += `<path class="skn-w-sub" d="${c.d}" stroke="#34d399" stroke-width="1.8" stroke-opacity="0.88" />`;
      sknRenderedWires.push({ kind: 'sub', subLinkId: sl.id, p1, p2, c });
    });

    svg.innerHTML = `<defs>${defsHtml}</defs>${svgHtml}`;
  }

  function sknStartWireDrag({ kind, fromNode, fromItemId, sockEl }) {
    const sk = sknGetActiveSkill();
    const worldEl = document.getElementById('skn-world');
    const svg = document.getElementById('skn-wires-svg');
    if (!sk || !worldEl || !svg) return;
    const start = sknGetSocketWorldCenter(sockEl);
    const temp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    temp.setAttribute('fill', 'none');
    temp.setAttribute('stroke', kind === 'main' ? '#e879f9' : '#34d399');
    temp.setAttribute('stroke-width', kind === 'main' ? '3' : '2');
    temp.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(temp);
    let hit = null;

    const onMove = (ev) => {
      const wp = sknScreenToWorld(ev.clientX, ev.clientY);
      const c = fromNode.locked ? sknCubicPath(wp.x, wp.y, start.x, start.y) : sknCubicPath(start.x, start.y, wp.x, wp.y);
      temp.setAttribute('d', c.d);
      hit = null;
      if (kind === 'main') {
        worldEl.querySelectorAll('.skn-node').forEach((nEl) => {
          const cand = sk.segments.find((n) => n.id === nEl.dataset.nid);
          const r = nEl.getBoundingClientRect();
          const ok = cand && cand.locked !== fromNode.locked && ev.clientX >= r.left - 14 && ev.clientX <= r.right + 14 && ev.clientY >= r.top - 10 && ev.clientY <= r.bottom + 10;
          nEl.classList.toggle('is-drop-ok', Boolean(ok));
          if (ok) hit = { node: cand };
        });
      } else {
        worldEl.querySelectorAll('[data-skn-subrow]').forEach((rEl) => {
          const cand = sk.segments.find((n) => n.id === rEl.closest('.skn-node').dataset.nid);
          const r = rEl.getBoundingClientRect();
          const over = cand && cand.locked !== fromNode.locked && ev.clientX >= r.left - 22 && ev.clientX <= r.right + 22 && ev.clientY >= r.top - 4 && ev.clientY <= r.bottom + 4;
          if (over) {
            hit = { node: cand, itemId: rEl.dataset.sknSubrow };
            rEl.style.borderColor = sknAreParentLinked(fromNode, cand) ? '#34d399' : '#fb7185';
          } else {
            rEl.style.borderColor = '';
          }
        });
      }
    };

    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      temp.remove();
      worldEl.querySelectorAll('.skn-node').forEach((nEl) => nEl.classList.remove('is-drop-ok'));
      worldEl.querySelectorAll('[data-skn-subrow]').forEach((rEl) => { rEl.style.borderColor = ''; });

      if (!hit) {
        const wp = sknScreenToWorld(ev.clientX, ev.clientY);
        if (kind === 'main' && Math.hypot(wp.x - start.x, wp.y - start.y) > 65) {
          if (fromNode.locked && sknHasAnyParentLink(sk, fromNode)) return;
          sknSpawnPairedOppositeNode(fromNode, { x: fromNode.locked ? wp.x - 304 : wp.x, y: wp.y - 20 }, ev.clientX, ev.clientY, false);
        }
        return;
      }

      if (kind === 'main') {
        const eNode = fromNode.locked ? hit.node : fromNode;
        const lNode = fromNode.locked ? fromNode : hit.node;
        lNode.bindTo = eNode.id;
        markSkillDirty();
        sknSfx.link();
        sknSpark(ev.clientX, ev.clientY, sk.color, 16);
        showToast(`已连接主节点：${eNode.title || '已完成'} ↔ ${lNode.title || '未完成'}`);
        sknRefreshCanvasAll();
      } else {
        if (!sknAreParentLinked(fromNode, hit.node)) {
          sknSfx.err();
          showToast('这两个大节点尚未连接！请先连接它们的主干端口');
          return;
        }
        const fN = fromNode.locked ? hit.node : fromNode;
        const fI = fromNode.locked ? hit.itemId : fromItemId;
        const tN = fromNode.locked ? fromNode : hit.node;
        const tI = fromNode.locked ? fromItemId : hit.itemId;
        if (!(sk.subLinks || []).some((sl) => sl.fromNodeId === fN.id && sl.fromItemId === fI && sl.toNodeId === tN.id && sl.toItemId === tI)) {
          sk.subLinks.push({ id: smUid('sl'), fromNodeId: fN.id, fromItemId: fI, toNodeId: tN.id, toItemId: tI });
          sknSfx.link();
          sknSpark(ev.clientX, ev.clientY, '#34d399', 14);
          sknRefreshCanvasAll();
        }
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function sknRenderWorld() {
    const sk = sknGetActiveSkill();
    const worldEl = document.getElementById('skn-world');
    if (!sk || !worldEl) return;
    const skRgb = smHexToRgb(sk.color);
    worldEl.querySelectorAll('.skn-frame, .skn-node, .skn-bridge-ctrl').forEach((el) => el.remove());

    /* 1. Render Auto-Shrink Parent Frames */
    (sk.frames || []).forEach((fr) => {
      const fEl = document.createElement('div');
      fEl.className = `skn-frame ${sknSelectedFrames.has(fr.id) ? 'is-sel' : ''}`;
      fEl.dataset.fid = fr.id;
      fEl.style.setProperty('--fr-rgb', fr.rgb || '139, 92, 246');
      fEl.innerHTML = `
        <div class="skn-frame-head" data-skn-frhead="${escAttr(fr.id)}" title="拖动标题移动整组节点 · 双击或按 F2 改名 · X 解散分组框（保留节点）">
          <div style="display:flex;align-items:center;gap:7px;min-width:0;">
            <span class="skn-frame-title" data-skn-frtitle="${escAttr(fr.id)}">${escHtml(fr.title)}</span>
            <span class="skn-frame-meta mono"></span>
          </div>
          <div class="skn-frame-actions">
            <button type="button" class="skn-fr-btn" data-skn-frdel="${escAttr(fr.id)}" title="解散分组框（保留所有节点）">✕ 解散</button>
          </div>
        </div>
        <div class="skn-frame-empty">空分组框 · 将未入组节点拖到这里即可自动加入并贴合</div>
        <div class="skn-frame-join-badge">＋ 松手加入「${escHtml(fr.title)}」</div>
      `;

      fEl.querySelector(`[data-skn-frtitle="${fr.id}"]`).ondblclick = (e) => {
        e.stopPropagation();
        sknBeginInlineRenameFrame(fr);
      };

      fEl.querySelector(`[data-skn-frhead="${fr.id}"]`).addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || sknSpaceDown || e.target.closest('button, input')) return;
        e.stopPropagation(); e.preventDefault();
        if (!e.shiftKey) {
          if (!sknSelectedFrames.has(fr.id)) {
            sknSelectedNodes.clear();
            sknSelectedFrames = new Set([fr.id]);
          }
        } else {
          if (sknSelectedFrames.has(fr.id)) sknSelectedFrames.delete(fr.id);
          else sknSelectedFrames.add(fr.id);
        }
        sknUpdateSelectionClasses();
        sknRenderNPanel();

        const moveFrames = sk.frames.filter((f) => sknSelectedFrames.has(f.id)).map((f) => ({ f, ox: f.x, oy: f.y }));
        const memberSet = new Set();
        moveFrames.forEach(({ f }) => sknGetFrameChildren(sk, f.id).forEach((n) => memberSet.add(n)));
        sk.segments.forEach((n) => { if (sknSelectedNodes.has(n.id)) memberSet.add(n); });
        const moveNodes = Array.from(memberSet).map((n) => ({ n, ox: n.x, oy: n.y }));

        const sx = e.clientX, sy = e.clientY;
        const onMove = (ev) => {
          const dx = (ev.clientX - sx) / sk.zoom;
          const dy = (ev.clientY - sy) / sk.zoom;
          moveFrames.forEach(({ f, ox, oy }) => { f.x = ox + dx; f.y = oy + dy; });
          moveNodes.forEach(({ n, ox, oy }) => {
            n.x = ox + dx; n.y = oy + dy;
            const dom = worldEl.querySelector(`.skn-node[data-nid="${n.id}"]`);
            if (dom) { dom.style.left = `${n.x}px`; dom.style.top = `${n.y}px`; }
          });
          sknSyncAllFrameBounds(sk);
          sknDrawAllWires();
        };
        const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      fEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || sknSpaceDown || e.target.closest('.skn-frame-head')) return;
        e.stopPropagation();
        sknStartMarqueeOrSelectFrame(e, fr);
      });
      fEl.querySelector(`[data-skn-frdel="${fr.id}"]`).onclick = (e) => {
        e.stopPropagation();
        sknDissolveFrame(fr.id);
      };
      worldEl.appendChild(fEl);
    });

    /* 2. Render Nodes */
    sk.segments.forEach((node) => {
      if (!Array.isArray(node.items)) node.items = sknDescToItems(node.desc);
      const el = document.createElement('div');
      const nRgb = node.locked ? '56, 189, 248' : `${skRgb.r}, ${skRgb.g}, ${skRgb.b}`;
      const parentLinked = sknHasAnyParentLink(sk, node);
      const parentFrame = node.frameId ? (sk.frames || []).find((f) => f.id === node.frameId) : null;

      el.className = [
        'skn-node',
        node.locked ? 'is-locked' : '',
        Number(node.delta) === 0 ? 'is-zero' : '',
        sknSelectedNodes.has(node.id) ? 'is-sel' : '',
        node.folded ? 'is-folded' : '',
      ].join(' ');
      el.dataset.nid = node.id;
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      el.style.setProperty('--n-rgb', nRgb);

      const subRowsHtml = node.items.map((it) => {
        const isLinked = (sk.subLinks || []).some((sl) => (sl.fromNodeId === node.id && sl.fromItemId === it.id) || (sl.toNodeId === node.id && sl.toItemId === it.id));
        return `
          <div class="skn-sub-row ${isLinked ? 'is-sub-linked' : ''}" data-skn-subrow="${escAttr(it.id)}">
            <span class="skn-sub-drag" data-skn-subdrag="${escAttr(it.id)}" title="按住上下拖动调整顺序"><span class="skn-sub-grip">⠿</span><span class="skn-sub-dot">·</span></span>
            <textarea class="skn-sub-in" rows="1" data-skn-subedit="${escAttr(it.id)}" placeholder="输入说明（支持自动换行、回车换行，Ctrl+Enter 新增一条）...">${escHtml(it.text)}</textarea>
            ${parentLinked ? `<button type="button" class="skn-sub-act" data-skn-submove="${escAttr(it.id)}" title="${node.locked ? '迁入已完成节点' : '回退到未完成节点'}">${node.locked ? '◀' : '▶'}</button>` : ''}
            <button type="button" class="skn-sub-act del" data-skn-subdel="${escAttr(it.id)}" title="删除">✕</button>
            <div class="skn-sub-sock ${node.locked ? 'skn-sub-sock--in' : 'skn-sub-sock--out'} ${parentLinked ? '' : 'is-gated'}" data-skn-subsock="${escAttr(it.id)}" title="${parentLinked ? '拖线连接到对应节点的 · 介绍行' : '需先连接两个大节点主干端口'}"></div>
          </div>
        `;
      }).join('');

      const iconsHtml = (node.stack || []).map((rawItem) => {
        const it = normalizeStackItem(rawItem);
        if (!it) return '';
        const iconEl = renderStudioTintedIconHtml(it.src, it.color, 'skn-chip-mask', 'skn-chip-img', it.label);
        return `<span class="skn-chip" data-skn-open-n title="${escAttr(it.label || it.src)}">${iconEl}${it.label ? `<span>${escHtml(it.label)}</span>` : ''}</span>`;
      }).join('');

      el.innerHTML = `
        <div class="skn-node-head" data-skn-head="${escAttr(node.id)}" title="${parentFrame ? `属于分组「${escAttr(parentFrame.title)}」(Alt+P 脱离) · ` : ''}拖动移动节点 · 双击或按 F2 重命名">
          <button type="button" class="skn-fold-btn" data-skn-fold="${escAttr(node.id)}">${node.folded ? '▸' : '▾'}</button>
          ${parentFrame ? `<span class="skn-in-frame-dot" style="--fr-dot-rgb:${parentFrame.rgb || '139,92,246'};" title="已加入分组「${escAttr(parentFrame.title)}」· Alt+P 脱离"></span>` : ''}
          <span class="skn-title-lbl" data-skn-titlelbl="${escAttr(node.id)}">${escHtml(node.title || (node.locked ? '未命名目标' : '未命名节点'))}</span>
          <span class="skn-kind-tag mono">${node.locked ? (Number(node.delta) === 0 ? '✓ 0%' : `${node.delta}%`) : (Number(node.delta) === 0 ? '0%' : `+${node.delta}%`)}</span>
          <div class="skn-sock ${node.locked ? 'skn-sock--in' : 'skn-sock--out'}" data-skn-mainsock="${escAttr(node.id)}" title="${node.locked ? '主干输入口（拖到空白处松手可生成对应已完成节点）' : '主干输出口（拖到空白处松手可生成对应未完成节点）'}"></div>
        </div>

        <div class="skn-node-body">
          <div class="skn-scrub" data-skn-scrub="${escAttr(node.id)}" title="左右拖动直接调整百分比">
            <div class="skn-scrub-fill" style="width:${Math.min(100, (Number(node.delta) || 0) * 2.5)}%;"></div>
            <span class="skn-scrub-lbl">${node.locked ? '待完成占比' : '已完成占比'}</span>
            <span class="skn-scrub-val mono">${node.delta}%</span>
          </div>

          ${node.locked ? `<input class="skn-tag-in" data-skn-tag="${escAttr(node.id)}" value="${escAttr(node.tag || '')}" placeholder="右侧角标文字（如：进阶中）" />` : ''}

          <div class="skn-sub-list">
            ${subRowsHtml}
            <button type="button" class="skn-sub-add" data-skn-subadd="${escAttr(node.id)}">+ · 添加介绍项</button>
          </div>

          <div class="skn-icons-bar">
            ${iconsHtml}
            <button type="button" class="skn-btn" data-skn-pick="${escAttr(node.id)}" style="padding:2px 6px;font-size:10px;">＋ 图标</button>
            ${!node.locked
              ? `<button type="button" class="skn-pair-btn" data-skn-pair="${escAttr(node.id)}" style="margin-left:auto;" title="快捷键 E · 生成并连接对应的未完成节点">＋ 对应未完成</button>`
              : (!parentLinked ? `<button type="button" class="skn-pair-btn to-earned" data-skn-pair="${escAttr(node.id)}" style="margin-left:auto;" title="快捷键 E · 生成并连接对应的 0% 已完成节点">＋ 对应已完成</button>` : '')
            }
          </div>
        </div>
      `;

      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || sknSpaceDown) return;
        if (e.target.closest('.skn-sock, .skn-sub-sock, .skn-sub-drag, .skn-scrub, input, textarea, button')) {
          if (!sknSelectedNodes.has(node.id)) {
            sknSelectedFrames.clear();
            sknSelectedNodes = new Set([node.id]);
            skSelectedSegId = node.id;
            sknUpdateSelectionClasses();
            sknRenderLiveBar();
            sknRenderNPanel();
          }
          return;
        }
        e.stopPropagation();
        if (e.shiftKey) {
          if (sknSelectedNodes.has(node.id)) sknSelectedNodes.delete(node.id);
          else sknSelectedNodes.add(node.id);
        } else if (!sknSelectedNodes.has(node.id)) {
          sknSelectedFrames.clear();
          sknSelectedNodes = new Set([node.id]);
        }
        skSelectedSegId = Array.from(sknSelectedNodes)[0] || null;
        sknUpdateSelectionClasses();
        sknRenderLiveBar();
        sknRenderNPanel();

        const moving = sk.segments.filter((n) => sknSelectedNodes.has(n.id)).map((n) => ({ n, ox: n.x, oy: n.y }));
        const sx = e.clientX, sy = e.clientY;
        let dropFrame = null;

        const onMove = (ev) => {
          const dx = (ev.clientX - sx) / sk.zoom;
          const dy = (ev.clientY - sy) / sk.zoom;
          moving.forEach(({ n, ox, oy }) => {
            n.x = ox + dx; n.y = oy + dy;
            const dom = worldEl.querySelector(`.skn-node[data-nid="${n.id}"]`);
            if (dom) { dom.style.left = `${n.x}px`; dom.style.top = `${n.y}px`; }
          });
          sknSyncAllFrameBounds(sk);
          sknDrawAllWires();

          dropFrame = null;
          const hasUngrouped = moving.some(({ n }) => !n.frameId);
          worldEl.querySelectorAll('.skn-frame').forEach((fDom) => {
            const fr = (sk.frames || []).find((f) => f.id === fDom.dataset.fid);
            const r = fDom.getBoundingClientRect();
            const over = hasUngrouped && fr && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
            fDom.classList.toggle('is-drop-join', Boolean(over));
            if (over) dropFrame = fr;
          });
        };
        const onUp = (ev) => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          worldEl.querySelectorAll('.skn-frame').forEach((fDom) => fDom.classList.remove('is-drop-join'));
          if (dropFrame) {
            let joined = 0;
            moving.forEach(({ n }) => { if (!n.frameId) { n.frameId = dropFrame.id; joined++; } });
            if (joined > 0) {
              sknSfx.link();
              sknSpark(ev.clientX, ev.clientY, '#34d399', 14);
              showToast(`已加入分组「${dropFrame.title}」（按 Alt+P 可随时脱离）`);
              sknRefreshCanvasAll();
            }
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      el.querySelector(`[data-skn-scrub="${node.id}"]`).addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault();
        const sx = e.clientX, startVal = Number(node.delta) || 0;
        let lastVal = startVal;
        const onMove = (ev) => {
          const nextVal = Math.max(0, Math.min(100, startVal + Math.round((ev.clientX - sx) / 7)));
          if (nextVal !== lastVal) {
            node.delta = nextVal; lastVal = nextVal;
            markSkillDirty();
            sknSfx.tick();
            sknUpdateNodeDeltaDom(node);
            sknRenderLiveBar();
            sknRenderSkillTabs();
            sknDrawAllWires();
            sknRenderNPanel();
          }
        };
        const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      el.querySelector(`[data-skn-fold="${node.id}"]`).onclick = (e) => {
        e.stopPropagation(); node.folded = !node.folded; sknSfx.tick(); sknRenderWorld();
      };
      el.querySelector(`[data-skn-titlelbl="${node.id}"]`).ondblclick = (e) => {
        e.stopPropagation(); sknBeginInlineRenameNode(node);
      };
      const pairBtn = el.querySelector(`[data-skn-pair="${node.id}"]`);
      if (pairBtn) pairBtn.onclick = (e) => {
        e.stopPropagation();
        sknSpawnPairedOppositeNode(node, null, e.clientX, e.clientY, false);
      };
      const tagInp = el.querySelector(`[data-skn-tag="${node.id}"]`);
      if (tagInp) tagInp.oninput = (e) => { node.tag = e.target.value; markSkillDirty(); };

      el.querySelectorAll('[data-skn-subdrag]').forEach((handle) => {
        handle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || sknSpaceDown) return;
          e.stopPropagation();
          e.preventDefault();
          const listEl = el.querySelector('.skn-sub-list');
          const rows = Array.from(listEl ? listEl.querySelectorAll('.skn-sub-row') : []);
          const dragIdx = rows.findIndex((r) => r.dataset.sknSubrow === handle.dataset.sknSubdrag);
          if (dragIdx < 0 || rows.length <= 1) return;

          const dragRow = rows[dragIdx];
          const rects = rows.map((r) => r.getBoundingClientRect());
          const origMids = rects.map((rc) => rc.top + rc.height / 2);
          const firstTop = rects[0].top;
          const lastBottom = rects[rects.length - 1].bottom;
          const dragRect = rects[dragIdx];
          const slotShiftWorld = dragRow.offsetHeight + 3;
          const startClientY = e.clientY;
          let targetIdx = dragIdx;
          let wireRaf = null;
          const hasSubLinks = (sk.subLinks || []).some((sl) => sl.fromNodeId === node.id || sl.toNodeId === node.id);

          listEl.classList.add('is-reordering');
          dragRow.classList.add('is-sub-dragging');

          const pumpWires = () => {
            if (!hasSubLinks) return;
            sknDrawAllWires();
            wireRaf = requestAnimationFrame(pumpWires);
          };
          if (hasSubLinks) wireRaf = requestAnimationFrame(pumpWires);

          const onMove = (ev) => {
            const rawDyScreen = ev.clientY - startClientY;
            const minDyScreen = (firstTop - dragRect.top) - 14 * sk.zoom;
            const maxDyScreen = (lastBottom - dragRect.bottom) + 14 * sk.zoom;
            const clampedScreen = Math.max(minDyScreen, Math.min(maxDyScreen, rawDyScreen));
            const dyWorld = clampedScreen / sk.zoom;
            dragRow.style.transform = `translateY(${dyWorld.toFixed(1)}px) scale(1.02)`;

            let nextIdx = dragIdx;
            if (ev.clientY > startClientY) {
              for (let i = dragIdx + 1; i < rows.length; i++) {
                if (ev.clientY >= origMids[i]) nextIdx = i;
              }
            } else if (ev.clientY < startClientY) {
              for (let i = dragIdx - 1; i >= 0; i--) {
                if (ev.clientY <= origMids[i]) nextIdx = i;
              }
            }

            if (nextIdx !== targetIdx) {
              targetIdx = nextIdx;
              sknSfx.tick();
              rows.forEach((r, i) => {
                if (i === dragIdx) return;
                if (dragIdx < targetIdx && i > dragIdx && i <= targetIdx) {
                  r.style.transform = `translateY(${(-slotShiftWorld).toFixed(1)}px)`;
                } else if (dragIdx > targetIdx && i >= targetIdx && i < dragIdx) {
                  r.style.transform = `translateY(${slotShiftWorld.toFixed(1)}px)`;
                } else {
                  r.style.transform = '';
                }
              });
            }
          };

          const finish = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);
            if (wireRaf) { cancelAnimationFrame(wireRaf); wireRaf = null; }
            listEl.classList.remove('is-reordering');
            dragRow.classList.remove('is-sub-dragging');
            rows.forEach((r) => { r.style.transform = ''; });

            if (targetIdx !== dragIdx) {
              const [moved] = node.items.splice(dragIdx, 1);
              node.items.splice(targetIdx, 0, moved);
              sknSyncSegDescFromItems(node);
              markSkillDirty();
              sknSfx.link();
              sknRenderWorld();
              const nDesc = document.getElementById('skn-n-desc');
              if (nDesc && document.activeElement !== nDesc && sknSelectedNodes.has(node.id)) {
                nDesc.value = node.desc || '';
              }
            } else if (hasSubLinks) {
              sknDrawAllWires();
            }
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', finish);
          window.addEventListener('pointercancel', finish);
        });
      });

      el.querySelectorAll('[data-skn-subedit]').forEach((inp) => {
        inp.oninput = () => {
          const it = node.items.find((x) => x.id === inp.dataset.sknSubedit);
          if (it) {
            it.text = inp.value;
            sknSyncSegDescFromItems(node);
            markSkillDirty();
            sknAutoSizeTextarea(inp);
            sknSyncAllFrameBounds(sk);
            sknDrawAllWires();
            const nDesc = document.getElementById('skn-n-desc');
            if (nDesc && document.activeElement !== nDesc && sknSelectedNodes.has(node.id)) {
              nDesc.value = node.desc || '';
            }
          }
        };
        inp.onkeydown = (ke) => {
          if ((ke.ctrlKey || ke.metaKey) && ke.key === 'Enter') {
            ke.preventDefault();
            const idx = node.items.findIndex((x) => x.id === inp.dataset.sknSubedit);
            const sid = smUid('si');
            node.items.splice(idx >= 0 ? idx + 1 : node.items.length, 0, { id: sid, text: '' });
            sknSyncSegDescFromItems(node);
            markSkillDirty();
            sknSfx.tick();
            sknRenderWorld();
            const fresh = worldEl.querySelector(`[data-skn-subedit="${sid}"]`);
            if (fresh) fresh.focus();
          }
        };
      });
      el.querySelectorAll('[data-skn-subdel]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          node.items = node.items.filter((x) => x.id !== btn.dataset.sknSubdel);
          sknSyncSegDescFromItems(node);
          markSkillDirty();
          sknSfx.cut();
          sknRefreshCanvasAll();
        };
      });
      el.querySelectorAll('[data-skn-submove]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = node.items.findIndex((x) => x.id === btn.dataset.sknSubmove);
          if (idx < 0) return;
          const target = node.locked
            ? sk.segments.find((n) => n.id === node.bindTo && !n.locked)
            : sk.segments.find((n) => n.locked && n.bindTo === node.id);
          if (!target) return;
          if (!Array.isArray(target.items)) target.items = sknDescToItems(target.desc);
          const [moved] = node.items.splice(idx, 1);
          target.items.push(moved);
          sknSyncSegDescFromItems(node);
          sknSyncSegDescFromItems(target);
          markSkillDirty();
          sknSfx.link();
          sknSpark(e.clientX, e.clientY, '#34d399', 14);
          showToast(node.locked ? `已迁移「· ${moved.text}」→ ${target.title}` : `已回退「· ${moved.text}」→ ${target.title}`);
          sknRefreshCanvasAll();
        };
      });
      el.querySelector(`[data-skn-subadd="${node.id}"]`).onclick = (e) => {
        e.stopPropagation();
        const sid = smUid('si');
        node.items.push({ id: sid, text: '' });
        sknSyncSegDescFromItems(node);
        markSkillDirty();
        sknSfx.tick();
        sknRenderWorld();
        const fresh = worldEl.querySelector(`[data-skn-subedit="${sid}"]`);
        if (fresh) fresh.focus();
      };
      el.querySelector(`[data-skn-pick="${node.id}"]`).onclick = (e) => {
        e.stopPropagation();
        sknSelectedFrames.clear();
        sknSelectedNodes = new Set([node.id]);
        skSelectedSegId = node.id;
        skPickerSegId = node.id;
        skPickerMode = 'article';
        skPickerSearch = '';
        sknNOpen = true;
        renderSkillAssetPicker();
        sknRefreshCanvasAll();
      };
      el.querySelectorAll('[data-skn-open-n]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          sknSelectedFrames.clear();
          sknSelectedNodes = new Set([node.id]);
          skSelectedSegId = node.id;
          sknNOpen = true;
          sknRefreshCanvasAll();
        };
      });

      el.querySelector(`[data-skn-mainsock="${node.id}"]`).addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault();
        sknStartWireDrag({ kind: 'main', fromNode: node, sockEl: e.currentTarget });
      });
      el.querySelectorAll('[data-skn-subsock]').forEach((sEl) => {
        sEl.addEventListener('pointerdown', (e) => {
          e.stopPropagation(); e.preventDefault();
          if (!sknHasAnyParentLink(sk, node)) {
            sknSfx.err();
            el.classList.remove('skn-shake');
            void el.offsetWidth;
            el.classList.add('skn-shake');
            showToast('需先连接两个大节点的主干端口，才能连接内部的 · 小介绍');
            return;
          }
          sknStartWireDrag({ kind: 'sub', fromNode: node, fromItemId: sEl.dataset.sknSubsock, sockEl: sEl });
        });
      });

      worldEl.appendChild(el);
    });

    sknAutoSizeAllTextareas();
    sknSyncAllFrameBounds(sk);
    sknDrawAllWires();
  }

  function sknRenderNPanel() {
    const panel = document.getElementById('skn-n-panel');
    const scroll = document.getElementById('skn-n-scroll');
    const headTitle = document.getElementById('skn-n-title');
    const sk = sknGetActiveSkill();
    if (!panel || !scroll || !headTitle || !sk) return;
    panel.classList.toggle('is-open', sknNOpen);

    if (sknSelectedFrames.size > 0 && sknSelectedNodes.size === 0) {
      const fr = (sk.frames || []).find((f) => sknSelectedFrames.has(f.id));
      if (fr) {
        const kids = sknGetFrameChildren(sk, fr.id);
        headTitle.textContent = '▢ 分组框属性 (N)';
        scroll.innerHTML = `
          <div class="prop-group">
            <label class="prop-label"><span>分组框名称</span><span class="mono">${kids.length} 节点</span></label>
            <input id="skn-n-frtitle" type="text" class="field-input" value="${escAttr(fr.title)}" />
          </div>
          <div class="prop-group">
            <label class="prop-label">分组框色调</label>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${SKN_FRAME_COLORS.map((fc) => `<button type="button" class="skn-btn ${fr.rgb === fc.rgb ? 'is-on' : ''}" data-skn-frcol="${fc.rgb}"><span style="width:9px;height:9px;border-radius:999px;background:${fc.hex};"></span>${fc.name}</button>`).join('')}
            </div>
          </div>
          <div class="text-muted" style="font-size:11.5px;line-height:1.55;">分组框大小由组内节点自动撑开与收缩。选中组内节点按 <strong>Alt+P</strong> 脱离；拖未入组节点放进框内自动加入。</div>
          <button type="button" id="skn-n-frdel" class="glass-btn text-rose" style="justify-content:center;">✕ 解散分组框（保留框内节点）</button>
        `;
        document.getElementById('skn-n-frtitle').oninput = (e) => { fr.title = e.target.value; sknRenderWorld(); };
        scroll.querySelectorAll('[data-skn-frcol]').forEach((b) => {
          b.onclick = () => { fr.rgb = b.dataset.sknFrcol; sknSfx.tick(); sknRefreshCanvasAll(); };
        });
        document.getElementById('skn-n-frdel').onclick = () => sknDissolveFrame(fr.id);
        return;
      }
    }

    const node = sk.segments.find((n) => sknSelectedNodes.has(n.id));
    if (node) {
      headTitle.textContent = '⚙ 节点属性与技术栈图标 (N)';
      const parentFr = node.frameId ? (sk.frames || []).find((f) => f.id === node.frameId) : null;
      const stackList = (node.stack || []).map(normalizeStackItem).filter(Boolean);
      scroll.innerHTML = `
        <div class="prop-group">
          <label class="prop-label"><span>节点标题</span><span class="mono">${node.locked ? '未完成' : '已完成'} · ${node.delta}%</span></label>
          <input id="skn-n-title" type="text" class="field-input" value="${escAttr(node.title || '')}" />
        </div>
        <div class="prop-group">
          <label class="prop-label"><span>节点介绍说明（支持多行换行）</span><span class="mono" style="font-size:10px;opacity:0.7;">每条以 · 开头</span></label>
          <textarea id="skn-n-desc" rows="5" class="field-textarea" style="line-height:1.55;" placeholder="· 第一条介绍说明（可直接回车换行）&#10;· 第二条介绍说明">${escHtml(node.desc || '')}</textarea>
        </div>
        <div class="prop-group">
          <label class="prop-label">所属分组框</label>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:8px;background:rgba(5,3,14,0.8);border:1px solid rgba(167,139,250,0.22);font-size:12px;">
            <span>${parentFr ? `▢ ${escHtml(parentFr.title)}` : '未加入分组框'}</span>
            ${parentFr
              ? `<button type="button" id="skn-n-unparent" class="skn-btn" style="padding:2px 7px;font-size:10.5px;">Alt+P 脱离</button>`
              : `<button type="button" id="skn-n-packone" class="skn-btn" style="padding:2px 7px;font-size:10.5px;">Ctrl+J 入新组</button>`
            }
          </div>
        </div>
        <div class="prop-group">
          <label class="prop-label">
            <span>技术栈图标 (${stackList.length})</span>
            <button type="button" id="skn-n-pick-icon" class="btn-accent-cyan" style="padding:2px 8px;font-size:11px;">＋ 图库选取 / 新建 SVG</button>
          </label>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${stackList.length ? stackList.map((item, idx) => {
              const isOrig = String(item.color || '#ffffff').toLowerCase() === 'original';
              const curHex = isOrig ? '#ffffff' : item.color;
              const thumbHtml = renderStudioTintedIconHtml(item.src, item.color, 'sk-stack-thumb-mask', 'sk-stack-thumb-img', item.label);
              return `
                <div class="sk-icon-row" style="padding:8px;gap:8px;">
                  <div class="sk-icon-row-thumb">${thumbHtml}</div>
                  <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;">
                    <div style="display:flex;align-items:center;gap:4px;">
                      <input type="text" class="field-input" data-skn-ic-lbl="${idx}" value="${escAttr(item.label || '')}" placeholder="展示名称（留空纯图标）" style="padding:4px 7px;font-size:11.5px;flex:1;" />
                      <button type="button" class="glass-btn xs" data-skn-ic-mv="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>←</button>
                      <button type="button" class="glass-btn xs" data-skn-ic-mv="${idx}" data-dir="1" ${idx === stackList.length - 1 ? 'disabled' : ''}>→</button>
                      <button type="button" class="glass-btn xs text-rose" data-skn-ic-del="${idx}">✕</button>
                    </div>
                    <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                      ${SKILL_ICON_COLOR_SWATCHES.map((sw) => `<button type="button" class="sk-icon-swatch ${!isOrig && curHex.toLowerCase() === sw.hex ? 'is-act' : ''}" data-skn-ic-col="${idx}" data-val="${sw.hex}" style="background:${sw.hex};" title="${sw.name}"></button>`).join('')}
                      <label class="sk-color-custom-pill" style="width:16px;height:16px;" title="自定义染色">
                        <input type="color" data-skn-ic-custom="${idx}" value="${escAttr(curHex)}" />
                      </label>
                      <button type="button" class="sk-stack-mode-btn ${isOrig ? 'is-act' : ''}" data-skn-ic-col="${idx}" data-val="original">原色</button>
                    </div>
                  </div>
                </div>
              `;
            }).join('') : `<div class="text-muted" style="font-size:11.5px;text-align:center;padding:12px;border:1px dashed rgba(167,139,250,0.22);border-radius:8px;">点上方「＋ 图库选取 / 新建 SVG」从当前文章图库引用图标，添加后即可改名并自由染色</div>`}
          </div>
        </div>
      `;

      document.getElementById('skn-n-title').oninput = (e) => { node.title = e.target.value; markSkillDirty(); sknRenderWorld(); sknRenderLiveBar(); };
      const nDescEl = document.getElementById('skn-n-desc');
      if (nDescEl) {
        nDescEl.oninput = (e) => {
          node.desc = e.target.value;
          node.items = sknDescToItems(node.desc, node.items || []);
          markSkillDirty();
          sknRenderWorld();
        };
      }
      const unp = document.getElementById('skn-n-unparent'); if (unp) unp.onclick = () => sknUnparentSelectedNodes();
      const pko = document.getElementById('skn-n-packone'); if (pko) pko.onclick = () => sknPackSelectedIntoFrame();
      document.getElementById('skn-n-pick-icon').onclick = () => {
        skSelectedSegId = node.id;
        skPickerSegId = node.id;
        skPickerMode = 'article';
        skPickerSearch = '';
        renderSkillAssetPicker();
      };
      scroll.querySelectorAll('[data-skn-ic-lbl]').forEach((inp) => {
        inp.oninput = () => {
          const idx = Number(inp.dataset.sknIcLbl);
          if (node.stack[idx]) { node.stack[idx].label = inp.value; markSkillDirty(); sknRenderWorld(); }
        };
      });
      scroll.querySelectorAll('[data-skn-ic-col]').forEach((b) => {
        b.onclick = () => {
          const idx = Number(b.dataset.sknIcCol);
          if (node.stack[idx]) { node.stack[idx].color = b.dataset.val; markSkillDirty(); sknSfx.tick(); sknRefreshCanvasAll(); }
        };
      });
      scroll.querySelectorAll('[data-skn-ic-custom]').forEach((inp) => {
        inp.oninput = () => {
          const idx = Number(inp.dataset.sknIcCustom);
          if (node.stack[idx]) { node.stack[idx].color = inp.value; markSkillDirty(); sknRefreshCanvasAll(); }
        };
      });
      scroll.querySelectorAll('[data-skn-ic-mv]').forEach((b) => {
        b.onclick = () => {
          const idx = Number(b.dataset.sknIcMv), t = idx + Number(b.dataset.dir);
          if (t < 0 || t >= node.stack.length) return;
          [node.stack[idx], node.stack[t]] = [node.stack[t], node.stack[idx]];
          markSkillDirty(); sknRefreshCanvasAll();
        };
      });
      scroll.querySelectorAll('[data-skn-ic-del]').forEach((b) => {
        b.onclick = () => {
          node.stack.splice(Number(b.dataset.sknIcDel), 1);
          markSkillDirty(); sknSfx.cut(); sknRefreshCanvasAll();
        };
      });
      return;
    }

    headTitle.textContent = '🌐 能力图谱 & 卡片设置 (N)';
    scroll.innerHTML = `
      <div style="font-size:11px;color:#7dd3fc;padding:7px 9px;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.28);">
        未选中节点时，此处管理「${escHtml(sk.name)}」图谱与整张组件卡片；点选任意节点或分组框即自动切换。
      </div>
      <div class="prop-group">
        <label class="prop-label">当前能力图谱名称</label>
        <input id="skn-n-skname" type="text" class="field-input" value="${escAttr(sk.name || '')}" />
      </div>
      <div class="prop-group">
        <label class="prop-label">进度条右侧段位文字</label>
        <input id="skn-n-sklbl" type="text" class="field-input" value="${escAttr(sk.label || '')}" placeholder="如：主力进化中 / 小有所成" />
      </div>
      <div class="prop-group">
        <label class="prop-label">能力主题色</label>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${SKILL_COLOR_PRESETS.map((cp) => `<button type="button" class="sk-swatch ${sk.color.toLowerCase() === cp.hex ? 'is-act' : ''}" data-skn-skcol="${cp.hex}" style="background:${cp.hex};" title="${cp.name}"></button>`).join('')}
          <label class="sk-color-custom-pill" title="自定义颜色">
            <input type="color" id="skn-n-skcol-custom" value="${escAttr(sk.color || '#8b5cf6')}" />
          </label>
        </div>
      </div>
      ${skillDraft.skills.length > 1 ? `<button type="button" id="skn-n-skdel" class="glass-btn text-rose" style="justify-content:center;">🗑 删除「${escHtml(sk.name)}」能力图谱</button>` : ''}
      <div style="border-top:1px solid rgba(167,139,250,0.18);padding-top:10px;display:flex;flex-direction:column;gap:10px;">
        <button type="button" id="skn-n-goto-meta" class="skn-btn" style="justify-content:center;border-color:rgba(192,132,252,0.45);background:rgba(139,92,246,0.16);color:#f3e8ff;">✦ 打开「标题描述与预览」精编 ↗</button>
        <div class="prop-group">
          <label class="prop-label">HUD 角标 (badge)</label>
          <input id="skn-n-docbadge" type="text" class="field-input mono" value="${escAttr(skillDraft.badge || '')}" />
        </div>
        <div class="prop-group">
          <label class="prop-label">组件总标题 (title)</label>
          <input id="skn-n-doctitle" type="text" class="field-input" value="${escAttr(skillDraft.title || '')}" />
        </div>
        <div class="prop-group">
          <label class="prop-label">下方描述说明（可换行）</label>
          <textarea id="skn-n-docsub" rows="4" class="field-textarea">${escHtml(skillDraft.subtitle || '')}</textarea>
        </div>
      </div>
    `;
    document.getElementById('skn-n-skname').oninput = (e) => { sk.name = e.target.value; markSkillDirty(); sknRenderSkillTabs(); sknRenderLiveBar(); };
    document.getElementById('skn-n-sklbl').oninput = (e) => { sk.label = e.target.value; markSkillDirty(); };
    scroll.querySelectorAll('[data-skn-skcol]').forEach((b) => {
      b.onclick = () => { sk.color = b.dataset.sknSkcol; markSkillDirty(); sknSfx.tick(); sknRefreshCanvasAll(); };
    });
    document.getElementById('skn-n-skcol-custom').oninput = (e) => { sk.color = e.target.value; markSkillDirty(); sknRefreshCanvasAll(); };
    const delSk = document.getElementById('skn-n-skdel');
    if (delSk) delSk.onclick = () => {
      openConfirmModal('删除该能力图谱？', `确定要删除「${sk.name}」及其所有节点吗？`, () => {
        skillDraft.skills = skillDraft.skills.filter((s) => s.id !== sk.id);
        skillSelectedId = skillDraft.skills[0]?.id || null;
        sknSelectedNodes.clear();
        sknSelectedFrames.clear();
        markSkillDirty();
        sknSfx.cut();
        sknRefreshCanvasAll();
      });
    };
    const gotoMeta = document.getElementById('skn-n-goto-meta');
    if (gotoMeta) gotoMeta.onclick = () => {
      hideStudioSkillTooltip(true);
      skillModalTab = 'preview';
      renderSkillModalBody(false);
    };
    document.getElementById('skn-n-doctitle').oninput = (e) => { skillDraft.title = e.target.value; markSkillDirty(); };
    document.getElementById('skn-n-docbadge').oninput = (e) => { skillDraft.badge = e.target.value; markSkillDirty(); };
    document.getElementById('skn-n-docsub').oninput = (e) => { skillDraft.subtitle = e.target.value; markSkillDirty(); };
  }

  function sknRefreshCanvasAll() {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    sknPruneOrphanSubLinks(sk);
    sknApplyTransform();
    sknRenderSkillTabs();
    sknRenderLiveBar();
    sknRenderWorld();
    sknRenderNPanel();
    sknUpdateDockVisibility();
  }

  function sknStartGrab() {
    const sk = sknGetActiveSkill();
    if (!sk || (!sknSelectedNodes.size && !sknSelectedFrames.size)) {
      showToast('请先选中节点或分组框，再按 G 移动');
      return;
    }
    const moveFrames = (sk.frames || []).filter((f) => sknSelectedFrames.has(f.id)).map((f) => ({ f, ox: f.x, oy: f.y }));
    const nodeSet = new Set();
    moveFrames.forEach(({ f }) => sknGetFrameChildren(sk, f.id).forEach((n) => nodeSet.add(n)));
    sk.segments.forEach((n) => { if (sknSelectedNodes.has(n.id)) nodeSet.add(n); });
    const moveNodes = Array.from(nodeSet).map((n) => ({ n, ox: n.x, oy: n.y }));

    sknGrabState = { startX: sknMouseClient.x, startY: sknMouseClient.y, nodes: moveNodes, frames: moveFrames };
    const vp = document.getElementById('skn-viewport');
    if (vp) vp.classList.add('is-grabbing');
    const ind = document.getElementById('skn-mode-ind');
    if (ind) ind.textContent = 'GRAB · 左键/Enter 放下 · 右键/Esc 取消';
  }

  function sknEndGrab(confirm) {
    if (!sknGrabState) return;
    const sk = sknGetActiveSkill();
    const worldEl = document.getElementById('skn-world');
    if (!confirm) {
      sknGrabState.frames.forEach(({ f, ox, oy }) => { f.x = ox; f.y = oy; });
      sknGrabState.nodes.forEach(({ n, ox, oy }) => { n.x = ox; n.y = oy; });
      sknRenderWorld();
      sknSfx.cut();
    } else if (sk && worldEl) {
      const hasUngrouped = sknGrabState.nodes.some(({ n }) => !n.frameId);
      if (hasUngrouped && sknGrabState.frames.length === 0) {
        let dropFr = null;
        worldEl.querySelectorAll('.skn-frame').forEach((fDom) => {
          const r = fDom.getBoundingClientRect();
          if (sknMouseClient.x >= r.left && sknMouseClient.x <= r.right && sknMouseClient.y >= r.top && sknMouseClient.y <= r.bottom) {
            dropFr = (sk.frames || []).find((f) => f.id === fDom.dataset.fid);
          }
          fDom.classList.remove('is-drop-join');
        });
        if (dropFr) {
          sknGrabState.nodes.forEach(({ n }) => { if (!n.frameId) n.frameId = dropFr.id; });
          sknSfx.link();
          showToast(`已加入分组「${dropFr.title}」`);
          sknRefreshCanvasAll();
        } else sknSfx.tick();
      } else sknSfx.tick();
    }
    sknGrabState = null;
    const vp = document.getElementById('skn-viewport');
    if (vp) vp.classList.remove('is-grabbing');
    const ind = document.getElementById('skn-mode-ind');
    if (ind) ind.textContent = 'READY';
  }

  function sknPackSelectedIntoFrame() {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    if (!Array.isArray(sk.frames)) sk.frames = [];
    const selNodes = sk.segments.filter((n) => sknSelectedNodes.has(n.id));
    const wp = sknScreenToWorld(sknMouseClient.x, sknMouseClient.y);
    const fr = { id: smUid('fr'), title: '新分组框', rgb: '139, 92, 246', x: wp.x - 130, y: wp.y - 64, w: 260, h: 126 };
    sk.frames.push(fr);
    selNodes.forEach((n) => { n.frameId = fr.id; });
    sknSelectedNodes.clear();
    sknSelectedFrames = new Set([fr.id]);
    sknSfx.link();
    showToast(selNodes.length ? `已将 ${selNodes.length} 个节点加入新分组框` : '已创建空分组框，将节点拖入即可自动贴合');
    sknRefreshCanvasAll();
  }

  function sknUnparentSelectedNodes() {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    let count = 0;
    sk.segments.forEach((n) => {
      if (sknSelectedNodes.has(n.id) && n.frameId) { n.frameId = null; count++; }
    });
    if (count > 0) {
      sknSfx.cut();
      showToast(`Alt+P · ${count} 个节点已脱离分组框，原框已自动回缩`);
      sknRefreshCanvasAll();
    } else {
      showToast('当前选中的节点不在任何分组框内');
    }
  }

  function sknDissolveFrame(frId) {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    sk.segments.forEach((n) => { if (n.frameId === frId) n.frameId = null; });
    sk.frames = (sk.frames || []).filter((f) => f.id !== frId);
    sknSelectedFrames.delete(frId);
    sknSfx.cut();
    showToast('已解散分组框（组内节点已全部保留）');
    sknRefreshCanvasAll();
  }

  function sknBeginInlineRenameNode(node) {
    const worldEl = document.getElementById('skn-world');
    const lbl = worldEl?.querySelector(`[data-skn-titlelbl="${node.id}"]`);
    if (!lbl) return;
    const inp = document.createElement('input');
    inp.className = 'skn-title-in';
    inp.value = node.title || '';
    lbl.replaceWith(inp);
    inp.focus(); inp.select();
    const commit = () => {
      node.title = inp.value.trim() || (node.locked ? '未命名目标' : '未命名节点');
      markSkillDirty();
      sknRefreshCanvasAll();
    };
    inp.onblur = commit;
    inp.onkeydown = (ke) => {
      if (ke.key === 'Enter') { ke.preventDefault(); inp.blur(); }
      if (ke.key === 'Escape') { ke.preventDefault(); inp.value = node.title || ''; inp.blur(); }
    };
  }

  function sknBeginInlineRenameFrame(fr) {
    const worldEl = document.getElementById('skn-world');
    const lbl = worldEl?.querySelector(`[data-skn-frtitle="${fr.id}"]`);
    if (!lbl) return;
    const inp = document.createElement('input');
    inp.className = 'skn-frame-title-in';
    inp.value = fr.title || '';
    lbl.replaceWith(inp);
    inp.focus(); inp.select();
    const commit = () => {
      fr.title = inp.value.trim() || '未命名分组';
      sknRefreshCanvasAll();
    };
    inp.onblur = commit;
    inp.onkeydown = (ke) => {
      if (ke.key === 'Enter') { ke.preventDefault(); inp.blur(); }
      if (ke.key === 'Escape') { ke.preventDefault(); inp.value = fr.title || ''; inp.blur(); }
    };
  }

  function sknBeginInlineRenameActive() {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    if (sknSelectedNodes.size > 0) {
      const n = sk.segments.find((x) => sknSelectedNodes.has(x.id));
      if (n) { sknBeginInlineRenameNode(n); return; }
    }
    if (sknSelectedFrames.size > 0) {
      const f = (sk.frames || []).find((x) => sknSelectedFrames.has(x.id));
      if (f) sknBeginInlineRenameFrame(f);
    }
  }

  function sknSpawnPairedOppositeNode(sourceNode, customPos = null, fxX = null, fxY = null, enterGrab = false) {
    const sk = sknGetActiveSkill();
    if (!sk || !sourceNode) return;
    if (sourceNode.locked && sknHasAnyParentLink(sk, sourceNode)) {
      sknSfx.err();
      showToast('该未完成节点已绑定到一个已完成节点');
      return;
    }
    const makeLocked = !sourceNode.locked;
    const sib = makeLocked ? sk.segments.filter((n) => n.locked && n.bindTo === sourceNode.id).length : 0;
    const baseTitle = (sourceNode.title || '新节点').replace(/\s*[·\-]\s*(进阶|目标|待解锁)$/, '').trim() || '新节点';
    const id = smUid('seg');
    const pos = customPos || {
      x: makeLocked ? sourceNode.x + 594 : sourceNode.x - 594,
      y: sourceNode.y + sib * 240,
    };
    const initItems = [{ id: smUid('si'), text: makeLocked ? '待解锁细分项' : '已掌握基础项' }];
    const newNode = {
      id,
      locked: makeLocked,
      delta: makeLocked ? 10 : 0,
      bindTo: makeLocked ? sourceNode.id : '',
      tag: makeLocked ? '待解锁' : '',
      x: pos.x,
      y: pos.y,
      folded: false,
      frameId: sourceNode.frameId || null,
      title: makeLocked ? `${baseTitle} · 进阶` : baseTitle,
      desc: `· ${initItems[0].text}`,
      items: initItems,
      color: '',
      stack: JSON.parse(JSON.stringify(sourceNode.stack || [])),
    };
    if (!makeLocked) sourceNode.bindTo = id;
    sk.segments.push(newNode);
    sknSelectedFrames.clear();
    sknSelectedNodes = new Set([id]);
    skSelectedSegId = id;
    markSkillDirty();
    sknSfx.link();
    if (fxX != null && fxY != null) sknSpark(fxX, fxY, makeLocked ? '#38bdf8' : sk.color, 16);
    showToast(makeLocked ? `已生成并连接未完成节点「${newNode.title}」` : `已生成并连接 0% 已完成节点「${newNode.title}」`);
    sknRefreshCanvasAll();
    if (enterGrab) sknStartGrab();
  }

  function sknConnectSelectedNodes() {
    const sk = sknGetActiveSkill();
    if (!sk) return;
    const sel = sk.segments.filter((n) => sknSelectedNodes.has(n.id));
    const eNode = sel.find((n) => !n.locked);
    const lNode = sel.find((n) => n.locked);
    if (!eNode || !lNode) {
      sknSfx.err();
      showToast('请先 Shift+点击 选中 1 个已完成节点和 1 个未完成节点，再按 F 连接');
      return;
    }
    lNode.bindTo = eNode.id;
    markSkillDirty();
    sknSfx.link();
    showToast(`已连接：${eNode.title} ↔ ${lNode.title}`);
    sknRefreshCanvasAll();
  }

  function sknDuplicateSelected() {
    const sk = sknGetActiveSkill();
    if (!sk || !sknSelectedNodes.size) return;
    const freshNodes = new Set();
    sk.segments.filter((n) => sknSelectedNodes.has(n.id)).forEach((n) => {
      const c = JSON.parse(JSON.stringify(n));
      c.id = smUid('seg');
      c.x = (Number(c.x) || 0) + 36;
      c.y = (Number(c.y) || 0) + 36;
      if (c.locked) c.bindTo = '';
      c.items = (c.items || []).map((it) => ({ id: smUid('si'), text: it.text }));
      sk.segments.push(c);
      freshNodes.add(c.id);
    });
    sknSelectedFrames.clear();
    sknSelectedNodes = freshNodes;
    skSelectedSegId = Array.from(freshNodes)[0] || null;
    markSkillDirty();
    sknSfx.tick();
    sknRefreshCanvasAll();
    sknStartGrab();
  }

  function sknDeleteSelected() {
    const sk = sknGetActiveSkill();
    if (!sk || (!sknSelectedNodes.size && !sknSelectedFrames.size)) return;
    const delN = new Set(sknSelectedNodes);
    const delF = new Set(sknSelectedFrames);
    if (delN.size) {
      sk.segments = sk.segments.filter((n) => !delN.has(n.id));
      sk.segments.forEach((n) => { if (n.bindTo && delN.has(n.bindTo)) n.bindTo = ''; });
      markSkillDirty();
    }
    if (delF.size) {
      sk.segments.forEach((n) => { if (n.frameId && delF.has(n.frameId)) n.frameId = null; });
      sk.frames = (sk.frames || []).filter((f) => !delF.has(f.id));
    }
    sknSelectedNodes.clear();
    sknSelectedFrames.clear();
    skSelectedSegId = null;
    sknSfx.cut();
    if (delF.size && !delN.size) showToast('已解散分组框（框内节点已保留）');
    sknRefreshCanvasAll();
  }

  function sknOpenAddMenu(clientX, clientY) {
    const root = document.getElementById('skn-root');
    const menu = document.getElementById('skn-add-menu');
    if (!root || !menu) return;
    const rr = root.getBoundingClientRect();
    const x = Math.max(10, Math.min(rr.width - 240, clientX - rr.left));
    const y = Math.max(92, Math.min(rr.height - 190, clientY - rr.top));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.classList.add('is-open');
  }

  function sknCloseAddMenu() {
    const menu = document.getElementById('skn-add-menu');
    if (menu) menu.classList.remove('is-open');
  }

  function sknStartMarqueeOrSelectFrame(e, clickedFrame) {
    const root = document.getElementById('skn-root');
    const overlay = document.getElementById('skn-overlay-svg');
    const worldEl = document.getElementById('skn-world');
    if (!root || !overlay || !worldEl) return;
    const rr = root.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY;
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('fill', 'rgba(167,139,250,0.12)');
    rect.setAttribute('stroke', '#c084fc');
    rect.setAttribute('stroke-width', '1.5');
    rect.setAttribute('stroke-dasharray', '4 4');
    let moved = false;

    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
        moved = true;
        overlay.appendChild(rect);
      }
      if (!moved) return;
      rect.setAttribute('x', Math.min(sx, ev.clientX) - rr.left);
      rect.setAttribute('y', Math.min(sy, ev.clientY) - rr.top);
      rect.setAttribute('width', Math.abs(ev.clientX - sx));
      rect.setAttribute('height', Math.abs(ev.clientY - sy));
    };
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      rect.remove();
      if (!moved) {
        if (clickedFrame) {
          if (!ev.shiftKey) { sknSelectedNodes.clear(); sknSelectedFrames = new Set([clickedFrame.id]); }
          else {
            if (sknSelectedFrames.has(clickedFrame.id)) sknSelectedFrames.delete(clickedFrame.id);
            else sknSelectedFrames.add(clickedFrame.id);
          }
        } else if (!ev.shiftKey) {
          sknSelectedNodes.clear();
          sknSelectedFrames.clear();
        }
      } else {
        const bx1 = Math.min(sx, ev.clientX), by1 = Math.min(sy, ev.clientY);
        const bx2 = Math.max(sx, ev.clientX), by2 = Math.max(sy, ev.clientY);
        if (!ev.shiftKey) { sknSelectedNodes.clear(); sknSelectedFrames.clear(); }
        worldEl.querySelectorAll('.skn-node').forEach((nEl) => {
          const r = nEl.getBoundingClientRect();
          if (r.right >= bx1 && r.left <= bx2 && r.bottom >= by1 && r.top <= by2) {
            sknSelectedNodes.add(nEl.dataset.nid);
          }
        });
      }
      skSelectedSegId = Array.from(sknSelectedNodes)[0] || null;
      sknRefreshCanvasAll();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function sknSegIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) => (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
    return ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
           ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy);
  }
  function sknBezPt(t, p0, c1, c2, p3) {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * p3;
  }

  window.addEventListener('pointerdown', (e) => {
    if (!sknGrabState) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.button === 0) sknEndGrab(true);
    else if (e.button === 2) sknEndGrab(false);
  }, { capture: true });

  window.addEventListener('pointermove', (e) => {
    sknMouseClient.x = e.clientX;
    sknMouseClient.y = e.clientY;
    if (!sknGrabState) return;
    const sk = sknGetActiveSkill();
    const worldEl = document.getElementById('skn-world');
    if (!sk || !worldEl) return;
    const dx = (e.clientX - sknGrabState.startX) / sk.zoom;
    const dy = (e.clientY - sknGrabState.startY) / sk.zoom;
    sknGrabState.frames.forEach(({ f, ox, oy }) => { f.x = ox + dx; f.y = oy + dy; });
    sknGrabState.nodes.forEach(({ n, ox, oy }) => {
      n.x = ox + dx; n.y = oy + dy;
      const dom = worldEl.querySelector(`.skn-node[data-nid="${n.id}"]`);
      if (dom) { dom.style.left = `${n.x}px`; dom.style.top = `${n.y}px`; }
    });
    sknSyncAllFrameBounds(sk);
    sknDrawAllWires();

    if (sknGrabState.frames.length === 0 && sknGrabState.nodes.some(({ n }) => !n.frameId)) {
      worldEl.querySelectorAll('.skn-frame').forEach((fDom) => {
        const r = fDom.getBoundingClientRect();
        fDom.classList.toggle('is-drop-join', e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
      });
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!sknIsCanvasActive()) return;
    if (sknGrabState) {
      if (e.key === 'Enter') { e.preventDefault(); sknEndGrab(true); return; }
      return;
    }
    if (sknIsTyping()) return;
    if (e.code === 'Space') {
      sknSpaceDown = true;
      const vp = document.getElementById('skn-viewport');
      if (vp) vp.classList.add('is-space-ready');
      e.preventDefault();
      return;
    }
    const k = e.key.toLowerCase();
    const sk = sknGetActiveSkill();
    if (!sk) return;

    if (e.key === 'F2') { e.preventDefault(); sknBeginInlineRenameActive(); return; }
    if (e.altKey && k === 'p') { e.preventDefault(); sknUnparentSelectedNodes(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'j') { e.preventDefault(); sknPackSelectedIntoFrame(); return; }
    if (e.shiftKey && k === 'a') { e.preventDefault(); sknOpenAddMenu(sknMouseClient.x, sknMouseClient.y); return; }
    if (e.shiftKey && k === 'd') { e.preventDefault(); sknDuplicateSelected(); return; }
    if (k === 'e' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const src = sk.segments.find((n) => sknSelectedNodes.has(n.id));
      if (src) sknSpawnPairedOppositeNode(src, null, sknMouseClient.x, sknMouseClient.y, true);
      else showToast('请先选中一个节点，再按 E 生成对应的反向节点');
      return;
    }
    if (k === 'g' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); sknStartGrab(); return; }
    if ((k === 'x' && !e.ctrlKey && !e.metaKey) || e.key === 'Delete') { e.preventDefault(); sknDeleteSelected(); return; }
    if (k === 'f' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); sknConnectSelectedNodes(); return; }
    if (k === 'h' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      sk.segments.filter((n) => sknSelectedNodes.has(n.id)).forEach((n) => { n.folded = !n.folded; });
      sknSfx.tick();
      sknRenderWorld();
      return;
    }
    if (k === 'n' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      sknNOpen = !sknNOpen;
      sknRenderNPanel();
      return;
    }
    if (k === 'a' && e.altKey) { e.preventDefault(); sknSelectedNodes.clear(); sknSelectedFrames.clear(); sknRefreshCanvasAll(); return; }
    if (k === 'a' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); sknSelectedNodes = new Set(sk.segments.map((n) => n.id)); sknRefreshCanvasAll(); return; }
    if (e.key === 'Home') { e.preventDefault(); sknFrameAll(false); return; }
    if (e.key === '.') { e.preventDefault(); sknFrameAll(true); return; }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      sknSpaceDown = false;
      const vp = document.getElementById('skn-viewport');
      if (vp) vp.classList.remove('is-space-ready');
    }
  });

  /* =====================================================================
     SkillMatrix Header Studio (Badge / Title / Description + 1:1 Live Preview)
  ===================================================================== */
  const SKM_BADGE_PRESETS = ['My Skills', 'SKILL MATRIX', 'TECH STACK', 'ABILITY LOG'];
  let skmDescMode = 'cards'; // 'cards' | 'raw'
  let skmPreviewWidth = 'desktop'; // 'desktop' | 'narrow'
  let skmSubItems = [];

  function skmParseSubtitleToItems(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    if (!text.trim()) return [];
    return text.split('\n').map((line) => {
      if (line.startsWith('- ')) return { id: smUid('sub'), prefix: '- ', text: line.slice(2) };
      if (line.startsWith('· ')) return { id: smUid('sub'), prefix: '· ', text: line.slice(2) };
      if (line.startsWith('• ')) return { id: smUid('sub'), prefix: '· ', text: line.slice(2) };
      return { id: smUid('sub'), prefix: '', text: line };
    });
  }

  function skmSerializeSubtitleItems(items) {
    return (items || [])
      .filter((it) => it.text.trim() !== '')
      .map((it) => `${it.prefix}${it.text}`)
      .join('\n');
  }

  function skmAutoSizeTa(ta) {
    if (!ta) return;
    ta.style.height = '0px';
    ta.style.height = `${Math.max(22, ta.scrollHeight)}px`;
  }

  function skmPrefixMeta(prefix) {
    if (prefix === '- ') return { glyph: '-', label: '短横线', next: '· ' };
    if (prefix === '· ') return { glyph: '·', label: '圆点', next: '' };
    return { glyph: '¶', label: '纯文本', next: '- ' };
  }

  function renderSkillHeaderStudioTab(wrap) {
    (skillDraft.skills || []).forEach((sk) => (sk.segments || []).forEach(sknSyncSegDescFromItems));
    skmSubItems = skmParseSubtitleToItems(skillDraft.subtitle || '');

    const curBadge = (skillDraft.badge || '').trim();
    const curTitle = (skillDraft.title || '').trim();
    const curSub = skillDraft.subtitle || '';

    wrap.innerHTML = `
      <div class="skm-studio">
        <!-- LEFT: TACTILE CARD HEADER EDITOR -->
        <section class="skm-editor-pane">
          <div class="skm-editor-scroll">
            <div class="skm-intro-banner">
              <div class="skm-intro-icon">✦</div>
              <div style="min-width:0;flex:1;">
                <div class="skm-intro-title">卡片头部精编工作台</div>
                <div class="skm-intro-desc">修改 <strong>HUD 角标字母</strong>、<strong>主标题</strong> 与 <strong>下方描述</strong>，右侧 1:1 实时同步；点击右侧卡片头部也可直接定位编辑</div>
              </div>
            </div>

            <!-- 01. BADGE (MY SKILLS) -->
            <div class="skm-section-card" data-skm-section="badge">
              <div class="skm-sec-head">
                <div class="skm-sec-title-wrap">
                  <span class="skm-step-num mono">01</span>
                  <div>
                    <div class="skm-sec-title">HUD 英文角标字母</div>
                    <div class="skm-sec-hint">显示在标题左侧的发光徽章，博客展示时自动大写</div>
                  </div>
                </div>
                <span class="skm-mini-hud-pill" id="skm-mini-badge">${escHtml(curBadge || 'SKILL MATRIX')}</span>
              </div>

              <div class="skm-input-wrap">
                <input id="skm-in-badge" type="text" class="skm-input mono" value="${escAttr(skillDraft.badge || '')}" placeholder="例如：My Skills 或 SKILL MATRIX" maxlength="36" autocomplete="off" />
                <button type="button" id="skm-clear-badge" class="skm-in-clear ${curBadge ? '' : 'hidden'}" title="清空角标">✕</button>
              </div>

              <div class="skm-preset-row">
                <span class="skm-preset-lbl">快捷预设</span>
                ${SKM_BADGE_PRESETS.map((p) => `
                  <button type="button" class="skm-preset-chip mono ${curBadge.toLowerCase() === p.toLowerCase() ? 'is-act' : ''}" data-skm-bpreset="${escAttr(p)}">${escHtml(p.toUpperCase())}</button>
                `).join('')}
              </div>
            </div>

            <!-- 02. TITLE -->
            <div class="skm-section-card" data-skm-section="title">
              <div class="skm-sec-head">
                <div class="skm-sec-title-wrap">
                  <span class="skm-step-num mono">02</span>
                  <div>
                    <div class="skm-sec-title">卡片主标题</div>
                    <div class="skm-sec-hint">紧跟角标右侧的醒目标题，支持中英文</div>
                  </div>
                </div>
                <span class="skm-char-pill mono" id="skm-title-count">${curTitle.length} 字</span>
              </div>

              <div class="skm-input-wrap">
                <input id="skm-in-title" type="text" class="skm-input skm-input--title" value="${escAttr(skillDraft.title || '')}" placeholder="例如：自我能力评估" maxlength="60" autocomplete="off" />
                <button type="button" id="skm-clear-title" class="skm-in-clear ${curTitle ? '' : 'hidden'}" title="清空标题">✕</button>
              </div>
            </div>

            <!-- 03. SUBTITLE / DESCRIPTION -->
            <div class="skm-section-card" data-skm-section="subtitle">
              <div class="skm-sec-head">
                <div class="skm-sec-title-wrap">
                  <span class="skm-step-num mono">03</span>
                  <div>
                    <div class="skm-sec-title">下方描述说明</div>
                    <div class="skm-sec-hint">支持逐条拖拽排序、快捷切换前缀，留空时博客自动隐藏</div>
                  </div>
                </div>
                <div class="skm-mode-switch" role="tablist">
                  <button type="button" class="skm-mode-btn ${skmDescMode === 'cards' ? 'is-act' : ''}" data-skm-dmode="cards">▤ 条目模式</button>
                  <button type="button" class="skm-mode-btn ${skmDescMode === 'raw' ? 'is-act' : ''}" data-skm-dmode="raw">¶ 纯文本</button>
                </div>
              </div>

              <div id="skm-sub-editor-host"></div>

              <div class="skm-sub-meta-bar">
                <span class="mono" id="skm-sub-stats"></span>
                <span class="skm-kbd-hint" id="skm-sub-kbd-hint"></span>
              </div>
            </div>
          </div>
        </section>

        <!-- RIGHT: 1:1 VIVID LIVE BLOG PREVIEW STAGE -->
        <section class="skm-preview-pane">
          <div class="skm-stage-bar">
            <div class="skm-stage-title">
              <span class="skm-live-pulse"></span>
              <span>1:1 实时博客展示预览</span>
              <span class="skm-stage-sub hide-sm">· 点击卡片头部文字可直接聚焦编辑</span>
            </div>
            <div class="skm-stage-actions">
              <div class="skm-width-toggle">
                <button type="button" class="skm-wbtn ${skmPreviewWidth === 'desktop' ? 'is-act' : ''}" data-skm-width="desktop" title="桌面宽屏效果">🖥 桌面</button>
                <button type="button" class="skm-wbtn ${skmPreviewWidth === 'narrow' ? 'is-act' : ''}" data-skm-width="narrow" title="窄屏 / 手机自适应效果">📱 窄屏</button>
              </div>
              <button type="button" id="skn-back-canvas" class="skn-btn" style="padding:5px 11px;">← 返回节点画布</button>
            </div>
          </div>

          <div class="skm-preview-scroll">
            <div class="skm-preview-frame ${skmPreviewWidth === 'narrow' ? 'is-narrow' : ''}" id="skm-preview-frame">
              <div id="skn-preview-host"></div>
            </div>
            <div class="skm-preview-foot-tip">
              <span>💡 悬停任意能力分段可预览流光连线桥与染色图标；点击左侧能力名称可直达对应节点画布</span>
            </div>
          </div>
        </section>
      </div>
    `;

    /* --- Build & Enhance 1:1 Preview Card --- */
    const host = document.getElementById('skn-preview-host');
    const cardEl = createSkillMatrixBlock(JSON.parse(JSON.stringify(skillDraft)));
    cardEl.querySelector('.embed-badge')?.remove();
    cardEl.querySelector('.sm-embed-actions')?.remove();
    const cardInner = cardEl.querySelector('.sm-studio-card');
    if (cardInner) cardInner.classList.add('skm-live-card');
    host.appendChild(cardEl);

    const prevHead = cardEl.querySelector('.sm-studio-head');
    const prevHud = cardEl.querySelector('.sm-studio-hud');
    const prevTitle = cardEl.querySelector('.sm-studio-title');
    let prevSub = cardEl.querySelector('.sm-studio-sub');
    if (!prevSub && prevHead) {
      prevSub = document.createElement('div');
      prevSub.className = 'sm-studio-sub';
      prevHead.appendChild(prevSub);
    }

    const spotMap = {
      badge: prevHud,
      title: prevTitle,
      subtitle: prevSub,
    };

    const flashPreviewEl = (el) => {
      if (!el) return;
      el.classList.remove('is-pop');
      void el.offsetWidth;
      el.classList.add('is-pop');
    };

    const setSpotlight = (field) => {
      Object.entries(spotMap).forEach(([k, el]) => {
        if (el) el.classList.toggle('is-spotlight', k === field);
      });
      wrap.querySelectorAll('[data-skm-section]').forEach((sec) => {
        sec.classList.toggle('is-focused', sec.dataset.skmSection === field);
      });
    };

    const syncPreviewHeader = (popField = null) => {
      const bVal = (skillDraft.badge || '').trim();
      const tVal = (skillDraft.title || '').trim();
      const sVal = skillDraft.subtitle || '';

      if (prevHud) {
        prevHud.textContent = bVal || 'SKILL MATRIX';
        prevHud.classList.toggle('is-fallback', !bVal);
      }
      if (prevTitle) {
        prevTitle.textContent = tVal || '个人能力成长档案';
        prevTitle.classList.toggle('is-fallback', !tVal);
      }
      if (prevSub) {
        if (sVal.trim()) {
          prevSub.textContent = sVal;
          prevSub.classList.remove('is-empty-placeholder');
        } else {
          prevSub.textContent = '＋ 点击添加下方描述说明（留空时博客中自动隐藏）';
          prevSub.classList.add('is-empty-placeholder');
        }
      }

      const miniBadge = document.getElementById('skm-mini-badge');
      if (miniBadge) miniBadge.textContent = bVal || 'SKILL MATRIX';
      const titleCnt = document.getElementById('skm-title-count');
      if (titleCnt) titleCnt.textContent = `${tVal.length} 字`;
      const clearB = document.getElementById('skm-clear-badge');
      if (clearB) clearB.classList.toggle('hidden', !bVal);
      const clearT = document.getElementById('skm-clear-title');
      if (clearT) clearT.classList.toggle('hidden', !tVal);

      wrap.querySelectorAll('[data-skm-bpreset]').forEach((chip) => {
        chip.classList.toggle('is-act', bVal.toLowerCase() === chip.dataset.skmBpreset.toLowerCase());
      });

      const subStats = document.getElementById('skm-sub-stats');
      if (subStats) {
        const activeLines = sVal.trim() ? sVal.split('\n').filter((l) => l.trim() !== '').length : 0;
        subStats.textContent = activeLines ? `共 ${activeLines} 条 · ${sVal.replace(/\n/g, '').length} 字` : '当前为空（博客中不显示描述区）';
      }

      if (popField && spotMap[popField]) flashPreviewEl(spotMap[popField]);
    };

    const focusEditorField = (field) => {
      const sec = wrap.querySelector(`[data-skm-section="${field}"]`);
      if (sec) {
        sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        sec.classList.remove('is-flash');
        void sec.offsetWidth;
        sec.classList.add('is-flash');
      }
      setSpotlight(field);
      sknSfx.tick();

      if (field === 'badge') {
        const inp = document.getElementById('skm-in-badge');
        if (inp) { inp.focus(); inp.select(); }
      } else if (field === 'title') {
        const inp = document.getElementById('skm-in-title');
        if (inp) { inp.focus(); inp.select(); }
      } else if (field === 'subtitle') {
        if (skmDescMode === 'raw') {
          const ta = document.getElementById('skm-sub-raw');
          if (ta) ta.focus();
        } else {
          if (!skmSubItems.length) {
            const id = smUid('sub');
            skmSubItems.push({ id, prefix: '- ', text: '' });
            renderSubEditor(id);
          } else {
            const firstTa = wrap.querySelector('.skm-sub-ta');
            if (firstTa) firstTa.focus();
          }
        }
      }
    };

    /* Wire clickable hotspots on Preview Card Header */
    if (prevHud) {
      prevHud.classList.add('skm-spot-target');
      prevHud.dataset.skmSpotLabel = '角标';
      prevHud.title = '点击编辑 HUD 英文角标字母';
      prevHud.onclick = (e) => { e.stopPropagation(); focusEditorField('badge'); };
    }
    if (prevTitle) {
      prevTitle.classList.add('skm-spot-target');
      prevTitle.dataset.skmSpotLabel = '主标题';
      prevTitle.title = '点击编辑卡片主标题';
      prevTitle.onclick = (e) => { e.stopPropagation(); focusEditorField('title'); };
    }
    if (prevSub) {
      prevSub.classList.add('skm-spot-target', 'skm-spot-target--block');
      prevSub.dataset.skmSpotLabel = '描述';
      prevSub.title = '点击编辑下方描述说明';
      prevSub.onclick = (e) => { e.stopPropagation(); focusEditorField('subtitle'); };
    }

    /* Wire skill row name click -> jump directly to that skill in Node Canvas */
    cardEl.querySelectorAll('.sm-studio-row').forEach((rowEl, idx) => {
      const sk = (skillDraft.skills || [])[idx];
      const nameCol = rowEl.querySelector('.sm-studio-name-col');
      if (!sk || !nameCol) return;
      nameCol.classList.add('skm-row-jump');
      nameCol.title = `点击前往节点画布编辑「${sk.name}」`;
      nameCol.onclick = (e) => {
        e.stopPropagation();
        hideStudioSkillTooltip(true);
        skillSelectedId = sk.id;
        sknSelectedNodes.clear();
        sknSelectedFrames.clear();
        skillModalTab = 'skills';
        sknSfx.tick();
        renderSkillModalBody(false);
        requestAnimationFrame(() => sknEnsureLayoutAndFrame());
      };
    });

    /* --- Wire Badge & Title Inputs --- */
    const badgeIn = document.getElementById('skm-in-badge');
    const titleIn = document.getElementById('skm-in-title');

    badgeIn.onfocus = () => setSpotlight('badge');
    badgeIn.onblur = () => setSpotlight(null);
    badgeIn.oninput = () => {
      skillDraft.badge = badgeIn.value;
      markSkillDirty();
      syncPreviewHeader();
    };
    document.getElementById('skm-clear-badge').onclick = () => {
      skillDraft.badge = '';
      badgeIn.value = '';
      markSkillDirty();
      sknSfx.tick();
      syncPreviewHeader('badge');
      badgeIn.focus();
    };
    wrap.querySelectorAll('[data-skm-bpreset]').forEach((chip) => {
      chip.onclick = () => {
        const val = chip.dataset.skmBpreset;
        skillDraft.badge = val;
        badgeIn.value = val;
        markSkillDirty();
        sknSfx.tick();
        syncPreviewHeader('badge');
        badgeIn.focus();
      };
    });

    titleIn.onfocus = () => setSpotlight('title');
    titleIn.onblur = () => setSpotlight(null);
    titleIn.oninput = () => {
      skillDraft.title = titleIn.value;
      markSkillDirty();
      syncPreviewHeader();
    };
    document.getElementById('skm-clear-title').onclick = () => {
      skillDraft.title = '';
      titleIn.value = '';
      markSkillDirty();
      sknSfx.tick();
      syncPreviewHeader('title');
      titleIn.focus();
    };

    /* --- Wire Subtitle / Description Editor (Cards Mode & Raw Mode) --- */
    const subHost = document.getElementById('skm-sub-editor-host');
    const kbdHint = document.getElementById('skm-sub-kbd-hint');

    const renderSubEditor = (focusId = null, caretAtEnd = true) => {
      if (!subHost) return;
      if (skmDescMode === 'raw') {
        if (kbdHint) kbdHint.textContent = 'Enter 直接换行 · 自动实时同步';
        subHost.innerHTML = `
          <textarea id="skm-sub-raw" rows="6" class="skm-raw-ta" placeholder="输入说明文字、免责声明或更新频率，支持自由换行...&#10;- 第一条说明&#10;- 第二条说明">${escHtml(skillDraft.subtitle || '')}</textarea>
          <div class="skm-raw-tools">
            <button type="button" class="skm-mini-btn" data-skm-rawact="dash">每行加 - </button>
            <button type="button" class="skm-mini-btn" data-skm-rawact="dot">每行加 · </button>
            <button type="button" class="skm-mini-btn" data-skm-rawact="clean">清理空行</button>
          </div>
        `;
        const rawTa = document.getElementById('skm-sub-raw');
        rawTa.onfocus = () => setSpotlight('subtitle');
        rawTa.onblur = () => setSpotlight(null);
        rawTa.oninput = () => {
          skillDraft.subtitle = rawTa.value;
          skmSubItems = skmParseSubtitleToItems(rawTa.value);
          markSkillDirty();
          syncPreviewHeader();
        };
        subHost.querySelectorAll('[data-skm-rawact]').forEach((btn) => {
          btn.onclick = () => {
            const act = btn.dataset.skmRawact;
            const lines = String(skillDraft.subtitle || '').replace(/\r\n/g, '\n').split('\n');
            let nextLines = lines;
            if (act === 'dash') {
              nextLines = lines.map((l) => {
                const t = l.trim();
                if (!t) return '';
                return `- ${t.replace(/^[-·•]\s*/, '')}`;
              });
            } else if (act === 'dot') {
              nextLines = lines.map((l) => {
                const t = l.trim();
                if (!t) return '';
                return `· ${t.replace(/^[-·•]\s*/, '')}`;
              });
            } else if (act === 'clean') {
              nextLines = lines.filter((l) => l.trim() !== '');
            }
            skillDraft.subtitle = nextLines.join('\n');
            skmSubItems = skmParseSubtitleToItems(skillDraft.subtitle);
            rawTa.value = skillDraft.subtitle;
            markSkillDirty();
            sknSfx.tick();
            syncPreviewHeader('subtitle');
          };
        });
        return;
      }

      /* Structured Cards Mode */
      if (kbdHint) kbdHint.textContent = '拖 ⠿ 排序 · Enter 下一条 · 点前缀切样式';
      subHost.innerHTML = `
        <div class="skm-sub-list" id="skm-sub-list">
          ${skmSubItems.length ? skmSubItems.map((it) => {
            const pm = skmPrefixMeta(it.prefix);
            return `
              <div class="skm-sub-item" data-skm-item="${escAttr(it.id)}">
                <span class="skm-sub-drag" data-skm-drag="${escAttr(it.id)}" title="按住上下拖动排序">⠿</span>
                <button type="button" class="skm-prefix-btn mono ${it.prefix ? 'has-prefix' : ''}" data-skm-pfx="${escAttr(it.id)}" title="当前：${pm.label}（点击切换 - / · / 纯文本）">${escHtml(pm.glyph)}</button>
                <textarea class="skm-sub-ta" rows="1" data-skm-ta="${escAttr(it.id)}" placeholder="输入一条描述说明...">${escHtml(it.text)}</textarea>
                <div class="skm-sub-acts">
                  <button type="button" class="skm-sub-act" data-skm-dup="${escAttr(it.id)}" title="复制一条">⧉</button>
                  <button type="button" class="skm-sub-act del" data-skm-del="${escAttr(it.id)}" title="删除">✕</button>
                </div>
              </div>
            `;
          }).join('') : `
            <div class="skm-sub-empty">
              <span>暂无描述条目，点击下方按钮添加</span>
            </div>
          `}
        </div>
        <div class="skm-sub-add-row">
          <button type="button" id="skm-btn-add-sub" class="skm-add-line-btn">＋ 添加一条描述</button>
        </div>
      `;

      const listEl = document.getElementById('skm-sub-list');
      listEl.querySelectorAll('.skm-sub-ta').forEach((ta) => {
        skmAutoSizeTa(ta);
        ta.onfocus = () => {
          setSpotlight('subtitle');
          ta.closest('.skm-sub-item')?.classList.add('is-active');
        };
        ta.onblur = () => {
          ta.closest('.skm-sub-item')?.classList.remove('is-active');
          setSpotlight(null);
        };
        ta.oninput = () => {
          const it = skmSubItems.find((x) => x.id === ta.dataset.skmTa);
          if (!it) return;
          it.text = ta.value.replace(/\r?\n/g, ' ');
          if (ta.value !== it.text) ta.value = it.text;
          skmAutoSizeTa(ta);
          skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
          markSkillDirty();
          syncPreviewHeader();
        };
        ta.onkeydown = (ke) => {
          if (ke.isComposing) return;
          const idx = skmSubItems.findIndex((x) => x.id === ta.dataset.skmTa);
          if (ke.key === 'Enter' && !ke.shiftKey) {
            ke.preventDefault();
            const cur = skmSubItems[idx];
            const nid = smUid('sub');
            skmSubItems.splice(idx + 1, 0, { id: nid, prefix: cur ? cur.prefix : '- ', text: '' });
            sknSfx.tick();
            renderSubEditor(nid);
          } else if (ke.key === 'Backspace' && ta.value === '' && skmSubItems.length > 1) {
            ke.preventDefault();
            const prev = skmSubItems[Math.max(0, idx - 1)];
            skmSubItems.splice(idx, 1);
            skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
            markSkillDirty();
            sknSfx.cut();
            syncPreviewHeader('subtitle');
            renderSubEditor(prev?.id || null, true);
          }
        };
      });

      listEl.querySelectorAll('[data-skm-pfx]').forEach((btn) => {
        btn.onclick = () => {
          const it = skmSubItems.find((x) => x.id === btn.dataset.skmPfx);
          if (!it) return;
          it.prefix = skmPrefixMeta(it.prefix).next;
          skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
          markSkillDirty();
          sknSfx.tick();
          syncPreviewHeader('subtitle');
          renderSubEditor(it.id, true);
        };
      });

      listEl.querySelectorAll('[data-skm-dup]').forEach((btn) => {
        btn.onclick = () => {
          const idx = skmSubItems.findIndex((x) => x.id === btn.dataset.skmDup);
          if (idx < 0) return;
          const src = skmSubItems[idx];
          const nid = smUid('sub');
          skmSubItems.splice(idx + 1, 0, { id: nid, prefix: src.prefix, text: src.text });
          skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
          markSkillDirty();
          sknSfx.tick();
          syncPreviewHeader('subtitle');
          renderSubEditor(nid, true);
        };
      });

      listEl.querySelectorAll('[data-skm-del]').forEach((btn) => {
        btn.onclick = () => {
          const idx = skmSubItems.findIndex((x) => x.id === btn.dataset.skmDel);
          if (idx < 0) return;
          skmSubItems.splice(idx, 1);
          skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
          markSkillDirty();
          sknSfx.cut();
          syncPreviewHeader('subtitle');
          renderSubEditor();
        };
      });

      /* Smooth spring pointer drag-to-reorder for description cards */
      listEl.querySelectorAll('[data-skm-drag]').forEach((handle) => {
        handle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const rows = Array.from(listEl.querySelectorAll('.skm-sub-item'));
          const dragIdx = rows.findIndex((r) => r.dataset.skmItem === handle.dataset.skmDrag);
          if (dragIdx < 0 || rows.length <= 1) return;

          const dragRow = rows[dragIdx];
          const rects = rows.map((r) => r.getBoundingClientRect());
          const origMids = rects.map((rc) => rc.top + rc.height / 2);
          const firstTop = rects[0].top;
          const lastBottom = rects[rects.length - 1].bottom;
          const dragRect = rects[dragIdx];
          const slotShift = dragRow.offsetHeight + 6;
          const startY = e.clientY;
          let targetIdx = dragIdx;

          listEl.classList.add('is-reordering');
          dragRow.classList.add('is-dragging');
          setSpotlight('subtitle');

          const onMove = (ev) => {
            const rawDy = ev.clientY - startY;
            const clamped = Math.max(firstTop - dragRect.top - 12, Math.min(lastBottom - dragRect.bottom + 12, rawDy));
            dragRow.style.transform = `translateY(${clamped.toFixed(1)}px) scale(1.015)`;

            let nextIdx = dragIdx;
            if (ev.clientY > startY) {
              for (let i = dragIdx + 1; i < rows.length; i++) {
                if (ev.clientY >= origMids[i]) nextIdx = i;
              }
            } else if (ev.clientY < startY) {
              for (let i = dragIdx - 1; i >= 0; i--) {
                if (ev.clientY <= origMids[i]) nextIdx = i;
              }
            }

            if (nextIdx !== targetIdx) {
              targetIdx = nextIdx;
              sknSfx.tick();
              rows.forEach((r, i) => {
                if (i === dragIdx) return;
                if (dragIdx < targetIdx && i > dragIdx && i <= targetIdx) {
                  r.style.transform = `translateY(${(-slotShift).toFixed(1)}px)`;
                } else if (dragIdx > targetIdx && i >= targetIdx && i < dragIdx) {
                  r.style.transform = `translateY(${slotShift.toFixed(1)}px)`;
                } else {
                  r.style.transform = '';
                }
              });
            }
          };

          const finish = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);
            listEl.classList.remove('is-reordering');
            dragRow.classList.remove('is-dragging');
            rows.forEach((r) => { r.style.transform = ''; });
            setSpotlight(null);

            if (targetIdx !== dragIdx) {
              const [moved] = skmSubItems.splice(dragIdx, 1);
              skmSubItems.splice(targetIdx, 0, moved);
              skillDraft.subtitle = skmSerializeSubtitleItems(skmSubItems);
              markSkillDirty();
              sknSfx.link();
              syncPreviewHeader('subtitle');
              renderSubEditor();
            }
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', finish);
          window.addEventListener('pointercancel', finish);
        });
      });

      document.getElementById('skm-btn-add-sub').onclick = () => {
        const lastPfx = skmSubItems.length ? skmSubItems[skmSubItems.length - 1].prefix : '- ';
        const nid = smUid('sub');
        skmSubItems.push({ id: nid, prefix: lastPfx, text: '' });
        sknSfx.tick();
        renderSubEditor(nid);
      };

      if (focusId) {
        const targetTa = listEl.querySelector(`[data-skm-ta="${focusId}"]`);
        if (targetTa) {
          targetTa.focus();
          if (caretAtEnd) targetTa.setSelectionRange(targetTa.value.length, targetTa.value.length);
        }
      }
    };

    wrap.querySelectorAll('[data-skm-dmode]').forEach((btn) => {
      btn.onclick = () => {
        const nextMode = btn.dataset.skmDmode;
        if (nextMode === skmDescMode) return;
        skmDescMode = nextMode;
        if (skmDescMode === 'cards') {
          skmSubItems = skmParseSubtitleToItems(skillDraft.subtitle || '');
        }
        wrap.querySelectorAll('[data-skm-dmode]').forEach((b) => b.classList.toggle('is-act', b.dataset.skmDmode === skmDescMode));
        sknSfx.tick();
        renderSubEditor();
      };
    });

    /* --- Wire Preview Width Switcher & Back to Canvas --- */
    wrap.querySelectorAll('[data-skm-width]').forEach((btn) => {
      btn.onclick = () => {
        skmPreviewWidth = btn.dataset.skmWidth;
        wrap.querySelectorAll('[data-skm-width]').forEach((b) => b.classList.toggle('is-act', b.dataset.skmWidth === skmPreviewWidth));
        const frame = document.getElementById('skm-preview-frame');
        if (frame) frame.classList.toggle('is-narrow', skmPreviewWidth === 'narrow');
        sknSfx.tick();
      };
    });

    document.getElementById('skn-back-canvas').onclick = () => {
      hideStudioSkillTooltip(true);
      skillModalTab = 'skills';
      renderSkillModalBody(false);
      requestAnimationFrame(() => sknEnsureLayoutAndFrame());
    };

    renderSubEditor();
    syncPreviewHeader();
  }

  function renderSkillModalBody(preserveScroll = false) {
    const wrap = document.getElementById('skill-modal-body');
    if (!wrap || !skillDraft) return;

    document.querySelectorAll('[data-sk-mtab]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.skMtab === skillModalTab);
    });

    if (skillModalTab === 'preview') {
      renderSkillHeaderStudioTab(wrap);
      return;
    }

    if (skillModalTab === 'assets') {
      const doc = getDoc();
      const articleAssets = getArticleSkillAssets(doc);
      wrap.innerHTML = `
        <div class="sk-meta-view" style="padding:18px 24px;">
          <div style="max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:16px;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 15px;border-radius:12px;background:rgba(255,255,255,0.025);border:1px solid rgba(167,139,250,0.18);">
              <div>
                <div style="font-size:12.5px;font-weight:600;color:#fff;">当前文章图片库 <span class="mono" style="color:#7dd3fc;">${escHtml(doc?.imgFolder || 'src/content/_Images_About')}</span></div>
                <div class="text-muted" style="font-size:11px;margin-top:2px;">图库中的所有 SVG / PNG 均可在节点画布中点击「＋ 图标」或按 N 面板引用、改名与自由染色</div>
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

    if (preserveScroll && document.getElementById('skn-root')) {
      sknRefreshCanvasAll();
      return;
    }

    wrap.innerHTML = `
      <div class="skn-root" id="skn-root">
        <div class="skn-viewport" id="skn-viewport">
          <div class="skn-grid-bg" id="skn-grid-bg"></div>
          <div class="skn-world" id="skn-world">
            <svg class="skn-wires-svg" id="skn-wires-svg"></svg>
          </div>
        </div>

        <svg class="skn-overlay-svg" id="skn-overlay-svg"></svg>
        <canvas class="skn-fx-canvas" id="skn-fx-canvas"></canvas>

        <div class="skn-top-hud">
          <div class="skn-hud-row">
            <div class="skn-skill-tabs" id="skn-skill-tabs"></div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="skn-btn" id="skn-btn-n" title="快捷键 N">⚙ 属性/图标/图谱设置 (N)</button>
              <button type="button" class="skn-btn ${sknSfxOn ? 'is-on' : ''}" id="skn-btn-sfx" title="开关合成音效">${sknSfxOn ? '🔊' : '🔇'}</button>
            </div>
          </div>
          <div class="skn-hud-row">
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="skn-btn" id="skn-btn-add" title="快捷键 Shift+A">＋ 添加 (Shift+A)</button>
              <button type="button" class="skn-btn" id="skn-btn-pack" title="选中节点按 Ctrl+J 自动生成贴合分组框">▢ 入新组 (Ctrl+J)</button>
              <button type="button" class="skn-btn" id="skn-btn-layout" title="按实际节点高度自动分列整齐排布">⚡ 自动整理</button>
              <button type="button" class="skn-btn" id="skn-btn-frame" title="快捷键 Home">⊞ 居中</button>
            </div>
            <div class="skn-live-wrap">
              <span class="mono" id="skn-stats-txt" style="font-size:11px;color:rgba(216,196,255,0.68);white-space:nowrap;"></span>
              <div class="skn-live-track" id="skn-live-track" title="悬停任意段拖右边缘直接改百分比，点击聚焦节点">
                <div class="skn-live-inner" id="skn-live-inner"></div>
              </div>
              <span class="mono" id="skn-zoom-txt" style="font-size:11px;color:#c4b5fd;min-width:38px;text-align:right;">100%</span>
            </div>
          </div>
        </div>

        <div class="skn-add-menu" id="skn-add-menu">
          <div class="skn-add-head">ADD · SHIFT + A</div>
          <button type="button" class="skn-add-item" data-skn-add="earned"><span>● 已完成节点</span><span class="mono" style="color:#f472b6;font-size:10px;">Earned</span></button>
          <button type="button" class="skn-add-item" data-skn-add="locked"><span>◎ 未完成节点</span><span class="mono" style="color:#38bdf8;font-size:10px;">Locked</span></button>
          <button type="button" class="skn-add-item" data-skn-add="frame"><span>▢ 分组框 (包住选中节点)</span><span class="mono" style="color:#c4b5fd;font-size:10px;">Ctrl+J</span></button>
          <button type="button" class="skn-add-item" data-skn-add="sub"><span>· 为选中节点新增介绍</span><span class="mono" style="color:#34d399;font-size:10px;">Item</span></button>
        </div>

        <aside class="skn-n-panel" id="skn-n-panel">
          <div class="skn-n-head">
            <span id="skn-n-title">⚙ 属性与图标 (N)</span>
            <button type="button" class="skn-btn" id="skn-n-close" style="padding:2px 7px;">✕</button>
          </div>
          <div class="skn-n-scroll" id="skn-n-scroll"></div>
        </aside>

        <div class="skn-dock" id="skn-dock">
          <button type="button" class="skn-btn" data-skn-dock="grab">G 移动</button>
          <button type="button" class="skn-btn" data-skn-dock="extrude">E 生成对应节点</button>
          <button type="button" class="skn-btn" data-skn-dock="rename">F2 重命名</button>
          <button type="button" class="skn-btn" data-skn-dock="connect">F 连接</button>
          <button type="button" class="skn-btn" data-skn-dock="pack">Ctrl+J 入新组</button>
          <button type="button" class="skn-btn" data-skn-dock="unparent">Alt+P 脱离组</button>
          <button type="button" class="skn-btn" data-skn-dock="fold">H 折叠</button>
          <button type="button" class="skn-btn" data-skn-dock="dup">Shift+D 复制</button>
          <button type="button" class="skn-btn" data-skn-dock="n">N 图标</button>
          <button type="button" class="skn-btn" data-skn-dock="del" style="color:#fda4af;">X 删除</button>
        </div>

        <div class="skn-bottom-hud">
          <div class="skn-status-pill">
            <span><span class="skn-kbd">中键</span> / <span class="skn-kbd">Space</span> 平移</span>
            <span><span class="skn-kbd">滚轮</span> 缩放</span>
            <span><span class="skn-kbd">Shift+A</span> 添加</span>
            <span><span class="skn-kbd">G</span> 移动</span>
            <span><span class="skn-kbd">E</span> / <span class="skn-kbd">拖口放空白</span> 生成对应节点</span>
            <span><span class="skn-kbd">Ctrl+J</span> 入组</span>
            <span><span class="skn-kbd">Alt+P</span> 脱离组</span>
            <span><span class="skn-kbd">F2</span> 改名</span>
            <span><span class="skn-kbd">Ctrl+右键划过</span> 切线刀</span>
            <span><span class="skn-kbd">X</span> 删除</span>
          </div>
          <div class="skn-status-pill mono" id="skn-mode-ind" style="color:#a7f3d0;">READY</div>
        </div>
      </div>
    `;

    const vp = document.getElementById('skn-viewport');
    const gridBgEl = document.getElementById('skn-grid-bg');
    const worldEl = document.getElementById('skn-world');
    const overlaySvg = document.getElementById('skn-overlay-svg');
    const rootEl = document.getElementById('skn-root');

    vp.addEventListener('contextmenu', (e) => e.preventDefault());
    vp.addEventListener('wheel', (e) => {
      e.preventDefault();
      const sk = sknGetActiveSkill();
      if (!sk) return;
      const r = vp.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const nextZ = Math.max(0.28, Math.min(2.1, sk.zoom * (e.deltaY < 0 ? 1.1 : 0.91)));
      sk.panX = mx - (mx - sk.panX) * (nextZ / sk.zoom);
      sk.panY = my - (my - sk.panY) * (nextZ / sk.zoom);
      sk.zoom = nextZ;
      sknApplyTransform();
    }, { passive: false });

    vp.addEventListener('pointerdown', (e) => {
      sknCloseAddMenu();
      const sk = sknGetActiveSkill();
      if (!sk) return;

      if (e.button === 1 || (e.button === 0 && (sknSpaceDown || e.altKey))) {
        e.preventDefault();
        vp.classList.add('is-panning');
        const sx = e.clientX, sy = e.clientY, ox = sk.panX, oy = sk.panY;
        const onMove = (ev) => { sk.panX = ox + ev.clientX - sx; sk.panY = oy + ev.clientY - sy; sknApplyTransform(); };
        const onUp = () => { vp.classList.remove('is-panning'); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return;
      }

      if (e.button === 2 && e.ctrlKey) {
        e.preventDefault();
        vp.classList.add('is-cutting');
        const ind = document.getElementById('skn-mode-ind');
        if (ind) ind.textContent = 'KNIFE CUT';
        const rr = rootEl.getBoundingClientRect();
        const pts = [{ x: e.clientX, y: e.clientY }];
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', '#fb7185');
        line.setAttribute('stroke-width', '2.5');
        line.setAttribute('stroke-dasharray', '5 4');
        overlaySvg.appendChild(line);

        const onMove = (ev) => {
          pts.push({ x: ev.clientX, y: ev.clientY });
          line.setAttribute('points', pts.map((p) => `${p.x - rr.left},${p.y - rr.top}`).join(' '));
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          vp.classList.remove('is-cutting');
          if (ind) ind.textContent = 'READY';
          line.remove();
          let cutAny = false;
          for (let i = 1; i < pts.length; i++) {
            const a = sknScreenToWorld(pts[i - 1].x, pts[i - 1].y);
            const b = sknScreenToWorld(pts[i].x, pts[i].y);
            sknRenderedWires.forEach((w) => {
              for (let s = 0; s < 14; s++) {
                const t1 = s / 14, t2 = (s + 1) / 14;
                if (sknSegIntersect(a.x, a.y, b.x, b.y, sknBezPt(t1, w.p1.x, w.c.cx1, w.c.cx2, w.p2.x), sknBezPt(t1, w.p1.y, w.c.cy1, w.c.cy2, w.p2.y), sknBezPt(t2, w.p1.x, w.c.cx1, w.c.cx2, w.p2.x), sknBezPt(t2, w.p1.y, w.c.cy1, w.c.cy2, w.p2.y))) {
                  if (w.kind === 'main' && w.lNode.bindTo) { w.lNode.bindTo = ''; cutAny = true; markSkillDirty(); }
                  else if (w.kind === 'sub') { sk.subLinks = (sk.subLinks || []).filter((sl) => sl.id !== w.subLinkId); cutAny = true; }
                  sknSpark(pts[i].x, pts[i].y, '#fb7185', 14);
                  break;
                }
              }
            });
          }
          if (cutAny) { sknSfx.cut(); showToast('✂ 已切断连接'); sknRefreshCanvasAll(); }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return;
      }

      if (e.button === 0 && (e.target === vp || e.target === gridBgEl || e.target === worldEl)) {
        sknStartMarqueeOrSelectFrame(e, null);
      }
    });

    document.getElementById('skn-btn-add').onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      sknOpenAddMenu(r.left, r.bottom + 8);
    };
    document.getElementById('skn-btn-pack').onclick = () => sknPackSelectedIntoFrame();
    document.getElementById('skn-btn-layout').onclick = () => {
      const sk = sknGetActiveSkill();
      if (sk) sknAutoLayoutSkill(sk, true);
    };
    document.getElementById('skn-btn-frame').onclick = () => { sknSfx.tick(); sknFrameAll(false); };
    document.getElementById('skn-btn-n').onclick = () => { sknNOpen = !sknNOpen; sknRenderNPanel(); };
    document.getElementById('skn-n-close').onclick = () => { sknNOpen = false; sknRenderNPanel(); };
    document.getElementById('skn-btn-sfx').onclick = (e) => {
      sknSfxOn = !sknSfxOn;
      e.currentTarget.classList.toggle('is-on', sknSfxOn);
      e.currentTarget.textContent = sknSfxOn ? '🔊' : '🔇';
    };

    wrap.querySelectorAll('[data-skn-add]').forEach((btn) => {
      btn.onclick = () => {
        const sk = sknGetActiveSkill();
        if (!sk) return;
        const type = btn.dataset.sknAdd;
        const wp = sknScreenToWorld(sknMouseClient.x, sknMouseClient.y);
        sknCloseAddMenu();
        if (type === 'earned' || type === 'locked') {
          const id = smUid('seg');
          const items = [{ id: smUid('si'), text: '新介绍项' }];
          sk.segments.push({
            id,
            locked: type === 'locked',
            delta: type === 'locked' ? 10 : 0,
            bindTo: '',
            tag: type === 'locked' ? '待解锁' : '',
            x: wp.x - 130,
            y: wp.y - 36,
            folded: false,
            frameId: null,
            title: type === 'locked' ? '新未完成节点' : '新已完成节点',
            desc: '· 新介绍项',
            items,
            color: '',
            stack: [],
          });
          sknSelectedFrames.clear();
          sknSelectedNodes = new Set([id]);
          skSelectedSegId = id;
          markSkillDirty();
          sknSfx.link();
          sknRefreshCanvasAll();
          sknStartGrab();
        } else if (type === 'frame') {
          sknPackSelectedIntoFrame();
        } else if (type === 'sub') {
          const first = sk.segments.find((n) => sknSelectedNodes.has(n.id));
          if (!first) { showToast('请先选中一个节点'); return; }
          if (!Array.isArray(first.items)) first.items = sknDescToItems(first.desc);
          const sid = smUid('si');
          first.items.push({ id: sid, text: '' });
          sknSyncSegDescFromItems(first);
          markSkillDirty();
          sknSfx.tick();
          sknRenderWorld();
          const inp = document.getElementById('skn-world')?.querySelector(`[data-skn-subedit="${sid}"]`);
          if (inp) inp.focus();
        }
      };
    });

    wrap.querySelectorAll('[data-skn-dock]').forEach((b) => {
      b.onclick = () => {
        const sk = sknGetActiveSkill();
        if (!sk) return;
        const a = b.dataset.sknDock;
        if (a === 'grab') sknStartGrab();
        else if (a === 'extrude') {
          const src = sk.segments.find((n) => sknSelectedNodes.has(n.id));
          if (src) sknSpawnPairedOppositeNode(src);
          else showToast('请先选中一个节点');
        }
        else if (a === 'rename') sknBeginInlineRenameActive();
        else if (a === 'connect') sknConnectSelectedNodes();
        else if (a === 'pack') sknPackSelectedIntoFrame();
        else if (a === 'unparent') sknUnparentSelectedNodes();
        else if (a === 'fold') {
          sk.segments.filter((n) => sknSelectedNodes.has(n.id)).forEach((n) => { n.folded = !n.folded; });
          sknRenderWorld();
        }
        else if (a === 'dup') sknDuplicateSelected();
        else if (a === 'n') { sknNOpen = !sknNOpen; sknRenderNPanel(); }
        else if (a === 'del') sknDeleteSelected();
      };
    });

    sknRefreshCanvasAll();
  }

  function confirmSkillModal() {
    if (!skillDraft || !skillDraft.skills || !skillDraft.skills.length) {
      showToast('请至少保留一项能力条目');
      return;
    }
    skillDraft.skills.forEach((sk) => {
      (sk.segments || []).forEach((seg) => {
        if (Array.isArray(seg.items)) sknSyncSegDescFromItems(seg);
      });
    });
    sknSaveDraftLayout(skillDraft);

    const cleanData = {
      title: skillDraft.title || '个人能力成长档案',
      badge: skillDraft.badge || 'SKILL MATRIX',
      subtitle: skillDraft.subtitle || '',
      skills: skillDraft.skills.map((sk) => ({
        id: sk.id,
        name: sk.name,
        color: sk.color,
        label: sk.label,
        segments: (sk.segments || []).map((seg) => ({
          id: seg.id,
          delta: seg.delta,
          locked: Boolean(seg.locked),
          tag: seg.tag || '',
          bindTo: seg.bindTo || '',
          title: seg.title || '',
          desc: seg.desc || '',
          color: seg.color || '',
          stack: JSON.parse(JSON.stringify(seg.stack || [])),
        })),
      })),
    };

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
