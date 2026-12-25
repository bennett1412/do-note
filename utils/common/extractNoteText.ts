type TiptapNode = {
  type?: string;
  text?: string;
  content?: TiptapNode[];
};

const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "listItem",
  "taskItem",
  "horizontalRule",
]);

const collectText = (
  node: TiptapNode,
  parts: string[],
  blockSep: string,
): void => {
  if (node.type === "hardBreak") {
    parts.push("\n");
    return;
  }
  if (typeof node.text === "string" && node.text.length > 0) {
    parts.push(node.text);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectText(child, parts, blockSep);
    }
    if (parts.length > 0 && (!node.type || BLOCK_TYPES.has(node.type))) {
      parts.push(blockSep);
    }
  }
};

/**
 * Extracts searchable plain text from a TipTap JSON string (or returns raw text).
 */
export const extractNoteText = (raw: string): string => {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as TiptapNode;
    const parts: string[] = [];
    collectText(parsed, parts, " ");
    return parts.join("").trim();
  } catch {
    return raw;
  }
};

/**
 * Extracts newline-preserving plain text from a TipTap JSON string for clipboard copy.
 */
export const extractNoteCopyText = (raw: string): string => {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as TiptapNode;
    const parts: string[] = [];
    collectText(parsed, parts, "\n");
    return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return raw;
  }
};
