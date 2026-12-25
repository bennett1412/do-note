import { create } from "zustand";
import type { AppState } from "@/types/AppState";

const useStore = create<AppState>((set) => ({
  pendingEdits: 0,
  incrementPendingEdits: () => {
    set((state) => ({ pendingEdits: state.pendingEdits + 1 }));
  },
  decrementPendingEdits: () => {
    set((state) => ({ pendingEdits: Math.max(0, state.pendingEdits - 1) }));
  },
  searchQuery: "",
  setSearchQuery: (searchQuery) => {
    set({ searchQuery });
  },
}));

export default useStore;
