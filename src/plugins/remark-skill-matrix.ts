import fs from 'node:fs';
import path from 'node:path';
import type { Code, Root, RootContent } from 'mdast';

const SKILL_LANG_RE = /^(?:skills|skillmatrix)$/i;
const STACK_LINE_RE = /^\s*(?:stack|icons)\s*:\s*(.+)$/i;
const MAX_INLINE_ICON_BYTES = 2 * 1024 * 1024;

const ICON_MIME_MAP: Record<string, string> = {
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
};

type SkillSourceNode = {
	type: 'skillMatrixSource';
	data: {
		hName: 'div';
		hProperties: {
			className: string[];
			dataSkillMatrixSource: string;
			dataSkillMatrixAssets?: string;
			hidden: boolean;
		};
	};
	children: [];
};

function isInsideDir(targetPath: string, baseDir: string): boolean {
	const resolvedTarget = path.resolve(targetPath);
	const resolvedBase = path.resolve(baseDir);
	return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function collectResolvedAssets(rawSource: string, markdownFilePath: string): Record<string, string> {
	const resolved: Record<string, string> = {};
	if (!markdownFilePath) return resolved;

	const mdDir = path.dirname(path.resolve(markdownFilePath));
	const contentRoot = path.resolve(process.cwd(), 'src', 'content');
	const lines = String(rawSource || '').replace(/\r\n/g, '\n').split('\n');

	for (const line of lines) {
		const m = line.match(STACK_LINE_RE);
		if (!m) continue;
		const entries = m[1]!
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);

		for (const entry of entries) {
			const parenIdx = entry.indexOf('(');
			const rawSrc = (parenIdx >= 0 ? entry.slice(0, parenIdx) : entry).trim();
			if (!rawSrc || resolved[rawSrc]) continue;
			if (!rawSrc.startsWith('./') && !rawSrc.startsWith('../')) continue;

			const absPath = path.resolve(mdDir, rawSrc);
			if (!isInsideDir(absPath, contentRoot)) continue;
			if (!fs.existsSync(absPath)) continue;

			try {
				const stat = fs.statSync(absPath);
				if (!stat.isFile() || stat.size > MAX_INLINE_ICON_BYTES) continue;
				const ext = path.extname(absPath).toLowerCase();
				const mime = ICON_MIME_MAP[ext];
				if (!mime) continue;
				const b64 = fs.readFileSync(absPath).toString('base64');
				resolved[rawSrc] = `data:${mime};base64,${b64}`;
			} catch {
				// Ignore unreadable asset
			}
		}
	}

	return resolved;
}

function transformChildren(children: RootContent[] | undefined, markdownFilePath: string): void {
	if (!Array.isArray(children)) return;
	for (let i = 0; i < children.length; i++) {
		const node = children[i]!;
		if (node.type === 'code') {
			const code = node as Code;
			if (code.lang && SKILL_LANG_RE.test(code.lang.trim())) {
				const sourceValue = code.value || '';
				const assetMap = collectResolvedAssets(sourceValue, markdownFilePath);
				const hProperties: SkillSourceNode['data']['hProperties'] = {
					className: ['sm-source'],
					dataSkillMatrixSource: sourceValue,
					hidden: true,
				};
				if (Object.keys(assetMap).length > 0) {
					hProperties.dataSkillMatrixAssets = JSON.stringify(assetMap);
				}
				const replacement: SkillSourceNode = {
					type: 'skillMatrixSource',
					data: {
						hName: 'div',
						hProperties,
					},
					children: [],
				};
				children[i] = replacement as unknown as RootContent;
				continue;
			}
		}
		if ('children' in node && Array.isArray((node as { children?: RootContent[] }).children)) {
			transformChildren((node as { children?: RootContent[] }).children, markdownFilePath);
		}
	}
}

/**
 * Remark plugin: convert ```skills / ```skillmatrix fenced blocks into hidden
 * marker elements before Shiki runs, avoiding unknown-language fallback to
 * `plaintext`, preventing FOUC, and resolving relative article image-library
 * icons referenced via `stack:` into inline data URIs for static builds.
 */
export function remarkSkillMatrix() {
	return (tree: Root, file?: { path?: string; history?: string[] }) => {
		const mdPath = file?.path || file?.history?.[0] || '';
		transformChildren(tree.children, mdPath);
	};
}

export default remarkSkillMatrix;
