import type { Editor } from '@tiptap/react';
import type { MouseEventHandler, MutableRefObject } from 'react';
import type { NoteColorId } from '@/utils/common/noteColors';

export interface NoteContent {
  note_title: string;
  note_content: string;
  color: NoteColorId;
  active?: boolean;
}

export interface Note extends NoteContent {
  id: string;
  /** Stable React key preserved when an optimistic temp ID swaps to a server ID */
  clientId?: string;
}

export type NotePatch = {
  note_title?: string;
  note_content?: string;
  color?: NoteColorId;
  active?: boolean;
};

export type AddNoteParams = {
  newNote: NoteContent;
  creatorId: string | null;
  tempId?: string;
};

type cbFn = () => void;

export type AddNoteMutationParams = {
  creatorId: string | null;
  successCb?: cbFn;
  errorCb?: cbFn;
};

export type DeleteNoteMutationParams = {
  creatorId: string | null;
  successCb?: cbFn;
  errorCb?: cbFn;
};

export type UpdateNoteFn = (noteId: string, newNote: NotePatch) => Promise<void>;

export type DeleteMutation = (noteId: string) => void;

// might wanna change this to noteslist or notelist
export type NotesContextValue = {
  creatorId: string | null;
  addingNote: boolean;
  addNote: MouseEventHandler;
  deleteNote: DeleteMutation;
};

export type NoteContextType = {
  note_title: string;
  content: string;
  editMode: boolean;
  fsId: string;
  color: NoteColorId;
  noteRef?: MutableRefObject<HTMLDivElement | null>;
  setEditMode: (state: boolean) => void;
  setColor: (color: NoteColorId) => void;
  saveNote: (patch: NotePatch) => void;
  openNote?: () => void;
  focusEditorRef?: MutableRefObject<((pos?: "start" | "end") => void) | null>;
};

export type EditorContextType = {
  editor: Editor | null;
};
