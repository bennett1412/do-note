import type React from "react";
import { useEffect, useContext, useRef, useCallback, useLayoutEffect, type MutableRefObject } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { useDebouncedCallback } from "use-debounce";
import FloatingMenu from "./minorComponents/FloatingMenu";
import StarterKit from "@tiptap/starter-kit";
import styles from "../styles/note.module.scss";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Placeholder } from "@tiptap/extension-placeholder";
import useStore from "../../../hooks/useStore";
import CustomImageExtension from "./extensions/resizableImage/ImageExtension";
import CopyToClipboardExtension from "./extensions/CopyToClipboard/CopyToClipboardExtension";
import type { NoteContextType } from "@/types/Note";
import type { CustomStyle } from "@/types/Styles";
import { NoteContext } from "./Note";

export type TiptapProps = {
  style?: CustomStyle;
  autoFocusEnd?: boolean;
  flushEditorRef?: MutableRefObject<(() => void) | null>;
  getEditorTextRef?: MutableRefObject<(() => string | null) | null>;
  onReady?: () => void;
};

const SAVE_DEBOUNCE_MS = 600;

const parseEditorContent = (raw: string) => {
  if (!raw) {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  try {
    return JSON.parse(raw);
  } catch {
    return {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: raw }] }],
    };
  }
};

const Tiptap: React.FC<TiptapProps> = ({
  style,
  autoFocusEnd = false,
  flushEditorRef,
  getEditorTextRef,
  onReady,
}) => {
  const { content, saveNote, focusEditorRef } = useContext(
    NoteContext,
  ) as NoteContextType;
  const incrementPendingEdits = useStore(
    (state) => state.incrementPendingEdits,
  );
  const decrementPendingEdits = useStore(
    (state) => state.decrementPendingEdits,
  );
  const isDirtyRef = useRef<boolean>(false);
  const latestPendingJsonRef = useRef<string | null>(null);
  const didAutoFocusRef = useRef<boolean>(false);
  const prevContentRef = useRef<string>(content);

  const markClean = useCallback(() => {
    if (isDirtyRef.current) {
      isDirtyRef.current = false;
      decrementPendingEdits();
    }
  }, [decrementPendingEdits]);

  const commitPending = useCallback(() => {
    if (!latestPendingJsonRef.current && !isDirtyRef.current) return;
    const jsonToSave = latestPendingJsonRef.current;
    latestPendingJsonRef.current = null;
    markClean();
    if (jsonToSave !== null) {
      saveNote({ note_content: jsonToSave });
    }
  }, [markClean, saveNote]);

  const debouncedSave = useDebouncedCallback(() => {
    commitPending();
  }, SAVE_DEBOUNCE_MS);

  const editor = useEditor({
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: styles.ProseMirror,
      },
    },
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Placeholder.configure({
        showOnlyWhenEditable: false,
      }),
      CustomImageExtension,
      CopyToClipboardExtension,
    ],
    editable: true,
    content: parseEditorContent(content),
    onUpdate: ({ editor: ed }) => {
      if (!ed.isDestroyed) {
        latestPendingJsonRef.current = JSON.stringify(ed.getJSON());
      }
      if (!isDirtyRef.current) {
        isDirtyRef.current = true;
        incrementPendingEdits();
      }
      debouncedSave();
    },
  });

  // Signal readiness before paint so NotePreview swaps cleanly with EditorContent
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    onReady?.();
  }, [editor, onReady]);

  // Wire focus, flush, and copy-text refs once editor is created
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    if (autoFocusEnd && !didAutoFocusRef.current) {
      didAutoFocusRef.current = true;
      editor.commands.focus("end");
    }

    if (focusEditorRef) {
      focusEditorRef.current = (pos: "start" | "end" = "end") => {
        if (!editor.isDestroyed) {
          editor.commands.focus(pos);
        }
      };
    }

    if (flushEditorRef) {
      flushEditorRef.current = () => {
        if (!editor.isDestroyed && isDirtyRef.current) {
          latestPendingJsonRef.current = JSON.stringify(editor.getJSON());
        }
        debouncedSave.cancel();
        commitPending();
      };
    }

    if (getEditorTextRef) {
      getEditorTextRef.current = () => {
        if (editor.isDestroyed) return null;
        return editor.getText();
      };
    }

    return () => {
      if (focusEditorRef) focusEditorRef.current = null;
      if (flushEditorRef) flushEditorRef.current = null;
      if (getEditorTextRef) getEditorTextRef.current = null;
    };
  }, [
    editor,
    autoFocusEnd,
    focusEditorRef,
    flushEditorRef,
    getEditorTextRef,
    debouncedSave,
    commitPending,
  ]);

  // Reflect external cache changes (e.g. optimistic rollback) when not actively dirty
  useEffect(() => {
    if (prevContentRef.current === content) return;
    prevContentRef.current = content;
    if (!editor || editor.isDestroyed || isDirtyRef.current) return;
    editor.commands.setContent(parseEditorContent(content), false);
  }, [content, editor]);

  // Flush pending edits on hide/unload/unmount using cached JSON (safe even after ed.isDestroyed)
  useEffect(() => {
    const flushSafely = () => {
      debouncedSave.cancel();
      commitPending();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushSafely();
      }
    };
    const handleBeforeUnload = () => {
      flushSafely();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      flushSafely();
    };
  }, [debouncedSave, commitPending]);

  return (
    <>
      <FloatingMenu editor={editor} />
      <EditorContent
        style={style}
        className={styles.editor}
        editor={editor}
        onClick={(e) => {
          if (editor && !editor.isDestroyed && e.target === e.currentTarget) {
            editor.commands.focus("end");
          }
        }}
      />
    </>
  );
};

export default Tiptap;
