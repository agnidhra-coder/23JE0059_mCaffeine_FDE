"use client";

import { FileText, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { useSession } from "./session";
import { ThemeToggle } from "./theme-toggle";

export function AppHeader() {
  const { user, logout } = useSession();
  const roleLabel = user.roles.map((r) => (r === "CREATOR" ? "Creator" : "Approver")).join(" + ");

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
      <div className="flex h-14 items-center gap-4 px-4 sm:px-6">
        <Link href="/pos" className="flex items-center gap-2 font-semibold">
          <FileText className="size-5 text-accent" />
          <span>PO Desk</span>
          <span className="hidden text-sm font-normal text-muted sm:inline">· PEP Brands</span>
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <div className="mr-2 hidden items-center gap-2 text-sm sm:flex">
            <UserRound className="size-4 text-muted" />
            <span className="font-medium">{user.displayName}</span>
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">{roleLabel}</span>
          </div>
          <ThemeToggle />
          <button
            type="button"
            onClick={logout}
            className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg"
          >
            <LogOut className="size-4" />
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
