import type React from "react";
import { type MouseEventHandler, useEffect, useState, useMemo, createContext } from "react";
import Note, { preloadTiptap } from "./Note";
import styles from "../styles/noteslist.module.scss";
import { IoAddOutline } from "react-icons/io5";
import { Oval } from "react-loader-spinner";
import type { DeleteMutation, Note as NoteType, NotesContextValue } from "@/types/Note";
import Button from "@/components/Common/Button";
import useStore from "@/hooks/useStore";
import { extractNoteText } from "@/utils/common/extractNoteText";

export const NotesContext = createContext<NotesContextValue | undefined>(undefined);

type NoteListProps = {
  creatorId: string | null;
  addingNote: boolean;
  notes?: NoteType[];
  addNote: MouseEventHandler;
  deleteNote: DeleteMutation;
};

const NotesList: React.FC<NoteListProps> = ({
  creatorId,
  addingNote,
  addNote,
  notes,
  deleteNote,
}) => {
  const [_, setSelectedId] = useState<string | null>(null);
  const searchQuery = useStore((state) => state.searchQuery);
  const setSearchQuery = useStore((state) => state.setSearchQuery);

  // Warm the Tiptap chunk once the grid is idle so opening a note feels instant
  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => {
        void preloadTiptap();
      });
      return () => window.cancelIdleCallback(id);
    }
    const timer = globalThis.setTimeout(() => {
      void preloadTiptap();
    }, 300);
    return () => globalThis.clearTimeout(timer);
  }, []);

  const searchIndex = useMemo(() => {
    if (!notes) return [];
    return notes.map((note) => ({
      note,
      titleLower: note.note_title.toLowerCase(),
      contentLower: extractNoteText(note.note_content).toLowerCase(),
    }));
  }, [notes]);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredNotes = useMemo(() => {
    if (!trimmedQuery) return notes ?? [];
    return searchIndex
      .filter(
        (entry) =>
          entry.titleLower.includes(trimmedQuery) ||
          entry.contentLower.includes(trimmedQuery),
      )
      .map((entry) => entry.note);
  }, [notes, searchIndex, trimmedQuery]);

  const hasNotes = (notes?.length ?? 0) > 0;
  const notesContextValue = useMemo<NotesContextValue>(
    () => ({ creatorId, addingNote, addNote, deleteNote }),
    [creatorId, addingNote, addNote, deleteNote],
  );

  return (
    <NotesContext.Provider value={notesContextValue}>
      <section className={styles.notes_list}>
        {!hasNotes ? (
          <div className={styles.empty_state}>
            <h2>No notes yet</h2>
            <p>Click + to create your first note.</p>
          </div>
        ) : filteredNotes.length === 0 ? (
          <div className={styles.empty_state}>
            <h2>No matches</h2>
            <p>No notes match &ldquo;{searchQuery.trim()}&rdquo;.</p>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className={styles.clear_search_btn}
            >
              Clear search
            </button>
          </div>
        ) : (
          filteredNotes.map((note) => (
            <Note
              key={note.clientId ?? note.id}
              clientId={note.clientId}
              active={note.active ?? false}
              title={note.note_title}
              content={note.note_content}
              fsId={note.id}
              color={note.color}
              setSelectedId={setSelectedId}
            />
          ))
        )}

        <Button
          disabled={addingNote}
          onClick={addNote}
          aria-label="Add note"
          className={styles.add_button}
        >
          {addingNote ? (
            <Oval
              height={30}
              width={30}
              visible={true}
              ariaLabel="oval-loading"
              secondaryColor="gray"
              strokeWidth={2}
              strokeWidthSecondary={2}
            />
          ) : (
            <IoAddOutline size={25} color="white" />
          )}
        </Button>
      </section>
    </NotesContext.Provider>
  );
};

export default NotesList;
