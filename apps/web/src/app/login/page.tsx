"use client";

import { CheckCircle2, FileText, LogIn, ScanText, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

const TEST_USERS = [
  { username: "creator1", role: "Creator" },
  { username: "creator2", role: "Creator" },
  { username: "approver1", role: "Approver" },
  { username: "lead1", role: "Creator + Approver" },
];

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api("/api/auth/login", { method: "POST", body: { username, password } });
      router.replace("/pos");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed.");
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <aside className="hidden flex-col justify-between border-r border-line bg-surface p-10 lg:flex">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <FileText className="size-6 text-accent" />
          PO Desk
          <span className="font-normal text-muted">· PEP Brands</span>
        </div>
        <div className="max-w-lg space-y-6">
          <h1 className="text-3xl font-semibold leading-tight">Purchase orders, read, checked and approved in one place.</h1>
          <ul className="space-y-4 text-sm text-muted">
            <li className="flex gap-3"><ScanText className="size-5 shrink-0 text-accent" />Upload a PO PDF — the details and line items are filled in for you.</li>
            <li className="flex gap-3"><CheckCircle2 className="size-5 shrink-0 text-accent" />Totals are checked and duplicate PO numbers are stopped before approval.</li>
            <li className="flex gap-3"><ShieldCheck className="size-5 shrink-0 text-accent" />Finance approves or rejects with a reason. Nobody can approve their own PO, and every action is recorded.</li>
          </ul>
        </div>
        <p className="text-xs text-muted">Internal tool · Enterprise Engineering</p>
      </aside>

      <main className="flex flex-col p-6 sm:p-10">
        <div className="flex justify-end"><ThemeToggle /></div>
        <div className="flex flex-1 items-center">
          <form onSubmit={onSubmit} className="w-full max-w-md space-y-5">
            <div>
              <h2 className="text-2xl font-semibold">Log in</h2>
              <p className="mt-1 text-sm text-muted">Use your PO Desk username and password.</p>
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
            <Field label="Username">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Button type="submit" variant="primary" loading={loading} icon={<LogIn className="size-4" />} className="w-full">
              Log in
            </Button>

            <div className="border-t border-line pt-5">
              <p className="mb-2 text-xs font-medium text-muted">Test accounts (password in the README)</p>
              <div className="grid grid-cols-2 gap-2">
                {TEST_USERS.map((u) => (
                  <button
                    key={u.username}
                    type="button"
                    onClick={() => setUsername(u.username)}
                    className="rounded-md border border-line px-3 py-2 text-left text-sm hover:bg-surface-2"
                  >
                    <span className="block font-medium">{u.username}</span>
                    <span className="block text-xs text-muted">{u.role}</span>
                  </button>
                ))}
              </div>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
