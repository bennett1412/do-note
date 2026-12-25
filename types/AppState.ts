export interface AppState {
  pendingEdits: number;
  incrementPendingEdits: () => void;
  decrementPendingEdits: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
}
