import type { Note, AddNoteParams, UpdateNoteFn } from "@/types/Note";
import {
	DEFAULT_NOTE_COLOR_ID,
	NOTE_COLORS,
	type NoteColorId,
} from "@/utils/common/noteColors";
import { supabase } from "./init";

const API_BASE_URL = (
	process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"
).replace(/\/+$/, "");

interface ApiNote {
	id: number;
	user_id: string;
	title: string;
	content: string;
	color: number;
	is_active: boolean;
	created_at: string;
	updated_at: string;
}

const toNoteColorId = (value: number): NoteColorId => {
	const match = NOTE_COLORS.find((c) => c.id === value);
	return match ? match.id : DEFAULT_NOTE_COLOR_ID;
};

const mapApiNote = (n: ApiNote): Note => ({
	id: String(n.id),
	note_title: n.title,
	note_content: n.content,
	color: toNoteColorId(n.color),
});

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
	const {
		data: { session },
	} = await supabase.auth.getSession();

	if (!session?.access_token) {
		throw new Error("Not authenticated");
	}

	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${session.access_token}`);
	if (init.body && !headers.has("Content-Type")) {
		headers.set("Content-Type", "application/json");
	}

	const response = await fetch(`${API_BASE_URL}${path}`, {
		...init,
		headers,
	});

	if (!response.ok) {
		let detail = `HTTP ${response.status}`;
		try {
			const errBody = (await response.json()) as { error?: string };
			if (errBody?.error) detail = errBody.error;
		} catch {
			// ignore non-JSON error body
		}
		throw new Error(detail);
	}

	return response;
}

export const addNote = async (data: AddNoteParams): Promise<string> => {
	if (!data.creatorId) {
		throw new Error("Invalid creatorId");
	}
	try {
		const { note_content, note_title, color } = data.newNote;
		const res = await apiFetch("/api/notes", {
			method: "POST",
			body: JSON.stringify({
				title: note_title,
				content: note_content,
				color,
			}),
		});
		const created = (await res.json()) as ApiNote;
		return String(created.id);
	} catch {
		throw new Error("Failed to add note.");
	}
};

export const getNotes = async (creatorId: string | null): Promise<Note[]> => {
	if (!creatorId) {
		throw new Error("Invalid creatorId");
	}
	try {
		const res = await apiFetch("/api/notes", { method: "GET" });
		const notes = (await res.json()) as ApiNote[];
		return notes.map(mapApiNote);
	} catch {
		throw new Error("Failed to fetch notes");
	}
};

export const updateNote: UpdateNoteFn = async (noteId, newNote) => {
	const payload: { title?: string; content?: string; color?: NoteColorId } = {};
	if (newNote.note_title !== undefined) payload.title = newNote.note_title;
	if (newNote.note_content !== undefined) payload.content = newNote.note_content;
	if (newNote.color !== undefined) payload.color = newNote.color;

	if (Object.keys(payload).length === 0) {
		return;
	}

	try {
		await apiFetch(`/api/notes/${encodeURIComponent(noteId)}`, {
			method: "PATCH",
			body: JSON.stringify(payload),
		});
	} catch {
		throw new Error("Updation Failed");
	}
};

export const deleteNote = async (noteId: string): Promise<null> => {
	try {
		await apiFetch(`/api/notes/${encodeURIComponent(noteId)}`, {
			method: "DELETE",
		});
		return null;
	} catch {
		throw new Error("Deletion Failed");
	}
};
