import type { ExportFormat, TablePresentation } from "./types";

const USER_KEY = "app.user";
export const DEFAULT_USER = "u_alex";

let currentUser = readStoredUser();

function readStoredUser(): string {
  try {
    return localStorage.getItem(USER_KEY) || DEFAULT_USER;
  } catch {
    return DEFAULT_USER;
  }
}

export function apiUser(): string {
  return currentUser;
}

export function setApiUser(id: string): void {
  currentUser = id;
  try {
    localStorage.setItem(USER_KEY, id);
  } catch {
    return;
  }
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body.detail === "string") return body.detail;
    return JSON.stringify(body.detail ?? body);
  } catch {
    return `Request failed with HTTP ${response.status}`;
  }
}

async function send(path: string, method: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { "X-App-User": currentUser };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(response.status, await errorMessage(response));
  return response;
}

export async function get<T>(path: string): Promise<T> {
  return (await send(path, "GET")).json();
}

export async function post<T>(path: string, body?: unknown): Promise<T> {
  return (await send(path, "POST", body ?? {})).json();
}

export async function remove(path: string): Promise<void> {
  await send(path, "DELETE");
}

export function streamUrl(chatId: string): string {
  return `/api/chats/${encodeURIComponent(chatId)}/stream?user=${encodeURIComponent(currentUser)}`;
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportCell(queryId: string, cellId: string, format: ExportFormat): Promise<void> {
  const response = await send("/api/exports", "POST", { queryId, cellId, format });
  saveBlob(await response.blob(), `export-${cellId}.${format}`);
}

function guard(value: string | null): string {
  const text = value ?? "";
  return /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function previewFile(table: TablePresentation, format: ExportFormat): Blob {
  if (format === "json") {
    const records = table.rows.map((row) => Object.fromEntries(table.columns.map((column, index) => [column, row[index]])));
    return new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
  }
  if (format === "tsv") {
    const clean = (value: string | null) => guard(value).replace(/[\t\r\n]+/g, " ");
    const lines = [table.columns, ...table.rows].map((row) => row.map(clean).join("\t"));
    return new Blob([lines.join("\r\n")], { type: "text/tab-separated-values" });
  }
  const quote = (value: string | null) => `"${guard(value).replaceAll('"', '""')}"`;
  const lines = [table.columns, ...table.rows].map((row) => row.map(quote).join(","));
  return new Blob([lines.join("\r\n")], { type: "text/csv" });
}
