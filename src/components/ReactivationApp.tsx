"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clearImport, loadImport, saveImport } from "@/lib/client/saved-import";
import { clearAllLocalData } from "@/lib/client/store";
import type { Channel } from "@/lib/types";
import type { FromWorker, Outcome, ToWorker } from "@/workers/import.worker";
import ConfirmDelete from "./ConfirmDelete";
import DropStep from "./DropStep";
import SignIn from "./SignIn";
import Dashboard from "./Dashboard";
import WhoAreYou from "./WhoAreYou";

type Stage =
  | { name: "drop"; error?: string; notice?: string }
  | { name: "reading"; fileName: string; fileIndex: number; fileCount: number; bytes: number; totalBytes: number }
  | { name: "who"; outcome: Outcome }
  | { name: "results"; outcome: Outcome };

type Auth =
  | { state: "checking" }
  | { state: "signed_out"; notice?: string; googleError?: string | null }
  | { state: "signed_in"; email: string }
  /** No sign-in on this server (local preview): the app still works on this device only. */
  | { state: "unavailable" };

/** The browser's date order, for WhatsApp files whose dates cannot decide it. */
function localeDateOrder(): "dmy" | "mdy" {
  const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2020, 11, 25));
  const m = parts.findIndex((p) => p.type === "month");
  const d = parts.findIndex((p) => p.type === "day");
  return m >= 0 && d >= 0 && m < d ? "mdy" : "dmy";
}

export default function ReactivationApp() {
  const [stage, setStage] = useState<Stage>({ name: "drop" });
  const [quietDays, setQuietDays] = useState(30);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [auth, setAuth] = useState<Auth>({ state: "checking" });
  const worker = useRef<Worker | null>(null);

  useEffect(() => () => worker.current?.terminate(), []);

  // Coming back: show the last import from this device straight away (no upload, no AI cost).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || (auth.state !== "signed_in" && auth.state !== "unavailable")) return;
    restored.current = true;
    void loadImport().then((saved) => {
      if (!saved) return;
      setQuietDays(saved.quietDays);
      setStage((s) => (s.name === "drop" ? { name: "results", outcome: saved.outcome } : s));
    });
  }, [auth.state]);

  // Keep the dashboard on this device, so leaving the page does not lose it.
  useEffect(() => {
    if (stage.name === "results") void saveImport(stage.outcome, quietDays);
  }, [stage, quietDays]);

  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams(window.location.search);
    const googleError = params.get("signin");
    fetch("/api/me", { cache: "no-store" })
      .then(async (r) => {
        if (!alive) return;
        // Clear "?signin=…" only once its message is about to show.
        if (googleError) window.history.replaceState(null, "", "/");
        if (r.ok) {
          const d = (await r.json()) as { user: { email: string } };
          setAuth({ state: "signed_in", email: d.user.email });
        } else if (r.status === 401) {
          setAuth({ state: "signed_out", googleError });
        } else {
          setAuth({ state: "unavailable" });
        }
      })
      .catch(() => alive && setAuth({ state: "unavailable" }));
    return () => {
      alive = false;
    };
  }, []);

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    worker.current?.terminate();
    worker.current = null;
    clearAllLocalData();
    await clearImport();
    setStage({ name: "drop" });
    setAuth({ state: "signed_out", notice: "You are signed out." });
  };

  const onMessage = useCallback((e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === "progress") {
      setStage({ name: "reading", ...m });
    } else if (m.type === "result") {
      setStage(
        m.outcome.needsSelf.length ? { name: "who", outcome: m.outcome } : { name: "results", outcome: m.outcome },
      );
    } else {
      setStage({ name: "drop", error: m.message });
    }
  }, []);

  const start = (files: File[], days: number) => {
    worker.current?.terminate();
    const w = new Worker(new URL("../workers/import.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = onMessage;
    w.onerror = () => setStage({ name: "drop", error: "Something went wrong while reading the files." });
    worker.current = w;
    setQuietDays(days);
    const total = files.reduce((n, f) => n + f.size, 0);
    setStage({ name: "reading", fileName: files[0]?.name ?? "", fileIndex: 0, fileCount: files.length, bytes: 0, totalBytes: total });
    const msg: ToWorker = {
      type: "read",
      files,
      quietDays: days,
      options: {
        timeZoneOffsetMinutes: -new Date().getTimezoneOffset(),
        fallbackDateOrder: localeDateOrder(),
      },
    };
    w.postMessage(msg);
  };

  const confirmSelf = (selfNames: Partial<Record<Channel, string[]>>) => {
    const msg: ToWorker = { type: "finish", selfNames, quietDays };
    worker.current?.postMessage(msg);
  };

  const restart = () => {
    worker.current?.terminate();
    worker.current = null;
    void clearImport();
    setStage({ name: "drop" });
  };

  /**
   * Ends the reader (dropping every chat it held), wipes what this browser
   * kept and, when signed in, deletes the account and all its data on the
   * server. Only says "deleted" once the server confirms it.
   */
  const deleteEverything = async () => {
    setDeleteError(null);
    if (auth.state === "signed_in") {
      const res = await fetch("/api/account/delete", { method: "POST" }).catch(() => null);
      if (!res?.ok) {
        setConfirming(false);
        setDeleteError("We could not delete your account just now. Nothing was deleted. Please try again.");
        return;
      }
    }
    worker.current?.terminate();
    worker.current = null;
    clearAllLocalData();
    setConfirming(false);
    const notice = "Everything was deleted. Nothing about you or your chats is left in this app.";
    setStage({ name: "drop", notice });
    if (auth.state === "signed_in") setAuth({ state: "signed_out", notice });
  };

  if (auth.state === "checking") {
    return <main className="min-h-dvh" aria-busy="true" />;
  }
  const signedOut = auth.state === "signed_out";

  return (
    <main className="min-h-dvh w-full max-w-[1920px] mx-auto px-4 sm:px-10 lg:px-[50px] py-6 sm:py-10">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div className="flex items-center gap-4">
          {/* The RaynesWebSphere logo, the same file the website's menu bar uses. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- small static logo, no image service on this host */}
          <img src="/rws-logo.png" alt="RaynesWebSphere" width={130} height={114} className="h-14 w-auto object-contain" />
          <span className="text-label text-rws-gold">Lead Reactivation</span>
        </div>
        {/* Phones: the buttons share the row evenly and wrap when needed. Wider screens: one row on the right. */}
        <div className="flex flex-wrap items-center gap-2 sm:justify-end [&>button]:flex-auto [&>button]:whitespace-nowrap sm:[&>button]:flex-none">
          {auth.state === "signed_in" && (
            <span className="text-caption text-rws-text-secondary/60 hidden lg:inline mr-2">{auth.email}</span>
          )}
          {!signedOut && (stage.name === "results" || stage.name === "who") ? (
            <button type="button" className="btn-outline" onClick={restart}>
              New import
            </button>
          ) : null}
          {auth.state === "signed_in" && (
            <button type="button" className="btn-outline" onClick={signOut}>
              Sign out
            </button>
          )}
          {!signedOut && (
            <button type="button" className="btn-outline" onClick={() => setConfirming(true)}>
              Delete everything
            </button>
          )}
        </div>
      </header>

      {confirming && (
        <ConfirmDelete
          account={auth.state === "signed_in"}
          onConfirm={deleteEverything}
          onCancel={() => setConfirming(false)}
        />
      )}
      {deleteError && (
        <p role="alert" className="mb-6 text-body text-rws-gold">
          {deleteError}
        </p>
      )}

      {signedOut && <SignIn googleError={auth.googleError} notice={auth.notice} />}

      {!signedOut && stage.name === "drop" && (
        <DropStep onStart={start} error={stage.error} notice={stage.notice} defaultQuietDays={quietDays} />
      )}

      {!signedOut && stage.name === "reading" && (
        <section className="border border-rws-box-border rounded-3xl p-6 sm:p-10 lg:p-14" aria-live="polite">
          <h1 className="heading-section text-rws-text mb-3">Reading your conversations</h1>
          <p className="text-body text-rws-text-secondary/80 mb-8">
            Almost there.
          </p>
          <div
            className="progress-track mb-3"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((stage.bytes / Math.max(1, stage.totalBytes)) * 100)}
          >
            <div className="progress-fill" style={{ width: `${(stage.bytes / Math.max(1, stage.totalBytes)) * 100}%` }} />
          </div>
          <p className="text-caption text-rws-text-secondary/60">
            File {stage.fileIndex + 1} of {stage.fileCount} · {stage.fileName} · {formatBytes(stage.bytes)} of{" "}
            {formatBytes(stage.totalBytes)}
          </p>
        </section>
      )}

      {!signedOut && stage.name === "who" && <WhoAreYou questions={stage.outcome.needsSelf} onConfirm={confirmSelf} />}

      {!signedOut && stage.name === "results" && <Dashboard outcome={stage.outcome} quietDays={quietDays} />}
    </main>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
