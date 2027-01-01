"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/** What takes the form's place once it is sent. */
export default function Sent({ title, again, children }: { title: string; again: () => void; children: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  return (
    <div className="ct-sent" ref={box} tabIndex={-1}>
      <h2>With the editor.</h2>
      <p>“{title}” is waiting to be read. You can follow it in <Link href="/account#contributions">your account</Link>.</p>
      <button type="button" className="tp-action is-secondary" onClick={again}>{children}</button>
    </div>
  );
}
