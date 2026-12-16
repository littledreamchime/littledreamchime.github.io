import type { Code, Root, RootContent } from 'mdast';

const SKILL_LANG_RE = /^(?:skills|skillmatrix)$/i;

type SkillSourceNode = {
	type: 'skillMatrixSource';
	data: {
		hName: 'div';
		hProperties: {
			className: string[];
			dataSkillMatrixSource: string;
			hidden: boolean;
		};
	};
	children: [];
};

function transformChildren(children: RootContent[] | undefined): void {
	if (!Array.isArray(children)) return;
	for (let i = 0; i < children.length; i++) {
		const node = children[i]!;
		if (node.type === 'code') {
			const code = node as Code;
			if (code.lang && SKILL_LANG_RE.test(code.lang.trim())) {
				const replacement: SkillSourceNode = {
					type: 'skillMatrixSource',
					data: {
						hName: 'div',
						hProperties: {
							className: ['sm-source'],
							dataSkillMatrixSource: code.value || '',
							hidden: true,
						},
					},
					children: [],
				};
				children[i] = replacement as unknown as RootContent;
				continue;
			}
		}
		if ('children' in node && Array.isArray((node as { children?: RootContent[] }).children)) {
			transformChildren((node as { children?: RootContent[] }).children);
		}
	}
}

/**
 * Remark plugin: convert ```skills / ```skillmatrix fenced blocks into hidden
 * marker elements before Shiki runs, avoiding unknown-language fallback to
 * `plaintext` and preventing FOUC before SkillMatrix.astro hydrates.
 */
export function remarkSkillMatrix() {
	return (tree: Root) => {
		transformChildren(tree.children);
	};
}

export default remarkSkillMatrix;
