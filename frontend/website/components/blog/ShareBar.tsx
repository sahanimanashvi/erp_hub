"use client";

import { useState } from "react";
import { Check, Link2, Linkedin, MessageCircle, Twitter } from "lucide-react";

/** Share the article: LinkedIn, X, WhatsApp, or copy its link. */
export function ShareBar({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const u = encodeURIComponent(url), t = encodeURIComponent(title);
  const btn = "grid h-10 w-10 place-items-center rounded-full border border-site-navy/10 bg-white text-site-navy/70 transition hover:border-site-blue/40 hover:text-site-blue";
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked: nothing to do */ }
  }
  return (
    <div className="flex items-center gap-2">
      <a className={btn} href={`https://www.linkedin.com/sharing/share-offsite/?url=${u}`} target="_blank" rel="noopener noreferrer" aria-label="Share on LinkedIn"><Linkedin className="h-4 w-4" /></a>
      <a className={btn} href={`https://twitter.com/intent/tweet?url=${u}&text=${t}`} target="_blank" rel="noopener noreferrer" aria-label="Share on X"><Twitter className="h-4 w-4" /></a>
      <a className={btn} href={`https://wa.me/?text=${t}%20${u}`} target="_blank" rel="noopener noreferrer" aria-label="Share on WhatsApp"><MessageCircle className="h-4 w-4" /></a>
      <button type="button" onClick={copy} className={btn} aria-label="Copy link" title={copied ? "Copied" : "Copy link"}>
        {copied ? <Check className="h-4 w-4 text-site-green" /> : <Link2 className="h-4 w-4" />}
      </button>
    </div>
  );
}
