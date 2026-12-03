"use client";

import { useState } from "react";

export default function CopyBox({ label, text, rows = 8 }: { label: string; text: string; rows?: number }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copybox">
      <div className="copyh">
        <b>{label}</b>
        <button type="button" className="btn ghost" onClick={async () => {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}>{done ? "Kopieret" : "Kopiér"}</button>
      </div>
      <textarea readOnly rows={rows} value={text} onFocus={(e) => e.currentTarget.select()} />
    </div>
  );
}
