import type React from "react";
import {
	useRef,
	useEffect,
	useState,
	useContext,
	useCallback,
	createContext,
	memo,
} from "react";
import dynamic from "next/dynamic";
import { useDebouncedCallback } from "use-debounce";
import NotePreview from "./NotePreview";
import BottomMenu from "./BottomMenu";
import styles from "../styles/note.module.scss";
import clsx from "clsx";
import { IoClose } from "react-icons/io5";
import {
	DEFAULT_NOTE_COLOR_ID,
	getNoteColorValue,
	type NoteColorId,
} from "@/utils/common/noteColors";
import { AnimatePresence, motion } from "framer-motion";
import type {
	NoteContextType,
	NotePatch,
	NotesContextValue,
} from "@/types/Note";
import Button from "@/components/Common/Button";
import type { CustomStyle } from "@/types/Styles";
import { NotesContext } from "./NotesList";
import Backdrop from "./Backdrop";
import useUpdateNote from "@/hooks/useUpdateNote";
import useStore from "@/hooks/useStore";
import { useVisualViewport } from "@/hooks/useVisualViewport";
import { extractNoteCopyText } from "@/utils/common/extractNoteText";

let tiptapChunkPromise: Promise<typeof import("./Tiptap")> | null = null;

export const preloadTiptap = () => {
	if (!tiptapChunkPromise) {
		tiptapChunkPromise = import("./Tiptap");
	}
	return tiptapChunkPromise;
};

const DynamicTiptap = dynamic(() => preloadTiptap(), {
	ssr: false,
});

type NoteProps = {
	title: string;
	content: string;
	active: boolean;
	fsId: string;
	clientId?: string;
	color: NoteColorId;
	setSelectedId: (id: string | null) => void;
};

const SAVE_DEBOUNCE_MS = 600;
const CLOSE_Z_INDEX_FALLBACK_MS = 500;

export const NoteContext = createContext<NoteContextType | undefined>(
	undefined,
);

const Note: React.FC<NoteProps> = ({
	title: note_title,
	content,
	active,
	fsId,
	clientId,
	color: noteColor,
	setSelectedId,
}) => {
	const { creatorId } = useContext(NotesContext) as NotesContextValue;
	const stableId = clientId ?? fsId;
	const color = noteColor ?? DEFAULT_NOTE_COLOR_ID;

	const [editMode, setEditMode] = useState<boolean>(active);
	const [editorReady, setEditorReady] = useState<boolean>(false);
	const [isClosing, setIsClosing] = useState<boolean>(false);
	const [title, setTitle] = useState<string>(note_title);
	const ref = useRef<HTMLInputElement | null>(null);
	const noteRef = useRef<HTMLDivElement | null>(null);
	const focusEditorRef = useRef<((pos?: "start" | "end") => void) | null>(null);
	const flushEditorRef = useRef<(() => void) | null>(null);
	const getEditorTextRef = useRef<(() => string | null) | null>(null);
	const focusBodyOnMountRef = useRef<boolean>(!active);
	const pushedHistoryRef = useRef<boolean>(false);
	const closingFromPopstateRef = useRef<boolean>(false);
	const noteIdRef = useRef<string>(fsId);
	noteIdRef.current = fsId;
	const contentRef = useRef<string>(content);
	contentRef.current = content;
	const titleDirtyRef = useRef<boolean>(false);
	const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const viewport = useVisualViewport(editMode);

	const incrementPendingEdits = useStore(
		(state) => state.incrementPendingEdits,
	);
	const decrementPendingEdits = useStore(
		(state) => state.decrementPendingEdits,
	);
	const { mutate: updateNoteMutate } = useUpdateNote({
		creatorId,
		scopeId: stableId,
	});

	const clearCloseTimer = useCallback(() => {
		if (closeTimerRef.current) {
			clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	const saveNote = useCallback(
		(patch: NotePatch) => {
			updateNoteMutate({ noteId: noteIdRef.current, patch });
		},
		[updateNoteMutate],
	);

	const markTitleClean = useCallback(() => {
		if (titleDirtyRef.current) {
			titleDirtyRef.current = false;
			decrementPendingEdits();
		}
	}, [decrementPendingEdits]);

	const debouncedSaveTitle = useDebouncedCallback((nextTitle: string) => {
		markTitleClean();
		saveNote({ note_title: nextTitle });
	}, SAVE_DEBOUNCE_MS);

	const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const nextTitle = e.target.value;
		setTitle(nextTitle);
		if (!titleDirtyRef.current) {
			titleDirtyRef.current = true;
			incrementPendingEdits();
		}
		debouncedSaveTitle(nextTitle);
	};

	const setColor = useCallback(
		(nextColor: NoteColorId) => {
			if (nextColor === color) return;
			saveNote({ color: nextColor });
		},
		[color, saveNote],
	);

	const handleEditorReady = useCallback(() => {
		setEditorReady(true);
	}, []);

	const getNotePlainText = useCallback(() => {
		const liveText = getEditorTextRef.current?.();
		if (typeof liveText === "string") return liveText;
		return extractNoteCopyText(contentRef.current);
	}, []);

	// Auto-focus title input when a brand-new note opens
	useEffect(() => {
		if (active) {
			ref.current?.focus();
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Keep local title in sync with cache updates (e.g. optimistic rollback) when not actively dirty
	useEffect(() => {
		if (!titleDirtyRef.current) {
			setTitle(note_title);
		}
	}, [note_title]);

	// Flush pending title edits on hide/unload/unmount and clear close fallback timer
	useEffect(() => {
		const handleVisibilityChange = () => {
			if (document.visibilityState === "hidden") {
				debouncedSaveTitle.flush();
			}
		};
		const handleBeforeUnload = () => {
			debouncedSaveTitle.flush();
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => {
			document.removeEventListener("visibilitychange", handleVisibilityChange);
			window.removeEventListener("beforeunload", handleBeforeUnload);
			clearCloseTimer();
			debouncedSaveTitle.flush();
			markTitleClean();
		};
	}, [debouncedSaveTitle, markTitleClean, clearCloseTimer]);

	const noteColorValue = getNoteColorValue(color);

	const closeNote = useCallback(() => {
		// Flush editor content synchronously before unmounting Tiptap so edits within the debounce window are saved
		flushEditorRef.current?.();
		debouncedSaveTitle.flush();
		clearCloseTimer();
		if (pushedHistoryRef.current && !closingFromPopstateRef.current) {
			pushedHistoryRef.current = false;
			if (typeof window !== "undefined") {
				window.history.back();
			}
		}
		closingFromPopstateRef.current = false;
		setIsClosing(true);
		setEditorReady(false);
		setEditMode(false);
		setSelectedId(null);
		// Safety fallback in case Framer Motion interrupts or skips onLayoutAnimationComplete
		closeTimerRef.current = setTimeout(() => {
			setIsClosing(false);
			closeTimerRef.current = null;
		}, CLOSE_Z_INDEX_FALLBACK_MS);
	}, [clearCloseTimer, debouncedSaveTitle, setSelectedId]);

	// Close the active note on Escape / Cmd+Enter / Ctrl+Enter and handle mobile Back button
	useEffect(() => {
		if (!editMode) return;
		if (typeof window !== "undefined" && !pushedHistoryRef.current) {
			window.history.pushState({ doNoteOpen: stableId }, "");
			pushedHistoryRef.current = true;
		}
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
				e.preventDefault();
				closeNote();
			}
		};
		const handlePopState = () => {
			if (pushedHistoryRef.current) {
				pushedHistoryRef.current = false;
				closingFromPopstateRef.current = true;
				closeNote();
			}
		};
		document.addEventListener("keydown", handleKeyDown);
		window.addEventListener("popstate", handlePopState);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("popstate", handlePopState);
		};
	}, [editMode, closeNote, stableId]);

	const openNote = useCallback(() => {
		if (!editMode) {
			focusBodyOnMountRef.current = true;
			clearCloseTimer();
			setIsClosing(false);
			setEditorReady(false);
			setEditMode(true);
			setSelectedId(fsId);
			focusEditorRef.current?.("end");
		}
	}, [editMode, clearCloseTimer, setSelectedId, fsId]);

	const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.nativeEvent.isComposing) return;
		if (e.key === "Enter" || e.key === "ArrowDown") {
			e.preventDefault();
			focusEditorRef.current?.("start");
		}
	};

	const isNoteDarkThemed = (c: NoteColorId): boolean => {
		return /dark/i.test(getNoteColorValue(c));
	};

	const handleAnimationComplete = () => {
		if (!editMode) {
			clearCloseTimer();
			setIsClosing(false);
		}
	};

	return (
		<NoteContext.Provider
			value={{
				note_title,
				content,
				editMode,
				fsId,
				color,
				setEditMode,
				setColor,
				saveNote,
				openNote,
				focusEditorRef,
			}}
		>
			<motion.div layout="position" className={styles.note_placeholder}>
				<AnimatePresence initial={false} onExitComplete={() => null}>
					{editMode && <Backdrop key={stableId} onClick={closeNote} />}
					<motion.div
						ref={noteRef}
						layout
						data-keyboard-open={
							editMode && viewport?.keyboardOpen ? "true" : undefined
						}
						style={
							{
								backgroundColor: noteColorValue,
								...(editMode && viewport
									? {
											"--visual-viewport-height": `${viewport.height}px`,
											"--visual-viewport-top": `${viewport.offsetTop}px`,
										}
									: undefined),
							} as CustomStyle
						}
						className={clsx({
							[styles.note_container]: true,
							[styles.note_closing]: isClosing && !editMode,
							[styles.note_active]: editMode,
							[styles.dark]: isNoteDarkThemed(color),
						})}
						id={fsId}
						layoutId={stableId}
						onLayoutAnimationComplete={handleAnimationComplete}
						layoutDependency={editMode}
						onPointerEnter={!editMode ? preloadTiptap : undefined}
						onPointerDown={!editMode ? preloadTiptap : undefined}
					>
						<motion.div
							style={
								{
									"--note-bg": noteColorValue,
								} as CustomStyle
							}
							layout="position"
							className={styles.note_main}
							onClick={openNote}
						>
							<div className={styles.note_header}>
								{(title !== "" || editMode) && (
									<input
										ref={ref}
										disabled={!editMode}
										value={title}
										placeholder="Enter Title"
										className={styles.title}
										type={"text"}
										enterKeyHint="next"
										autoComplete="off"
										onChange={handleTitleChange}
										onKeyDown={handleTitleKeyDown}
									/>
								)}
								{editMode && (
									<Button
										onClick={(e) => {
											e.stopPropagation();
											closeNote();
										}}
										aria-label="Close note"
										className={clsx({
											[styles.note_button]: true,
											[styles.dark_button]: !isNoteDarkThemed(color),
											[styles.light_button]: isNoteDarkThemed(color),
										})}
									>
										<IoClose size={25} />
									</Button>
								)}
							</div>
							{/* Mount Tiptap only for the active note; render lightweight static preview for closed cards */}
							{editMode ? (
								<>
									{!editorReady && <NotePreview content={content} />}
									<DynamicTiptap
										autoFocusEnd={focusBodyOnMountRef.current}
										flushEditorRef={flushEditorRef}
										getEditorTextRef={getEditorTextRef}
										onReady={handleEditorReady}
									/>
								</>
							) : (
								<NotePreview content={content} />
							)}
							<BottomMenu getText={getNotePlainText} />
						</motion.div>
					</motion.div>
				</AnimatePresence>
			</motion.div>
		</NoteContext.Provider>
	);
};

export default memo(Note);
