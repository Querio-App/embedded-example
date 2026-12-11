import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BarChart3, Bookmark, LayoutDashboard, MessageSquare, Plus, Search, Shield, Bell } from "lucide-react";
import { apiUser, get, setApiUser } from "./api";
import { ProgressBar } from "./charts";
import { number, quotaTone } from "./format";
import { UserSwitcher } from "./switcher";
import type { Bootstrap } from "./types";
import { ChatScreen } from "./screens/Chat";
import { DashboardScreen } from "./screens/Dashboard";
import { SavedScreen } from "./screens/Saved";
import { AdminScreen } from "./screens/Admin";
import { AnalyticsScreen } from "./screens/Analytics";
import "./style.css";

type Page = "chat" | "dashboard" | "saved" | "admin" | "analytics";
type Route = { page: Page; chatId: string | null };

const PAGES: Page[] = ["chat", "dashboard", "saved", "admin", "analytics"];

function parseRoute(): Route {
  const [head, ...rest] = window.location.hash.replace(/^#\/?/, "").split("/");
  const page = PAGES.includes(head as Page) ? (head as Page) : "chat";
  return { page, chatId: page === "chat" && rest.length ? decodeURIComponent(rest.join("/")) : null };
}

function navigate(hash: string): void {
  window.location.hash = hash;
}

function App() {
  const [route, setRoute] = useState<Route>(parseRoute);
  const [userId, setUserId] = useState(apiUser);
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setRoute(parseRoute());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);

  const refreshBoot = useCallback(async () => {
    try {
      setBoot(await get<Bootstrap>("/api/bootstrap"));
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    setBoot(null);
    refreshBoot();
  }, [userId, refreshBoot]);

  const switchUser = (id: string) => {
    setApiUser(id);
    setUserId(id);
    if (route.chatId) navigate("#chat");
  };

  if (error && !boot) {
    return (
      <div className="boot-state" role="alert">
        <p>The app could not reach its backend: {error}</p>
        <button className="btn" onClick={refreshBoot}>Try again</button>
      </div>
    );
  }
  if (!boot) return <div className="boot-state">Loading Acme Co...</div>;

  const admin = boot.user.role === "admin";
  const restricted = (route.page === "admin" || route.page === "analytics") && !admin;
  const light = route.page === "chat";

  return (
    <div className={light ? "app light" : "app dark"}>
      <Sidebar boot={boot} route={route} light={light} onSwitch={switchUser} />
      <div className="main-col">
        {light && (
          <header className="topbar">
            <label className="search">
              <Search size={15} aria-hidden="true" />
              <span className="sr-only">Search queries and history</span>
              <input type="search" placeholder="Search queries, history..." />
            </label>
            <div className="topbar-right">
              <button className="icon-btn" aria-label="Notifications">
                <Bell size={17} />
              </button>
              <UserSwitcher boot={boot} onSwitch={switchUser} />
            </div>
          </header>
        )}
        <main className={light ? "content chat-content" : "content"} key={userId}>
          {restricted && <div className="card empty-card">This page is for admins. Switch to an admin user to view it.</div>}
          {!restricted && route.page === "chat" && <ChatScreen boot={boot} chatId={route.chatId} refreshBoot={refreshBoot} />}
          {!restricted && route.page === "dashboard" && <DashboardScreen boot={boot} />}
          {!restricted && route.page === "saved" && <SavedScreen refreshBoot={refreshBoot} />}
          {!restricted && route.page === "admin" && <AdminScreen boot={boot} />}
          {!restricted && route.page === "analytics" && <AnalyticsScreen />}
        </main>
      </div>
    </div>
  );
}

function Sidebar({ boot, route, light, onSwitch }: {
  boot: Bootstrap;
  route: Route;
  light: boolean;
  onSwitch: (id: string) => void;
}) {
  const admin = boot.user.role === "admin";
  const items: { page: Page; label: string; icon: typeof MessageSquare }[] = [
    { page: "chat", label: "Chat", icon: MessageSquare },
    { page: "dashboard", label: "My dashboard", icon: LayoutDashboard },
    { page: "saved", label: "Saved queries", icon: Bookmark },
  ];
  const adminItems: typeof items = [
    { page: "admin", label: "Admin", icon: Shield },
    { page: "analytics", label: "Usage analytics", icon: BarChart3 },
  ];
  const link = (item: (typeof items)[number]) => {
    const Icon = item.icon;
    const active = route.page === item.page;
    return (
      <a key={item.page} href={`#${item.page}`} className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined}>
        <Icon size={16} aria-hidden="true" />
        {item.label}
      </a>
    );
  };
  return (
    <aside className="sidebar">
      <a className="brand" href="#chat">
        <span className="logo" aria-hidden="true">A</span>
        <span>Acme Co</span>
        {admin && !light && <span className="admin-badge">Admin</span>}
      </a>
      {light && (
        <a className="btn primary new-chat" href="#chat">
          <Plus size={16} aria-hidden="true" /> New chat
        </a>
      )}
      <nav aria-label="Main">
        <p className="nav-label">Navigation</p>
        {items.map(link)}
        {admin && (
          <>
            <p className="nav-label">Administration</p>
            {adminItems.map(link)}
          </>
        )}
      </nav>
      {light && (
        <nav className="recent" aria-label="Recent chats">
          <p className="nav-label">Recent</p>
          {boot.chats.length === 0 && <p className="muted small pad">No chats yet.</p>}
          {boot.chats.map((chat) => (
            <a
              key={chat.id}
              href={`#chat/${encodeURIComponent(chat.id)}`}
              className={route.chatId === chat.id ? "recent-item active" : "recent-item"}
              title={chat.title}
            >
              {chat.title}
            </a>
          ))}
        </nav>
      )}
      {!light && (
        <div className="sidebar-foot">
          <div className="month-card">
            <p className="nav-label">This month</p>
            <p>
              <strong>{number(boot.quota.used)}</strong> / {number(boot.quota.limit)}
            </p>
            <ProgressBar percent={boot.quota.percent} tone={quotaTone(boot.quota.percent)} />
          </div>
          <UserSwitcher boot={boot} onSwitch={onSwitch} upward />
        </div>
      )}
    </aside>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
