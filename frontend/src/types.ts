export type Role = "admin" | "user";

export type User = {
  id: string;
  name: string;
  email: string;
  title: string;
  department: string;
  role: Role;
  monthly_quota: number;
};

export type Quota = {
  limit: number;
  used: number;
  remaining: number;
  percent: number;
  resetsAt: string;
};

export type ChatSummary = {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
};

export type TablePresentation = {
  type: "table";
  columns: string[];
  rows: (string | null)[][];
  totalRows: number;
  totalColumns: number;
  rowsTruncated: boolean;
  columnsTruncated: boolean;
  caption?: string | null;
};

export type ChartPresentation = {
  type: "chart";
  spec: Record<string, unknown>;
  title?: string | null;
  format?: string;
  fallbackMarkdown?: string;
};

export type HtmlPresentation = {
  type: "html";
  html: string;
};

export type Cell =
  | { cellId: string; kind: "table"; presentation: TablePresentation; code: string | null; sql: string[] }
  | { cellId: string; kind: "chart"; presentation: ChartPresentation; code: string | null; sql: string[] }
  | { cellId: string; kind: "html"; presentation: HtmlPresentation; code: string | null; sql: string[] };

export type TurnStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export type Turn = {
  queryId: string | null;
  runId: string | null;
  prompt: string | null;
  status: TurnStatus;
  messages: string[];
  steps: string[];
  cells: Cell[];
  answer: string | null;
  error: string | null;
  seconds: number | null;
  model: string | null;
  tokens: { input: number; output: number };
};

export type ChatSnapshot = {
  chatId: string;
  state: "opening" | "ready" | "failed" | "closed";
  error: string | null;
  turns: Turn[];
  exportable: string[];
};

export type SavedResult = {
  id: string;
  user_id: string;
  title: string;
  notebook_id: string;
  cell_id: string;
  kind: "table" | "chart" | "html";
  created_at: string;
  refreshed_at: string | null;
  snapshot: Cell | null;
  seconds?: number;
};

export type Bootstrap = {
  user: User;
  users: User[];
  quota: Quota;
  questions: string[];
  chats: ChatSummary[];
  saved: SavedResult[];
  model: string;
  workspace: { id: string; name: string };
  datasources: string[];
};

export type QueryRow = {
  id: string;
  user_id: string;
  chat_id: string | null;
  run_id: string | null;
  prompt: string;
  status: string;
  rows: number | null;
  started_at: string;
  completed_at: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  model: string | null;
  sql: string | null;
  seeded: number;
  durationSeconds: number | null;
};

export type Dashboard = {
  queriesThisMonth: number;
  quota: Quota;
  savedQueries: number;
  avgResponseSeconds: number | null;
  history: QueryRow[];
};

export type AdminUser = User & { quota: Quota; queriesThisMonth: number };

export type AuditEntry = {
  id: number;
  user_id: string;
  query_id: string | null;
  cell_id: string | null;
  format: string;
  rows: number | null;
  at: string;
  name: string;
};

export type Admin = {
  totalUsers: number;
  activeUsers30d: number;
  queriesThisMonth: number;
  avgQueriesPerUser: number | null;
  users: AdminUser[];
  alerts: { name: string; percent: number }[];
  byDepartment: { department: string; queries: number }[];
  audit: AuditEntry[];
};

export type RangeKey = "today" | "7d" | "30d" | "month" | "prev";

export type Analytics = {
  range: RangeKey;
  from: string;
  to: string;
  totalQueries: number;
  allTimeQueries: number;
  activeUsers: number;
  successRate: number | null;
  avgResponseSeconds: number | null;
  outcomes: { completed: number; failed: number; cancelled: number; running: number };
  trend: { month: string; queries: number }[];
  heatmap: number[][];
  frequent: { prompt: string; count: number }[];
  tokens: { input: number; output: number };
  seededRows: number;
};

export type ExportFormat = "csv" | "tsv" | "json";
