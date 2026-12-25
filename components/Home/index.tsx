import type React from "react";
import { useCallback } from "react";
import NotesList from "./components/NotesList";
import { toast } from "react-hot-toast";

import useAddNote from "@/hooks/useAddNote";
import useGetNotes from "@/hooks/useGetNotes";
import { createTempNoteId } from "@/hooks/noteTempIds";
import type { NoteContent } from "@/types/Note";
import useDeleteNote from "@/hooks/useDeleteNote";
// import NotesLoader from "@/components/Common/NotesLoader";
import Navbar from "../Common/Navbar";
import { DotsLoader } from "../Common/Loader";
import Head from "next/head";
import { useSession } from "@/hooks/useSession";
import { DEFAULT_NOTE_COLOR_ID } from "@/utils/common/noteColors";

const Home: React.FC = () => {
  const { user } = useSession();
  const userId = user.id ?? null;

  const { data: notes, isLoading } = useGetNotes(userId);
  const handleAddError = useCallback(() => {
    toast.error("Something went wrong please try later", {
      id: "note-creation-error",
    });
  }, []);

  const handleDeleteError = useCallback(() => {
    toast.error("Deletion failed, pls try later", {
      id: "delete-error",
    });
  }, []);

  const { mutate: addMutate, isPending: addingNote } = useAddNote({
    creatorId: userId,
    errorCb: handleAddError,
  });
  const { mutate: deleteMutate } = useDeleteNote({
    creatorId: userId,
    errorCb: handleDeleteError,
  });

  const handleAdd = useCallback(() => {
    const newNote: NoteContent = {
      note_title: "",
      note_content: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
          },
        ],
      }),
      color: DEFAULT_NOTE_COLOR_ID,
    };
    addMutate({
      newNote,
      creatorId: userId,
      tempId: createTempNoteId(),
    });
  }, [addMutate, userId]);

  return (
    <>
      <Head>
        <title>Notes</title>
      </Head>
      <Navbar />
      {isLoading ? (
        <DotsLoader />
      ) : (
        <NotesList
          creatorId={userId}
          addNote={handleAdd}
          deleteNote={deleteMutate}
          addingNote={addingNote}
          notes={notes}
        />
      )}
    </>
  );
};

export default Home;
