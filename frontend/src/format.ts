import type { User } from "./types";

export function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function shortName(name: string): string {
  return name.split(/\s+/)[0];
}

export function roleLabel(user: User): string {
  return user.role === "admin" ? "Admin" : "User";
}

export function number(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  return value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function compact(value: number): string {
  return value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
}

export function when(iso: string | null | undefined): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function seconds(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  if (value < 60) return `${value.toFixed(1)}s`;
  return `${Math.floor(value / 60)}m ${Math.round(value % 60)}s`;
}

export function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const IDENTIFIER = /(id|npi|code|zip|year|date|key|number)$/i;

export function isNumeric(value: string | null): boolean {
  return value !== null && value.trim() !== "" && Number.isFinite(Number(value));
}

export function cellText(column: string, value: string | null): string {
  if (value === null) return "";
  if (!isNumeric(value) || IDENTIFIER.test(column)) return value;
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function statusPill(status: string): { label: string; tone: string } {
  if (status === "completed") return { label: "Success", tone: "success" };
  if (status === "failed") return { label: "Failed", tone: "danger" };
  if (status === "cancelled") return { label: "Cancelled", tone: "warning" };
  return { label: "Running", tone: "info" };
}

export function quotaTone(percent: number): string {
  if (percent >= 90) return "danger";
  if (percent >= 75) return "warning";
  return "ok";
}
