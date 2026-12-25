import { useQuery } from "@tanstack/react-query";
import { getNotes } from "../utils/supabase/db_operations";

const useGetNotes = (creatorId: string | null) => {
  const notesQuery = useQuery({
    queryKey: ["notes", creatorId],
    queryFn: () => getNotes(creatorId),
    enabled: !!creatorId,
    meta: {
      errorMessage: "Failed to fetch notes",
      errorId: "note-fetch-error",
    },
  });
  return notesQuery;
};

export default useGetNotes;
