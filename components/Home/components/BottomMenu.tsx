import {
	type EventHandler,
	type SyntheticEvent,
	memo,
	useContext,
	useState,
} from "react";
import styles from "../styles/note.module.scss";
import button from "@/components/Common/styles/button.module.scss";
import { FiEdit3 } from "react-icons/fi";
import { BiCheck, BiCopy } from "react-icons/bi";
import { MdOutlineDelete } from "react-icons/md";
import ColorMenu from "@/components/Common/ColorMenu";
import { clsx } from "clsx";
import type { NoteContextType, NotesContextValue } from "@/types/Note";
import Button from "@/components/Common/Button";
import { NoteContext } from "./Note";
import { NotesContext } from "./NotesList";
import copy from "copy-to-clipboard";
import type { Editor } from "@tiptap/react";

type BottomMenuProps = {
	editor?: Editor | null;
	getText?: () => string;
};

const BottomMenu = memo(function BottomMenu({
	editor,
	getText,
}: BottomMenuProps): JSX.Element {
	const { deleteNote } = useContext(NotesContext) as NotesContextValue;
	const { editMode, fsId, setEditMode, setColor, openNote } = useContext(
		NoteContext,
	) as NoteContextType;
	const [copying, setCopying] = useState<boolean>(false);

	const handleDelete = () => {
		deleteNote(fsId);
	};

	const handleCopy: EventHandler<SyntheticEvent> = (e) => {
		e.stopPropagation();
		setCopying(true);
		if (editor && !editor.isDestroyed) {
			editor.chain().copyToClipboard();
		} else if (getText) {
			copy(getText());
		}
		setTimeout(() => {
			setCopying(false);
		}, 500);
	};

	return (
		// Stop clicks inside the toolbar from bubbling up and opening the closed note card
		<div
			style={editMode ? { opacity: 1 } : undefined}
			className={clsx(styles.toolbar)}
			onClick={(e) => e.stopPropagation()}
		>
			<ColorMenu setColor={setColor} />
			<Button
				title="edit note"
				onClick={() => (openNote ? openNote() : setEditMode(true))}
				className={button.toolbar_button}
			>
				<FiEdit3 />
			</Button>
			<Button
				title="copy note content"
				onClick={handleCopy}
				style={copying ? { background: "green" } : undefined}
				className={button.toolbar_button}
			>
				{copying ? (
					<BiCheck style={{ backgroundColor: "green" }} />
				) : (
					<BiCopy />
				)}
			</Button>
			<Button
				title="delete note"
				onClick={handleDelete}
				className={button.toolbar_button}
			>
				<MdOutlineDelete />
			</Button>
		</div>
	);
});

export default BottomMenu;
