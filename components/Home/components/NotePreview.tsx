import type React from "react";
import { memo, useMemo, Fragment } from "react";
import clsx from "clsx";
import styles from "../styles/note.module.scss";
import imgStyles from "./extensions/resizableImage/styles/customimg.module.scss";

type TiptapMark = {
	type: string;
	attrs?: Record<string, unknown>;
};

type TiptapNode = {
	type?: string;
	text?: string;
	attrs?: Record<string, unknown>;
	marks?: TiptapMark[];
	content?: TiptapNode[];
};

const isSafeUrl = (url: unknown): url is string => {
	if (typeof url !== "string" || !url.trim()) return false;
	const trimmed = url.trim();
	if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
		return true;
	}
	try {
		const parsed = new URL(trimmed);
		return (
			parsed.protocol === "https:" ||
			parsed.protocol === "http:" ||
			parsed.protocol === "mailto:"
		);
	} catch {
		return false;
	}
};

const isSafeImageSrc = (src: unknown): src is string => {
	if (typeof src !== "string" || !src.trim()) return false;
	const trimmed = src.trim();
	if (trimmed.startsWith("data:image/")) return true;
	return isSafeUrl(trimmed);
};

const normalizeDimension = (value: unknown): string | undefined => {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return `${value}px`;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^\d+(\.\d+)?(px|%|rem|em)$/.test(trimmed) || trimmed === "auto") {
			return trimmed;
		}
	}
	return undefined;
};

const renderMarks = (text: string, marks?: TiptapMark[], key?: string): React.ReactNode => {
	if (!marks || marks.length === 0) return text;
	return marks.reduce<React.ReactNode>((acc, mark, idx) => {
		const markKey = `${key ?? "m"}-${idx}`;
		switch (mark.type) {
			case "bold":
				return <strong key={markKey}>{acc}</strong>;
			case "italic":
				return <em key={markKey}>{acc}</em>;
			case "strike":
				return <s key={markKey}>{acc}</s>;
			case "code":
				return <code key={markKey}>{acc}</code>;
			case "link": {
				const href = mark.attrs?.href;
				if (!isSafeUrl(href)) return acc;
				return (
					<a key={markKey} href={href} target="_blank" rel="noopener noreferrer">
						{acc}
					</a>
				);
			}
			default:
				return acc;
		}
	}, text);
};

const renderChildren = (content?: TiptapNode[], prefix = "n"): React.ReactNode => {
	if (!Array.isArray(content) || content.length === 0) return null;
	return content.map((child, idx) => renderNode(child, `${prefix}-${idx}`));
};

const renderNode = (node: TiptapNode, key: string): React.ReactNode => {
	switch (node.type) {
		case "doc":
			return <Fragment key={key}>{renderChildren(node.content, key)}</Fragment>;
		case "paragraph":
			return <p key={key}>{renderChildren(node.content, key) ?? <br />}</p>;
		case "heading": {
			const rawLevel = Number(node.attrs?.level);
			const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 3;
			const Tag = `h${level}` as keyof JSX.IntrinsicElements;
			return <Tag key={key}>{renderChildren(node.content, key)}</Tag>;
		}
		case "bulletList":
			return <ul key={key}>{renderChildren(node.content, key)}</ul>;
		case "orderedList":
			return (
				<ol key={key} start={typeof node.attrs?.start === "number" ? node.attrs.start : undefined}>
					{renderChildren(node.content, key)}
				</ol>
			);
		case "listItem":
			return <li key={key}>{renderChildren(node.content, key)}</li>;
		case "taskList":
			return (
				<ul key={key} data-type="taskList">
					{renderChildren(node.content, key)}
				</ul>
			);
		case "taskItem": {
			const checked = Boolean(node.attrs?.checked);
			return (
				<li key={key} data-type="taskItem" data-checked={checked ? "true" : "false"}>
					<label>
						<input type="checkbox" checked={checked} readOnly tabIndex={-1} />
					</label>
					<div>{renderChildren(node.content, key)}</div>
				</li>
			);
		}
		case "blockquote":
			return <blockquote key={key}>{renderChildren(node.content, key)}</blockquote>;
		case "codeBlock":
			return (
				<pre key={key}>
					<code>{renderChildren(node.content, key)}</code>
				</pre>
			);
		case "horizontalRule":
			return <hr key={key} />;
		case "hardBreak":
			return <br key={key} />;
		case "image": {
			const src = node.attrs?.src;
			if (!isSafeImageSrc(src)) return null;
			const width = normalizeDimension(node.attrs?.width);
			const height = normalizeDimension(node.attrs?.height);
			return (
				<div key={key} className={imgStyles.node_image}>
					<div className={imgStyles.controller_wrapper}>
						<img
							src={src}
							alt="node-image"
							loading="lazy"
							decoding="async"
							style={{ width, height }}
						/>
					</div>
				</div>
			);
		}
		case "text":
			if (typeof node.text !== "string") return null;
			return <Fragment key={key}>{renderMarks(node.text, node.marks, key)}</Fragment>;
		default:
			if (typeof node.text === "string") {
				return <Fragment key={key}>{renderMarks(node.text, node.marks, key)}</Fragment>;
			}
			return node.content ? (
				<Fragment key={key}>{renderChildren(node.content, key)}</Fragment>
			) : null;
	}
};

const parseDoc = (raw: string): TiptapNode | null => {
	if (!raw) return null;
	try {
		return JSON.parse(raw) as TiptapNode;
	} catch {
		return {
			type: "doc",
			content: [{ type: "paragraph", content: [{ type: "text", text: raw }] }],
		};
	}
};

type NotePreviewProps = {
	content: string;
};

/**
 * Lightweight, read-only React preview of TipTap JSON for closed note cards.
 * Avoids mounting a full ProseMirror editor instance per card in the grid.
 */
const NotePreview: React.FC<NotePreviewProps> = memo(function NotePreview({ content }) {
	const rendered = useMemo(() => {
		const doc = parseDoc(content);
		if (!doc) return null;
		return renderNode(doc, "doc");
	}, [content]);

	return (
		<div className={clsx(styles.editor, styles.preview)}>
			<div className={styles.ProseMirror}>{rendered}</div>
		</div>
	);
});

export default NotePreview;
