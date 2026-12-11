import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { initials, roleLabel } from "./format";
import type { Bootstrap } from "./types";

export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span className={small ? "avatar small" : "avatar"} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function UserSwitcher({ boot, onSwitch, upward = false }: {
  boot: Bootstrap;
  onSwitch: (id: string) => void;
  upward?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const user = boot.user;
  return (
    <div className={upward ? "switcher upward" : "switcher"} ref={ref}>
      <button
        className="user-pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Signed in as ${user.name}. Switch user`}
        onClick={() => setOpen(!open)}
      >
        <Avatar name={user.name} />
        <span className="user-text">
          <strong>{user.name}</strong>
          <span>
            {user.department} - {roleLabel(user)}
          </span>
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <ul className="menu switcher-menu" role="listbox" aria-label="Switch user">
          <li className="menu-title">View the app as</li>
          {boot.users.map((person) => (
            <li key={person.id} role="option" aria-selected={person.id === user.id}>
              <button
                className="menu-item"
                onClick={() => {
                  setOpen(false);
                  if (person.id !== user.id) onSwitch(person.id);
                }}
              >
                <Avatar name={person.name} small />
                <span className="user-text">
                  <strong>{person.name}</strong>
                  <span>
                    {person.department} - {roleLabel(person)}
                  </span>
                </span>
                {person.id === user.id && <Check size={14} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
