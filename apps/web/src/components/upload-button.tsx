"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ApiError, uploadPo } from "@/lib/api";
import { Button } from "./ui";

const MAX_BYTES = 5 * 1024 * 1024;

/** Picks a PDF, uploads it, and opens the new DRAFT. The server re-checks type and size. */
export function UploadButton({ onError }: { onError: (message: string | null) => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<string | null>(null);

  async function handle(file: File | undefined) {
    if (input.current) input.current.value = "";
    if (!file) return;
    onError(null);
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      return onError("Please choose a PDF file.");
    }
    if (file.size > MAX_BYTES) return onError("That PDF is larger than 5 MB.");

    setStage("Uploading…");
    const t = setTimeout(() => setStage("Reading PDF…"), 1500);
    try {
      const po = await uploadPo(file);
      router.push(`/pos/${po.id}`);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Upload failed. Please try again.");
      setStage(null);
    } finally {
      clearTimeout(t);
    }
  }

  return (
    <>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => handle(e.target.files?.[0])} />
      <Button variant="primary" icon={<Upload className="size-4" />} loading={!!stage} onClick={() => input.current?.click()}>
        {stage ?? "Upload PO PDF"}
      </Button>
    </>
  );
}
