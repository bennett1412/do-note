export const NOTE_COLORS = [
	{ id: 1, value: "var(--note-bg-light-1)" },
	{ id: 2, value: "var(--note-bg-light-2)" },
	{ id: 3, value: "var(--note-bg-dark-1)" },
	{ id: 4, value: "var(--note-bg-dark-2)" },
	{ id: 5, value: "var(--note-bg-dark-3)" },
	{ id: 6, value: "var(--note-bg-dark-4)" },
] as const;

export type NoteColorId = (typeof NOTE_COLORS)[number]["id"];

export const DEFAULT_NOTE_COLOR_ID: NoteColorId = 6;

export const getNoteColorValue = (id: NoteColorId): string =>
	NOTE_COLORS.find((color) => color.id === id)?.value ??
	NOTE_COLORS[NOTE_COLORS.length - 1].value;
