import type React from "react";
import { useRef, useEffect, useState, useContext, createContext } from "react";
import Tiptap from "./Tiptap";
import styles from "../styles/note.module.scss";
import clsx from "clsx";
import { IoClose } from "react-icons/io5";
import { DEFAULT_NOTE_COLOR_ID, getNoteColorValue, type NoteColorId } from "@/utils/common/noteColors";
import { AnimatePresence, motion } from "framer-motion";
import type { NoteContextType, NotesContextValue } from "@/types/Note";
import Button from "@/components/Common/Button";
import type { CustomStyle } from "@/types/Styles";
import { NotesContext } from "./NotesList";
import Backdrop from "./Backdrop";

type NoteProps = {
	title: string;
	content: string;
	active: boolean;
	fsId: string;
	color: NoteColorId;
	setSelectedId: (id: string | null) => void;
};

export const NoteContext = createContext<NoteContextType | undefined>(
	undefined,
);

const Note: React.FC<NoteProps> = ({
	title: note_title,
	content,
	active,
	fsId,
	color: noteColor,
	// updateNote,
	// deleteNote,
	setSelectedId,
}) => {
	const { updateNote } = useContext(NotesContext) as NotesContextValue;
	const [editMode, setEditMode] = useState<boolean>(active);
	const [title, setTitle] = useState<string>(note_title);
	const [color, setColor] = useState<NoteColorId>(
		noteColor ?? DEFAULT_NOTE_COLOR_ID,
	);
	const ref = useRef<HTMLInputElement | null>(null);
	const noteRef = useRef<HTMLDivElement | null>(null);
	const noteColorValue = getNoteColorValue(color);
	// const [inTransition, setInTransition] = useState<boolean>(false);
	useEffect(() => {
		const titleHandler = setTimeout(() => {
			if (title !== "" && title !== note_title) {
				updateNote(fsId, {
					note_title: title,
				});
			}
		}, 3000);
		return () => {
			clearTimeout(titleHandler);
		};
	}, [fsId, title, note_title, updateNote]);

	useEffect(() => {
		if (color !== noteColor) {
			updateNote(fsId, {
				color: color,
			});
		}
	}, [noteColor, color, fsId, updateNote]);

	const closeNote = () => {
		setEditMode(false);

		setSelectedId(null);
	};

	// useOnClickOutside(noteRef, () => closeNote());
	useEffect(() => {
		if (noteRef.current && editMode) noteRef.current.style.zIndex = "3";
	}, [editMode]);

	const handleClick = () => {
		if (!editMode) {
			setEditMode(true);
			setSelectedId(fsId);
		}
	};

	// const getColor = (index: number | undefined) => {
	//   if (index) return colors[index];
	//   return isDarkMode ? "var(--color-surface-200)" : "var(--color-primary-200)";
	// };

	const isNoteDarkThemed = (color: NoteColorId): boolean => {
		return /dark/i.test(getNoteColorValue(color));
	};
	// const handleAnimationStart = () => {
	//   if(noteRef.current && editMode) noteRef.current.style.zIndex = '2'
	// }
	const handleAnimationComplete = () => {
		if (noteRef.current && editMode === false) {
			noteRef.current.style.zIndex = "0";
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
			}}
		>
			<motion.div
				layout="position"
				// key={fs}
				className={styles.note_placeholder}
			>
				<AnimatePresence
					initial={false}
					// Fires when all exiting nodes have completed animating out
					onExitComplete={() => null}
				>
					{editMode && <Backdrop key={fsId} onClick={closeNote} />}
					<motion.div
						ref={noteRef}
						layout
						style={{
							backgroundColor: noteColorValue,
						}}
						className={clsx({
							[styles.note_container]: true,
							[styles.note_active]: editMode,
							[styles.dark]: isNoteDarkThemed(color),
						})}
						id={fsId}
						layoutId={fsId}
						// onAnimationStart={handleAnimationStart}
						onLayoutAnimationComplete={handleAnimationComplete}
						layoutDependency={editMode}
					>
						<motion.div
							style={
								{
									"--note-bg": noteColorValue,
									overFlowY: active ? "auto" : "clip",
								} as CustomStyle
							}
							layout="position"
							className={styles.note_main}
							onClick={handleClick}
						>
							<div style={{ display: "flex" }}>
								{(title != "" || editMode) && (
									<input
										// layout='position'
										ref={ref}
										// style={{ backgroundColor: color}}
										disabled={!editMode}
										defaultValue={title}
										placeholder="Enter Title"
										className={styles.title}
										type={"text"}
										onChange={(e) => setTitle(e.target.value)}
									/>
								)}
								{editMode && (
									<Button
										onClick={closeNote}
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
							{/* text editor component */}
							<Tiptap />
						</motion.div>

						{/* <Tags /> */}
						{/* <BottomMenu */}
						{/*   fsId={fsId} */}
						{/*   active={editMode} */}
						{/*   deleteNote={deleteNote} */}
						{/*   setEditMode={(flag: boolean) => { */}
						{/*     if (noteRef.current) noteRef.current.scrollIntoView(); */}
						{/*     setEditMode(flag); */}
						{/*   }} */}
						{/*   setColor={setcolor} */}
						{/*   theme={color ?? 2 < 3 ? "light" : "dark"} */}
						{/* /> */}
					</motion.div>
				</AnimatePresence>
			</motion.div>
		</NoteContext.Provider>
	);
};

export default Note;
