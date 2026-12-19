// Browser helpers for /api/expense-notes. Never throw: they return an error
// message instead, ready for a toast.
export interface ExpenseNoteRow {
  id: string;
  owner_id: string;
  created_by: string;
  content: string;
  category: string;
  amount: number;
  createdAt: string;
  updatedAt: string;
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function call<T>(url: string, method: string, body?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(url, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: json as T } : { ok: false, error: json.error || "Something went wrong." };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection." };
  }
}

export const expenseNotes = {
  list: () => call<{ notes: ExpenseNoteRow[] }>("/api/expense-notes", "GET"),
  add: (n: { content: string; category: string; amount: number }) =>
    call<{ note: ExpenseNoteRow }>("/api/expense-notes", "POST", n),
  update: (id: string, n: { content: string; category: string; amount: number }) =>
    call<{ note: ExpenseNoteRow }>("/api/expense-notes", "PATCH", { id, ...n }),
  remove: (id: string) => call<{ ok: true }>(`/api/expense-notes?id=${encodeURIComponent(id)}`, "DELETE"),
};
