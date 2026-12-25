import { useCallback, useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { deleteNote } from "@/utils/supabase/db_operations";
import type { DeleteNoteMutationParams, Note } from "@/types/Note";
import { getSettledTempId, resolveNoteId } from "./noteTempIds";

const UNDO_WINDOW_MS = 5000;

type PendingDelete = {
  noteId: string;
  note: Note;
  index: number;
  timerId: ReturnType<typeof setTimeout>;
  toastId: string;
};

type DeleteVariables = {
  noteId: string;
  note: Note;
  index: number;
};

const restoreNoteInList = (
  oldNotes: Note[] | undefined,
  note: Note,
  index: number
): Note[] => {
  const settledId =
    (note.clientId && getSettledTempId(note.clientId)) ||
    getSettledTempId(note.id);
  const noteToRestore: Note = settledId ? { ...note, id: settledId } : note;

  if (!oldNotes) return [noteToRestore];
  const alreadyExists = oldNotes.some(
    (n) =>
      n.id === noteToRestore.id ||
      (noteToRestore.clientId && n.clientId === noteToRestore.clientId)
  );
  if (alreadyExists) return oldNotes;

  const next = [...oldNotes];
  const insertAt = Math.min(Math.max(index, 0), next.length);
  next.splice(insertAt, 0, noteToRestore);
  return next;
};

const useDeleteNote = ({
  creatorId,
  successCb,
  errorCb,
}: DeleteNoteMutationParams) => {
  const queryClient = useQueryClient();
  const pendingDeletesRef = useRef<Map<string, PendingDelete>>(new Map());

  const { mutate } = useMutation<null, Error, DeleteVariables>({
    mutationKey: ["notes", "delete", creatorId],
    mutationFn: async ({ noteId }) => {
      const realId = await resolveNoteId(noteId);
      if (!realId) return null;
      return deleteNote(realId);
    },
    onSuccess: () => {
      if (successCb) successCb();
    },
    onError: (_error, { note, index }) => {
      queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) =>
        restoreNoteInList(oldNotes, note, index)
      );
      if (errorCb) errorCb();
    },
  });

  const commitDelete = useCallback(
    (key: string) => {
      const entry = pendingDeletesRef.current.get(key);
      if (!entry) return;
      clearTimeout(entry.timerId);
      pendingDeletesRef.current.delete(key);
      mutate({ noteId: entry.noteId, note: entry.note, index: entry.index });
    },
    [mutate]
  );

  const flushAllPendingDeletes = useCallback(() => {
    const keys = Array.from(pendingDeletesRef.current.keys());
    for (const key of keys) {
      commitDelete(key);
    }
  }, [commitDelete]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushAllPendingDeletes();
      }
    };
    const handleBeforeUnload = () => {
      flushAllPendingDeletes();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      flushAllPendingDeletes();
    };
  }, [flushAllPendingDeletes]);

  const scheduleDelete = useCallback(
    (deletedNoteId: string) => {
      void queryClient.cancelQueries({ queryKey: ["notes", creatorId] });

      const currentNotes = queryClient.getQueryData<Note[]>(["notes", creatorId]);
      const index =
        currentNotes?.findIndex(
          (note) =>
            note.id === deletedNoteId || note.clientId === deletedNoteId
        ) ?? -1;
      const note = index >= 0 && currentNotes ? currentNotes[index] : undefined;
      if (!note) return;

      const key = note.clientId ?? note.id;
      if (pendingDeletesRef.current.has(key)) return;

      // Remove immediately from cache
      queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
        if (!oldNotes) return oldNotes;
        return oldNotes.filter(
          (n) => n.id !== deletedNoteId && n.clientId !== deletedNoteId
        );
      });

      const toastId = `delete-undo-${key}`;
      const timerId = setTimeout(() => {
        commitDelete(key);
      }, UNDO_WINDOW_MS);

      pendingDeletesRef.current.set(key, {
        noteId: note.id,
        note,
        index,
        timerId,
        toastId,
      });

      toast(
        (t) => (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.75rem",
            }}
          >
            <span>Note deleted</span>
            <button
              type="button"
              onClick={() => {
                const entry = pendingDeletesRef.current.get(key);
                if (!entry) return;
                clearTimeout(entry.timerId);
                pendingDeletesRef.current.delete(key);
                toast.dismiss(t.id);
                queryClient.setQueryData<Note[]>(
                  ["notes", creatorId],
                  (oldNotes) => restoreNoteInList(oldNotes, entry.note, entry.index)
                );
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#2563eb",
                fontWeight: 600,
                cursor: "pointer",
                padding: 0,
              }}
            >
              Undo
            </button>
          </span>
        ),
        { id: toastId, duration: UNDO_WINDOW_MS }
      );
    },
    [commitDelete, creatorId, queryClient]
  );

  return { mutate: scheduleDelete };
};

export default useDeleteNote;
