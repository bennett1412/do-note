import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { updateNote } from "@/utils/supabase/db_operations";
import type { Note, NotePatch } from "@/types/Note";
import { resolveNoteId } from "./noteTempIds";

export type UpdateNoteVariables = {
  noteId: string;
  patch: NotePatch;
};

type UpdateNoteContext = {
  previousNote?: Note;
};

type UseUpdateNoteParams = {
  creatorId: string | null;
  /** Stable per-note key so rapid edits to the same note execute sequentially */
  scopeId: string;
};

const useUpdateNote = ({ creatorId, scopeId }: UseUpdateNoteParams) => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, UpdateNoteVariables, UpdateNoteContext>({
    mutationKey: ["notes", "update", creatorId, scopeId],
    scope: { id: `note-${scopeId}` },
    mutationFn: async ({ noteId, patch }) => {
      const realId = await resolveNoteId(noteId);
      if (!realId) return;
      await updateNote(realId, patch);
    },
    onMutate: async ({ noteId, patch }) => {
      await queryClient.cancelQueries({ queryKey: ["notes", creatorId] });

      const notes = queryClient.getQueryData<Note[]>(["notes", creatorId]);
      const previousNote = notes?.find(
        (n) => n.id === noteId || n.clientId === noteId
      );

      queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
        if (!oldNotes) return oldNotes;
        return oldNotes.map((n) =>
          n.id === noteId || n.clientId === noteId ? { ...n, ...patch } : n
        );
      });

      return { previousNote };
    },
    onError: (_error, { noteId, patch }, context) => {
      if (context?.previousNote) {
        const prev = context.previousNote;
        queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
          if (!oldNotes) return oldNotes;
          return oldNotes.map((n) => {
            if (n.id !== noteId && n.clientId !== noteId) return n;
            // Only revert fields that haven't been overwritten by a newer optimistic edit
            const reverted: Note = { ...n };
            if (patch.note_title !== undefined && n.note_title === patch.note_title) {
              reverted.note_title = prev.note_title;
            }
            if (patch.note_content !== undefined && n.note_content === patch.note_content) {
              reverted.note_content = prev.note_content;
            }
            if (patch.color !== undefined && n.color === patch.color) {
              reverted.color = prev.color;
            }
            return reverted;
          });
        });
      }
      toast.error("Failed to save note", { id: `note-save-error-${scopeId}` });
    },
  });
};

export default useUpdateNote;
