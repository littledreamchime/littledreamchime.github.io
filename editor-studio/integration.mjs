import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CONTENT_ROOT = path.join(PROJECT_ROOT, 'src', 'content');

const PREFERRED_BLOG_ORDER = ['WebApp', 'Artworks', 'Games', 'Graphics', 'Media', 'Tools'];

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isInsideDir(targetPath, baseDir) {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function sanitizeSegment(seg) {
  return String(seg || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '');
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, maxBytes = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

/* =========================================================
   YAML Frontmatter & --Language-- Parser / Serializer
   (Lossless with Astro schemas + preserves unknown custom keys)
========================================================= */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toIsoDate(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toAstroDate(iso) {
  if (!iso) return '';
  const s = String(iso).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const monthName = MONTHS[Number(m[2]) - 1];
  if (!monthName) return s;
  return `${monthName} ${m[3]} ${m[1]}`;
}

function unquoteYaml(val) {
  const t = val.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1).replace(/''/g, "'").replace(/\\"/g, '"');
  }
  return t;
}

function quoteYaml(val) {
  const s = String(val ?? '');
  return `'${s.replace(/'/g, "''")}'`;
}

function parseFrontmatterAndBody(rawText) {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) {
    return { fm: {}, extraFm: {}, body: normalized };
  }
  const fmBlock = m[1];
  const body = m[2] || '';
  const all = {};
  for (const line of fmBlock.split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    all[kv[1]] = unquoteYaml(kv[2]);
  }
  const knownKeys = new Set([
    'title',
    'description',
    'pubDate',
    'date',
    'updatedDate',
    'heroImage',
    'detailImage',
    'color',
    'size',
  ]);
  const extraFm = {};
  for (const [k, v] of Object.entries(all)) {
    if (!knownKeys.has(k)) extraFm[k] = v;
  }
  const fm = {
    title: all.title ?? '',
    description: all.description,
    pubDate: toIsoDate(all.pubDate || all.date || ''),
    updatedDate: all.updatedDate ? toIsoDate(all.updatedDate) : '',
    heroImage: all.heroImage ?? '',
    detailImage: all.detailImage ?? '',
    color: all.color ?? '',
    size: all.size ?? '',
  };
  return { fm, extraFm, body };
}

function parseLanguageSections(body) {
  const markerRe = /^[ \t]*--Language--\s+(.+?)\s+--Language--[ \t]*$/gm;
  const matches = [...body.matchAll(markerRe)];
  if (matches.length === 0) {
    return [{ name: 'Default', body: body.trim(), isSingleDefault: true }];
  }
  const sections = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    sections.push({
      name: matches[i][1].trim(),
      body: body.slice(start, end).trim(),
    });
  }
  return sections;
}

function serializeDocMarkdown(doc) {
  const fm = doc.frontmatter || {};
  const extra = doc.extraFrontmatter || {};
  const lines = ['---'];
  if (fm.title !== undefined) lines.push(`title: ${quoteYaml(fm.title)}`);
  if (doc.collection !== 'about' && fm.description !== undefined) {
    lines.push(`description: ${quoteYaml(fm.description)}`);
  }
  if (fm.pubDate) {
    if (doc.collection === 'about') lines.push(`date: ${toIsoDate(fm.pubDate)}`);
    else lines.push(`pubDate: ${quoteYaml(toAstroDate(fm.pubDate))}`);
  }
  if (doc.collection !== 'about' && fm.updatedDate) {
    lines.push(`updatedDate: ${quoteYaml(toAstroDate(fm.updatedDate))}`);
  }
  if (doc.collection !== 'about' && fm.heroImage) {
    lines.push(`heroImage: ${quoteYaml(fm.heroImage)}`);
  }
  if (doc.collection === 'blog' && fm.detailImage) {
    lines.push(`detailImage: ${quoteYaml(fm.detailImage)}`);
  }
  if (doc.collection === 'blog' && fm.color) {
    lines.push(`color: ${quoteYaml(fm.color)}`);
  }
  if (doc.collection === 'blog' && fm.size) {
    lines.push(`size: ${quoteYaml(fm.size)}`);
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== '') lines.push(`${k}: ${quoteYaml(v)}`);
  }
  lines.push('---', '');

  const langs = Array.isArray(doc.languages) && doc.languages.length
    ? doc.languages
    : [{ name: 'English', body: '' }];

  if (langs.length === 1 && langs[0].isSingleDefault && langs[0].name === 'Default') {
    lines.push((langs[0].body || '').trim());
  } else {
    langs.forEach((l, idx) => {
      lines.push(`--Language-- ${l.name} --Language--`, '');
      lines.push((l.body || '').trim());
      if (idx < langs.length - 1) lines.push('');
    });
  }
  return lines.join('\n') + '\n';
}

function serializeFolderConfigMarkdown(kind, cfg, extra = {}) {
  const lines = ['---'];
  lines.push(`title: ${quoteYaml(cfg.title || '')}`);
  lines.push(`description: ${quoteYaml(cfg.description || '')}`);
  if (cfg.pubDate) lines.push(`pubDate: ${quoteYaml(toAstroDate(cfg.pubDate))}`);
  if (cfg.heroImage) lines.push(`heroImage: ${quoteYaml(cfg.heroImage)}`);
  if (kind === 'blog' && cfg.color) lines.push(`color: ${quoteYaml(cfg.color)}`);
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== '') lines.push(`${k}: ${quoteYaml(v)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

/* =========================================================
   Repository Content Scanner
========================================================= */
function walkAssets(dir, relPrefix, out) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = `${relPrefix}/${ent.name}`;
    if (ent.isDirectory()) {
      walkAssets(full, rel, out);
    } else if (/\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.test(ent.name)) {
      const stat = fs.statSync(full);
      out[rel] = { path: rel, size: stat.size, mtime: stat.mtimeMs };
    }
  }
}

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

async function getGitConfigValue(key) {
  try {
    const { stdout } = await execFileAsync('git', ['config', '--get', key], {
      cwd: PROJECT_ROOT,
      windowsHide: true,
    });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function findWindowsExe(exeName, fallbackDirs = []) {
  if (process.platform !== 'win32') return '';
  try {
    const { stdout } = await execFileAsync('where.exe', [exeName], { windowsHide: true });
    const first = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && fs.existsSync(l));
    if (first) return first;
  } catch {}

  for (const dir of fallbackDirs) {
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

const TORTOISE_FALLBACK_DIRS = [
  'C:\\Program Files\\TortoiseGit\\bin',
  'C:\\Program Files (x86)\\TortoiseGit\\bin',
  'D:\\Program Files\\TortoiseGit\\bin',
  'D:\\Work\\TortoiseGit\\bin',
];

async function getGitPublishMeta() {
  let branch = '';
  try {
    const { stdout } = await execFileAsync('git', ['symbolic-ref', '--short', 'HEAD'], {
      cwd: PROJECT_ROOT,
      windowsHide: true,
    });
    branch = stdout.trim();
  } catch {}

  let remote = branch ? await getGitConfigValue(`branch.${branch}.remote`) : '';
  if (!remote) {
    try {
      const { stdout } = await execFileAsync('git', ['remote'], {
        cwd: PROJECT_ROOT,
        windowsHide: true,
      });
      const remotes = stdout
        .split(/\r?\n/)
        .map((r) => r.trim())
        .filter(Boolean);
      remote = remotes.includes('origin') ? 'origin' : remotes[0] || '';
    } catch {}
  }

  let puttyKeyFile = remote ? await getGitConfigValue(`remote.${remote}.puttykeyfile`) : '';
  if (!puttyKeyFile) {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['config', '--get-regexp', '^remote\\..*\\.puttykeyfile$'],
        { cwd: PROJECT_ROOT, windowsHide: true }
      );
      const line = stdout.split(/\r?\n/).find(Boolean);
      if (line) {
        const spaceIdx = line.indexOf(' ');
        if (spaceIdx > 0) puttyKeyFile = line.slice(spaceIdx + 1).trim();
      }
    } catch {}
  }

  const [tortoisePlink, tortoiseProc] = await Promise.all([
    findWindowsExe('TortoiseGitPlink.exe', TORTOISE_FALLBACK_DIRS),
    findWindowsExe('TortoiseGitProc.exe', TORTOISE_FALLBACK_DIRS),
  ]);

  const puttyKeyExists = Boolean(puttyKeyFile && fs.existsSync(puttyKeyFile));
  const pushChannel = tortoisePlink && puttyKeyFile ? 'tortoise-plink' : 'git-default';

  return {
    branch,
    remote,
    puttyKeyFile,
    puttyKeyExists,
    tortoisePlink,
    tortoiseProc,
    pushChannel,
  };
}

function launchDetachedProcess(exePath, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function getGitChanges() {
  try {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain', '-uall'], {
      cwd: PROJECT_ROOT,
      windowsHide: true,
    });
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const code = line.slice(0, 2).trim() || 'M';
        let filePath = line.slice(3).trim();
        if (filePath.startsWith('"') && filePath.endsWith('"')) {
          filePath = filePath.slice(1, -1);
        }
        return {
          status: code === '??' ? 'A' : code[0] || 'M',
          path: filePath,
        };
      });
  } catch {
    return [];
  }
}

async function readWorkspaceState() {
  const blogFolders = [];
  const devlogZones = [];
  const docs = [];
  const assets = {};

  // 1. Scan all assets
  walkAssets(path.join(CONTENT_ROOT, 'blog', '_images'), 'src/content/blog/_images', assets);
  walkAssets(path.join(CONTENT_ROOT, 'devlog', '_images'), 'src/content/devlog/_images', assets);
  walkAssets(path.join(CONTENT_ROOT, '_Images_About'), 'src/content/_Images_About', assets);

  // 2. Scan Blog folders (6 standard + any future folders)
  const blogRoot = path.join(CONTENT_ROOT, 'blog');
  if (fs.existsSync(blogRoot)) {
    const dirs = fs
      .readdirSync(blogRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => d.name)
      .sort((a, b) => {
        const ia = PREFERRED_BLOG_ORDER.indexOf(a);
        const ib = PREFERRED_BLOG_ORDER.indexOf(b);
        if (ia >= 0 && ib >= 0) return ia - ib;
        if (ia >= 0) return -1;
        if (ib >= 0) return 1;
        return a.localeCompare(b);
      });

    for (const folderId of dirs) {
      const folderPath = path.join(blogRoot, folderId);
      const cfgPath = path.join(folderPath, 'config.md');
      let config = { title: folderId, description: '', pubDate: '2026-05-15', color: '#A855F7', heroImage: '' };
      let extraConfig = {};
      if (fs.existsSync(cfgPath)) {
        const parsed = parseFrontmatterAndBody(fs.readFileSync(cfgPath, 'utf8'));
        config = {
          title: parsed.fm.title || folderId,
          description: parsed.fm.description || '',
          pubDate: parsed.fm.pubDate || '',
          color: parsed.fm.color || '#A855F7',
          heroImage: parsed.fm.heroImage || '',
        };
        extraConfig = parsed.extraFm;
      }
      blogFolders.push({ id: folderId, config, extraConfig });

      for (const ent of fs.readdirSync(folderPath, { withFileTypes: true })) {
        if (!ent.isFile() || !/\.mdx?$/i.test(ent.name) || ent.name.toLowerCase() === 'config.md') continue;
        const full = path.join(folderPath, ent.name);
        const slug = ent.name.replace(/\.mdx?$/i, '');
        const parsed = parseFrontmatterAndBody(fs.readFileSync(full, 'utf8'));
        const filepath = `src/content/blog/${folderId}/${ent.name}`;
        docs.push({
          id: `blog:${folderId}/${ent.name}`,
          collection: 'blog',
          folder: folderId,
          filename: ent.name,
          filepath,
          imgFolder: `src/content/blog/_images/${folderId}_${slug}`,
          iconFolder: 'src/content/blog/_images/Icon',
          relImgPrefix: `../_images/${folderId}_${slug}`,
          frontmatter: {
            title: parsed.fm.title || slug,
            description: parsed.fm.description ?? '',
            pubDate: parsed.fm.pubDate || '',
            updatedDate: parsed.fm.updatedDate || '',
            heroImage: parsed.fm.heroImage || '',
            detailImage: parsed.fm.detailImage || '',
            color: parsed.fm.color || config.color || '#A855F7',
            size: parsed.fm.size || '',
          },
          extraFrontmatter: parsed.extraFm,
          languages: parseLanguageSections(parsed.body),
          dirty: false,
        });
      }
    }
  }

  // 3. Scan Devlog zones
  const devlogRoot = path.join(CONTENT_ROOT, 'devlog');
  if (fs.existsSync(devlogRoot)) {
    const zones = fs
      .readdirSync(devlogRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));

    for (const zoneId of zones) {
      const zonePath = path.join(devlogRoot, zoneId);
      const cfgPath = path.join(zonePath, 'config.md');
      let config = { title: zoneId, description: '', pubDate: '', heroImage: '' };
      let extraConfig = {};
      if (fs.existsSync(cfgPath)) {
        const parsed = parseFrontmatterAndBody(fs.readFileSync(cfgPath, 'utf8'));
        config = {
          title: parsed.fm.title || zoneId,
          description: parsed.fm.description || '',
          pubDate: parsed.fm.pubDate || '',
          heroImage: parsed.fm.heroImage || '',
        };
        extraConfig = parsed.extraFm;
      }
      devlogZones.push({ id: zoneId, config, extraConfig });

      for (const ent of fs.readdirSync(zonePath, { withFileTypes: true })) {
        if (!ent.isFile() || !/\.mdx?$/i.test(ent.name) || ent.name.toLowerCase() === 'config.md') continue;
        const full = path.join(zonePath, ent.name);
        const slug = ent.name.replace(/\.mdx?$/i, '');
        const parsed = parseFrontmatterAndBody(fs.readFileSync(full, 'utf8'));
        const filepath = `src/content/devlog/${zoneId}/${ent.name}`;
        docs.push({
          id: `devlog:${zoneId}/${ent.name}`,
          collection: 'devlog',
          folder: zoneId,
          filename: ent.name,
          filepath,
          imgFolder: `src/content/devlog/_images/${zoneId}`,
          iconFolder: `src/content/devlog/_images/${zoneId}/Icon`,
          relImgPrefix: `../_images/${zoneId}`,
          frontmatter: {
            title: parsed.fm.title || slug,
            description: parsed.fm.description ?? '',
            pubDate: parsed.fm.pubDate || '',
            updatedDate: parsed.fm.updatedDate || '',
            heroImage: parsed.fm.heroImage || '',
          },
          extraFrontmatter: parsed.extraFm,
          languages: parseLanguageSections(parsed.body),
          dirty: false,
        });
      }
    }
  }

  // 4. Standalone about.md
  const aboutPath = path.join(CONTENT_ROOT, 'about.md');
  if (fs.existsSync(aboutPath)) {
    const parsed = parseFrontmatterAndBody(fs.readFileSync(aboutPath, 'utf8'));
    docs.push({
      id: 'about:about.md',
      collection: 'about',
      folder: 'Root',
      filename: 'about.md',
      filepath: 'src/content/about.md',
      imgFolder: 'src/content/_Images_About',
      iconFolder: 'src/content/_Images_About',
      relImgPrefix: './_Images_About',
      frontmatter: {
        title: parsed.fm.title || 'About',
        pubDate: parsed.fm.pubDate || '',
      },
      extraFrontmatter: parsed.extraFm,
      languages: parseLanguageSections(parsed.body),
      dirty: false,
    });
  }

  const skillIcons = [];
  const skillIconsDir = path.join(PROJECT_ROOT, 'public', 'skill-icons');
  if (fs.existsSync(skillIconsDir)) {
    for (const ent of fs.readdirSync(skillIconsDir, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.(svg|png|webp|jpg|jpeg|gif|avif)$/i.test(ent.name)) continue;
      skillIcons.push({
        filename: ent.name,
        src: `/skill-icons/${ent.name}`,
      });
    }
    skillIcons.sort((a, b) => a.filename.localeCompare(b.filename));
  }

  const [gitChanges, gitMeta] = await Promise.all([getGitChanges(), getGitPublishMeta()]);
  return { blogFolders, devlogZones, docs, assets, skillIcons, gitChanges, gitMeta };
}

function isLocalhostRequest(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]')
  );
}

/* =========================================================
   Astro Dev-Only Integration
   - Runs ONLY during `astro dev` (`astro:server:setup`)
   - NEVER emits `/editor` into `dist/` during `astro build`
   - Production site (`littledreamchime.github.io/editor`) returns 404!
========================================================= */
export function dreamchimeEditorIntegration() {
  return {
    name: 'dreamchime-local-editor',
    hooks: {
      'astro:server:setup': ({ server, logger }) => {
        logger.info('Dreamchime Studio enabled (dev-only): http://localhost:4321/editor');

        server.middlewares.use(async (req, res, next) => {
          const urlObj = new URL(req.url || '/', 'http://localhost');
          const pathname = urlObj.pathname;

          // Strictly handle ONLY /editor* and /__editor_api/*; never touch the main blog site!
          const isEditorStatic =
            pathname === '/editor' ||
            pathname === '/editor/' ||
            pathname === '/editor/studio.css' ||
            pathname === '/editor/app.js';
          const isEditorApi = pathname.startsWith('/__editor_api/');

          if (!isEditorStatic && !isEditorApi) {
            return next();
          }

          if (!isLocalhostRequest(req)) {
            res.statusCode = 403;
            res.end('Dreamchime Studio is localhost-only.');
            return;
          }

          try {
            // --- Serve Local Self-Contained Editor UI (Zero External CDN!) ---
            if (req.method === 'GET' && (pathname === '/editor' || pathname === '/editor/')) {
              const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(html);
              return;
            }
            if (req.method === 'GET' && pathname === '/editor/studio.css') {
              const css = fs.readFileSync(path.join(__dirname, 'studio.css'), 'utf8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/css; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(css);
              return;
            }
            if (req.method === 'GET' && pathname === '/editor/app.js') {
              const js = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(js);
              return;
            }

            // --- GET /__editor_api/state ---
            if (req.method === 'GET' && pathname === '/__editor_api/state') {
              const state = await readWorkspaceState();
              return sendJson(res, 200, state);
            }

            // --- GET /__editor_api/asset?path=src/content/... ---
            if (req.method === 'GET' && pathname === '/__editor_api/asset') {
              const rel = urlObj.searchParams.get('path') || '';
              const full = path.resolve(PROJECT_ROOT, rel);
              if (!isInsideDir(full, CONTENT_ROOT) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
                res.statusCode = 404;
                res.end('Asset not found');
                return;
              }
              const ext = path.extname(full).toLowerCase();
              res.statusCode = 200;
              res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
              res.setHeader('Cache-Control', 'no-cache');
              fs.createReadStream(full).pipe(res);
              return;
            }

            // --- POST /__editor_api/save-doc ---
            if (req.method === 'POST' && pathname === '/__editor_api/save-doc') {
              const body = await readJsonBody(req);
              const doc = body.doc;
              if (!doc || !doc.filepath) return sendJson(res, 400, { error: 'Missing doc.filepath' });
              const full = path.resolve(PROJECT_ROOT, doc.filepath);
              if (!isInsideDir(full, CONTENT_ROOT) || !/\.mdx?$/i.test(full)) {
                return sendJson(res, 403, { error: 'Invalid target path' });
              }
              fs.mkdirSync(path.dirname(full), { recursive: true });
              const md = serializeDocMarkdown(doc);
              fs.writeFileSync(full, md, 'utf8');
              const gitChanges = await getGitChanges();
              return sendJson(res, 200, { ok: true, filepath: toPosix(path.relative(PROJECT_ROOT, full)), gitChanges });
            }

            // --- POST /__editor_api/create-doc ---
            if (req.method === 'POST' && pathname === '/__editor_api/create-doc') {
              const body = await readJsonBody(req);
              const collection = body.collection === 'devlog' ? 'devlog' : 'blog';
              const folder = sanitizeSegment(body.folder);
              const title = String(body.title || '').trim() || 'Untitled_Post';
              const slug = sanitizeSegment(title) || `Post_${Date.now()}`;
              if (!folder) return sendJson(res, 400, { error: 'Invalid folder' });

              const folderDir = path.join(CONTENT_ROOT, collection, folder);
              if (!isInsideDir(folderDir, CONTENT_ROOT)) return sendJson(res, 403, { error: 'Invalid folder path' });
              fs.mkdirSync(folderDir, { recursive: true });

              const filename = `${slug}.md`;
              const full = path.join(folderDir, filename);
              if (fs.existsSync(full)) return sendJson(res, 409, { error: `文件已存在：${filename}` });

              const imgFolder =
                collection === 'blog'
                  ? path.join(CONTENT_ROOT, 'blog', '_images', `${folder}_${slug}`)
                  : path.join(CONTENT_ROOT, 'devlog', '_images', folder);
              fs.mkdirSync(imgFolder, { recursive: true });
              if (collection === 'devlog') {
                fs.mkdirSync(path.join(imgFolder, 'Icon'), { recursive: true });
              }

              const today = new Date().toISOString().slice(0, 10);
              const docObj = {
                collection,
                folder,
                frontmatter:
                  collection === 'blog'
                    ? {
                        title,
                        description: body.description || 'New blog post',
                        pubDate: today,
                        updatedDate: '',
                        heroImage: body.heroImage || '../../../content/blog/_images/Icon/Blog.svg',
                        detailImage: '',
                        color: body.color || '#A855F7',
                        size: '1.0MB',
                      }
                    : {
                        title,
                        description: body.description || 'Development log',
                        pubDate: today,
                        updatedDate: '',
                        heroImage: body.heroImage || '',
                      },
                languages: [
                  { name: 'English', body: `## ${title}\n\nStart writing here...` },
                  { name: '中文', body: `## ${title}\n\n在这里开始写作，点击标题即可直接编辑 \`## \`！` },
                ],
              };
              fs.writeFileSync(full, serializeDocMarkdown(docObj), 'utf8');
              const state = await readWorkspaceState();
              return sendJson(res, 200, { ok: true, id: `${collection}:${folder}/${filename}`, state });
            }

            // --- POST /__editor_api/delete-doc ---
            if (req.method === 'POST' && pathname === '/__editor_api/delete-doc') {
              const body = await readJsonBody(req);
              const rel = String(body.filepath || '');
              const full = path.resolve(PROJECT_ROOT, rel);
              const baseName = path.basename(full).toLowerCase();
              const inBlog = isInsideDir(full, path.join(CONTENT_ROOT, 'blog'));
              const inDevlog = isInsideDir(full, path.join(CONTENT_ROOT, 'devlog'));
              if ((!inBlog && !inDevlog) || !/\.mdx?$/i.test(full) || baseName === 'config.md') {
                return sendJson(res, 403, { error: 'Cannot delete this file' });
              }
              if (fs.existsSync(full)) fs.unlinkSync(full);
              const state = await readWorkspaceState();
              return sendJson(res, 200, { ok: true, state });
            }

            // --- POST /__editor_api/save-folder-config ---
            if (req.method === 'POST' && pathname === '/__editor_api/save-folder-config') {
              const body = await readJsonBody(req);
              const kind = body.kind === 'devlog' ? 'devlog' : 'blog';
              const folderId = sanitizeSegment(body.folderId);
              if (!folderId) return sendJson(res, 400, { error: 'Invalid folderId' });
              const cfgPath = path.join(CONTENT_ROOT, kind, folderId, 'config.md');
              if (!isInsideDir(cfgPath, CONTENT_ROOT)) return sendJson(res, 403, { error: 'Invalid path' });
              fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
              const md = serializeFolderConfigMarkdown(kind, body.config || {}, body.extraConfig || {});
              fs.writeFileSync(cfgPath, md, 'utf8');
              const gitChanges = await getGitChanges();
              return sendJson(res, 200, { ok: true, gitChanges });
            }

            // --- POST /__editor_api/create-devzone ---
            if (req.method === 'POST' && pathname === '/__editor_api/create-devzone') {
              const body = await readJsonBody(req);
              const id = sanitizeSegment(body.id);
              if (!id || id.startsWith('_')) return sendJson(res, 400, { error: 'Invalid zone id' });
              const zoneDir = path.join(CONTENT_ROOT, 'devlog', id);
              if (!isInsideDir(zoneDir, path.join(CONTENT_ROOT, 'devlog'))) {
                return sendJson(res, 403, { error: 'Invalid path' });
              }
              if (fs.existsSync(zoneDir)) return sendJson(res, 409, { error: `开发区已存在：${id}` });
              fs.mkdirSync(zoneDir, { recursive: true });
              fs.mkdirSync(path.join(CONTENT_ROOT, 'devlog', '_images', id, 'Icon'), { recursive: true });

              const cfg = {
                title: String(body.title || id).trim() || id,
                description: String(body.description || 'New development project').trim(),
                pubDate: new Date().toISOString().slice(0, 10),
                heroImage: '',
              };
              fs.writeFileSync(path.join(zoneDir, 'config.md'), serializeFolderConfigMarkdown('devlog', cfg), 'utf8');
              const state = await readWorkspaceState();
              return sendJson(res, 200, { ok: true, id, state });
            }

            // --- POST /__editor_api/delete-devzone ---
            if (req.method === 'POST' && pathname === '/__editor_api/delete-devzone') {
              const body = await readJsonBody(req);
              const id = sanitizeSegment(body.id);
              if (!id || id.startsWith('_')) return sendJson(res, 400, { error: 'Invalid zone id' });
              const devlogBase = path.join(CONTENT_ROOT, 'devlog');
              const zoneDir = path.join(devlogBase, id);
              if (!isInsideDir(zoneDir, devlogBase) || zoneDir === devlogBase) {
                return sendJson(res, 403, { error: 'Invalid zone path' });
              }
              if (fs.existsSync(zoneDir)) {
                fs.rmSync(zoneDir, { recursive: true, force: true });
              }
              const state = await readWorkspaceState();
              return sendJson(res, 200, { ok: true, state });
            }

            // --- POST /__editor_api/upload-asset ---
            if (req.method === 'POST' && pathname === '/__editor_api/upload-asset') {
              const body = await readJsonBody(req);
              const targetDirRel = String(body.targetDir || '');
              const rawName = sanitizeSegment(body.filename || `paste_${Date.now()}.png`);
              const dataUrl = String(body.dataUrl || '');
              const fullDir = path.resolve(PROJECT_ROOT, targetDirRel);
              const allowedRoots = [
                path.join(CONTENT_ROOT, 'blog', '_images'),
                path.join(CONTENT_ROOT, 'devlog', '_images'),
                path.join(CONTENT_ROOT, '_Images_About'),
              ];
              if (!allowedRoots.some((r) => isInsideDir(fullDir, r))) {
                return sendJson(res, 403, { error: 'Upload target must be inside an _images directory' });
              }
              const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
              if (!m) return sendJson(res, 400, { error: 'Invalid base64 dataUrl' });

              fs.mkdirSync(fullDir, { recursive: true });
              // Avoid clobbering an existing file unless exact same name intended; auto-dedupe paste_ files
              let finalName = rawName;
              let fullFile = path.join(fullDir, finalName);
              if (fs.existsSync(fullFile) && /^(paste_|capture_)/i.test(finalName)) {
                const ext = path.extname(finalName);
                const stem = finalName.slice(0, -ext.length);
                let n = 2;
                while (fs.existsSync(path.join(fullDir, `${stem}_${n}${ext}`))) n++;
                finalName = `${stem}_${n}${ext}`;
                fullFile = path.join(fullDir, finalName);
              }
              const buf = Buffer.from(m[2], 'base64');
              fs.writeFileSync(fullFile, buf);

              const diskPath = toPosix(path.relative(PROJECT_ROOT, fullFile));
              const gitChanges = await getGitChanges();
              return sendJson(res, 200, {
                ok: true,
                filename: finalName,
                diskPath,
                size: buf.length,
                gitChanges,
              });
            }

            // --- POST /__editor_api/clean-unused-assets ---
            if (req.method === 'POST' && pathname === '/__editor_api/clean-unused-assets') {
              const body = await readJsonBody(req);
              const paths = Array.isArray(body.paths) ? body.paths : [];
              const allowedRoots = [
                path.join(CONTENT_ROOT, 'blog', '_images'),
                path.join(CONTENT_ROOT, 'devlog', '_images'),
                path.join(CONTENT_ROOT, '_Images_About'),
              ];
              let deleted = 0;
              for (const rel of paths) {
                const full = path.resolve(PROJECT_ROOT, String(rel || ''));
                if (allowedRoots.some((r) => isInsideDir(full, r)) && fs.existsSync(full) && fs.statSync(full).isFile()) {
                  fs.unlinkSync(full);
                  deleted++;
                }
              }
              const state = await readWorkspaceState();
              return sendJson(res, 200, { ok: true, deleted, state });
            }

            // --- POST /__editor_api/publish ---
            if (req.method === 'POST' && pathname === '/__editor_api/publish') {
              const body = await readJsonBody(req);
              const commitMsg = String(body.message || 'chore(content): update via Dreamchime Studio').trim();
              const mode =
                body.mode === 'tortoise-gui' || body.mode === 'push' || body.mode === 'commit'
                  ? body.mode
                  : body.push
                    ? 'push'
                    : 'commit';
              const logs = [];

              // 1. Git stage & commit (skip local astro build preflight)
              const changesBefore = await getGitChanges();
              if (changesBefore.length > 0) {
                try {
                  logs.push('▶ 正在暂存并提交变更 (git add & commit)...');
                  await execFileAsync('git', ['add', '-A'], { cwd: PROJECT_ROOT, windowsHide: true });
                  await execFileAsync('git', ['commit', '-m', commitMsg], { cwd: PROJECT_ROOT, windowsHide: true });
                  logs.push(`✓ 已提交：${commitMsg}`);
                } catch (commitErr) {
                  const detail = (commitErr.stderr || commitErr.stdout || commitErr.message || '').trim();
                  logs.push(`✕ Git 提交失败：${detail}`);
                  return sendJson(res, 500, { ok: false, logs, error: 'Commit failed' });
                }
              } else {
                logs.push('ℹ 工作区干净，无需新增提交');
                if (mode === 'commit') {
                  return sendJson(res, 200, { ok: true, logs, gitChanges: [] });
                }
              }

              // 2a. Silent push (auto-reuse TortoiseGitPlink + puttykeyfile when configured)
              if (mode === 'push') {
                const gitMeta = await getGitPublishMeta();
                const targetLabel = gitMeta.remote
                  ? gitMeta.branch
                    ? `${gitMeta.remote} (${gitMeta.branch})`
                    : gitMeta.remote
                  : '远端仓库';
                try {
                  let pushResult;
                  if (gitMeta.tortoisePlink && gitMeta.puttyKeyFile) {
                    if (!gitMeta.puttyKeyExists) {
                      logs.push(`⚠ 未找到私钥文件：${gitMeta.puttyKeyFile}，仍将尝试推送...`);
                    }
                    const sshCmd = `${shellSingleQuote(toPosix(gitMeta.tortoisePlink))} -i ${shellSingleQuote(gitMeta.puttyKeyFile)}`;
                    logs.push(`▶ 正在通过 TortoiseGitPlink (.ppk) 推送到 ${targetLabel}...`);
                    pushResult = await execFileAsync('git', ['-c', 'ssh.variant=plink', 'push'], {
                      cwd: PROJECT_ROOT,
                      windowsHide: true,
                      env: { ...process.env, GIT_SSH_COMMAND: sshCmd },
                    });
                  } else {
                    logs.push(`▶ 正在推送到 ${targetLabel}...`);
                    pushResult = await execFileAsync('git', ['push'], {
                      cwd: PROJECT_ROOT,
                      windowsHide: true,
                    });
                  }
                  const out = [pushResult.stdout, pushResult.stderr]
                    .map((s) => String(s || '').trim())
                    .filter(Boolean)
                    .join('\n');
                  if (out) logs.push(out);
                  logs.push('✓ 已成功推送到 GitHub！');
                } catch (pushErr) {
                  const detail = (pushErr.stderr || pushErr.stdout || pushErr.message || '').trim();
                  logs.push(`✕ Git 推送失败：${detail}`);
                  const gitChanges = await getGitChanges();
                  return sendJson(res, 500, { ok: false, logs, gitChanges, error: 'Push failed' });
                }
              }

              // 2b. Launch native TortoiseGit Push GUI dialog
              if (mode === 'tortoise-gui') {
                const gitMeta = await getGitPublishMeta();
                if (!gitMeta.tortoiseProc) {
                  logs.push('✕ 未找到 TortoiseGitProc.exe，请确认已安装 TortoiseGit 或已加入系统 PATH。');
                  const gitChanges = await getGitChanges();
                  return sendJson(res, 500, { ok: false, logs, gitChanges, error: 'TortoiseGitProc not found' });
                }
                try {
                  await launchDetachedProcess(
                    gitMeta.tortoiseProc,
                    ['/command:push', `/path:${PROJECT_ROOT}`],
                    PROJECT_ROOT
                  );
                  logs.push('✓ 已呼出 TortoiseGit 原生推送窗口，请在弹窗中确认推送。');
                } catch (guiErr) {
                  logs.push(`✕ 启动 TortoiseGit 失败：${guiErr?.message || String(guiErr)}`);
                  const gitChanges = await getGitChanges();
                  return sendJson(res, 500, { ok: false, logs, gitChanges, error: 'Launch TortoiseGit failed' });
                }
              }

              const gitChanges = await getGitChanges();
              return sendJson(res, 200, {
                ok: true,
                logs,
                gitChanges,
                launchedTortoise: mode === 'tortoise-gui',
              });
            }

            return sendJson(res, 404, { error: 'Unknown editor API endpoint' });
          } catch (err) {
            return sendJson(res, 500, { error: err?.message || String(err) });
          }
        });
      },
    },
  };
}
