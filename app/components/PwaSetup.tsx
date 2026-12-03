"use client";

import { useEffect } from "react";

/** Registra o service worker (só em produção, para não atrapalhar o desenvolvimento). */
export default function PwaSetup() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => { /* sem service worker o app funciona igual, só sem a página offline */ });
  }, []);
  return null;
}
