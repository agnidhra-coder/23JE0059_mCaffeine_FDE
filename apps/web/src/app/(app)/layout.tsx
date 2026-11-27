import { AppHeader } from "@/components/app-header";
import { SessionProvider } from "@/components/session";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <div className="min-h-screen">
        <AppHeader />
        <main className="px-4 py-6 sm:px-6">{children}</main>
      </div>
    </SessionProvider>
  );
}
