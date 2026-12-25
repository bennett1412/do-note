import { useMutation, useQueryClient } from "@tanstack/react-query";
import { addNote } from "@/utils/supabase/db_operations";
import type { Note, AddNoteParams, AddNoteMutationParams } from "@/types/Note";
import { registerTempNoteId, settleTempNoteId } from "./noteTempIds";

type AddNoteContext = {
  tempId: string;
};

const useAddNote = ({ creatorId, successCb, errorCb }: AddNoteMutationParams) => {
  const queryClient = useQueryClient();

  return useMutation<string, Error, AddNoteParams, AddNoteContext>({
    mutationKey: ["notes", "add", creatorId],
    mutationFn: addNote,
    onMutate: async (variables) => {
      const tempId = variables.tempId ?? `temp-${Date.now()}`;
      registerTempNoteId(tempId);

      await queryClient.cancelQueries({ queryKey: ["notes", creatorId] });

      const optimisticNote: Note = {
        ...variables.newNote,
        id: tempId,
        clientId: tempId,
        active: true,
      };

      queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
        return oldNotes ? [optimisticNote, ...oldNotes] : [optimisticNote];
      });

      return { tempId };
    },
    onSuccess: (realId, _variables, context) => {
      if (context) {
        settleTempNoteId(context.tempId, realId);
        queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
          if (!oldNotes) return oldNotes;
          return oldNotes.map((note) =>
            note.id === context.tempId || note.clientId === context.tempId
              ? { ...note, id: realId }
              : note
          );
        });
      }
      if (successCb) successCb();
    },
    onError: (_error, _variables, context) => {
      if (context) {
        settleTempNoteId(context.tempId, null);
        queryClient.setQueryData<Note[]>(["notes", creatorId], (oldNotes) => {
          if (!oldNotes) return oldNotes;
          return oldNotes.filter(
            (note) =>
              note.id !== context.tempId && note.clientId !== context.tempId
          );
        });
      }
      if (errorCb) errorCb();
    },
  });
};

export default useAddNote;
