"use client";

import { useEffect, useState } from "react";

// Temporary hello-world page: proves the Vercel -> Render -> Supabase chain.
export default function Home() {
  const [health, setHealth] = useState<string>("checking…");

  useEffect(() => {
    fetch("/health")
      .then(async (r) => setHealth(`${r.status} ${JSON.stringify(await r.json())}`))
      .catch((e) => setHealth(`unreachable: ${e.message}`));
  }, []);

  return (
    <main className="mx-auto max-w-xl p-8 font-sans">
      <h1 className="text-2xl font-semibold">PEP Brands — PO Desk</h1>
      <p className="mt-4 text-sm text-gray-600">Backend health:</p>
      <pre className="mt-1 rounded bg-gray-100 p-3 text-xs text-gray-800">{health}</pre>
    </main>
  );
}
