import { Component, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  Mic,
  MicOff,
  Paperclip,
  Phone,
  PhoneOff,
  SendHorizontal,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ensureOutbound, openCall, setCallMedia, signalCall, startMesh } from "@/lib/nock/live";
import { MESH_LIST } from "@/lib/nock/peers";
import { formatLinkCode } from "@/lib/nock/crypto";
import { dropInstall, readInstalls, rememberInstall, thisInstallId, thisInstallName, type LinkedInstall } from "@/lib/nock/installs";
import { fetchInstalls, forgetInstall, publishInstall } from "@/lib/nock/live";
import { buildIdentity, useNock } from "@/lib/nock/store";
import { loadBlob } from "@/lib/nock/blobs";
import { searchGifs, type GifPick } from "@/lib/nock/giphy";
import type { ChatMessage, Identity, TabId } from "@/lib/nock/types";
import { cn } from "@/lib/utils";

function monogram(name: string): string {
  const clean = (name || "").trim();
  if (!clean) return "·";
  const parts = clean.split(/\s+/);
  const letters = parts.length > 1 ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}` : clean.slice(0, 2);
  return letters.toUpperCase();
}

function shortWhen(ts: number): string {
  const delta = Date.now() - ts;
  if (delta < 60_000) return "Now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta < 86_400_000) {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

function clock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const NO_MESSAGES: ChatMessage[] = [];

function lastOf(messages: ChatMessage[] | undefined): ChatMessage | undefined {
  return messages?.[messages.length - 1];
}

function previewText(message?: ChatMessage): string {
  if (!message) return "";
  if (message.kind === "gif") return "GIF";
  if (message.kind === "image") return "Photo";
  if (message.kind === "file") return message.fileName || "File";
  return message.text;
}

function useBlobUrl(id?: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let dead = false;
    let current: string | null = null;
    void loadBlob(id)
      .then((blob) => {
        if (!blob || dead) return;
        current = URL.createObjectURL(blob);
        setUrl(current);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [id]);
  return url;
}

function Avatar({ name, group = false, className }: { name: string; group?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-11 shrink-0 place-items-center rounded-full bg-elevated text-sm font-medium text-fg",
        className,
      )}
      aria-hidden="true"
    >
      {group ? <Users className="size-5" strokeWidth={1.75} /> : monogram(name)}
    </span>
  );
}

function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 840px)");
    const apply = () => {
      const ua = navigator.userAgent;
      const handheld = /NockAndroid\/|iPhone|iPod|Windows Phone|Android.+Mobile|Mobile/i.test(ua) && !/iPad/i.test(ua);
      setPhone(handheld || media.matches);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return phone;
}

function Frame({ children }: { children: ReactNode }) {
  const phone = usePhoneLayout();
  if (phone) {
    return (
      <div className="h-full min-h-0 bg-ink text-fg">
        <main className="mx-auto flex h-full min-h-0 w-full max-w-[430px] flex-col overflow-hidden bg-ink">
          {children}
        </main>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 bg-field text-fg">
      <DeskNav />
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-ink">{children}</main>
    </div>
  );
}

function AndroidInstall({ detail = false }: { detail?: boolean }) {
  return (
    <section className={detail ? "nock-apk mt-3 rounded-3xl bg-surface p-4" : "nock-apk flex flex-col gap-2"}>
      {detail ? (
        <>
          <p className="text-sm text-subtle">Android · version 2.1.5</p>
          <p className="mt-2 text-sm text-muted">
            The phone opens this same Nock. It does not ask for an address. This device keeps its own key.
          </p>
        </>
      ) : (
        <p className="text-center text-xs text-subtle">Android · version 2.1.5</p>
      )}
      <a
        className={
          detail
            ? "press mt-4 inline-flex h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-accent-fg"
            : "press inline-flex h-11 w-full items-center justify-center rounded-full border border-line text-sm font-medium text-fg"
        }
        href="/nock.apk"
        rel="noopener"
        onClick={(event) => {
          const site = encodeURIComponent(window.location.origin);
          event.currentTarget.href = `/nock.apk?site=${site}`;
        }}
      >
        Download Nock.apk
      </a>
    </section>
  );
}

function Boot() {
  return (
    <div className="flex h-full flex-col justify-end px-6 pb-16">
      <p className="font-display text-5xl tracking-tight">Nock</p>
      <p className="mt-3 text-muted">Opening this device…</p>
    </div>
  );
}

function Onboarding() {
  const createIdentity = useNock((s) => s.createIdentity);
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [username, setUsername] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [removed] = useState(() => {
    try {
      return sessionStorage.getItem("nock-removed-note") === "1";
    } catch {
      return false;
    }
  });
  const valid = /^[a-z0-9._]{3,18}$/.test(username);

  if (linking) {
    return (
      <div className="flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <ExistingKey
          onBack={() => {
            setError(null);
            setLinking(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="flex gap-2" aria-hidden="true">
        {[0, 1, 2, 3].map((n) => (
          <span key={n} className={cn("h-1 flex-1 rounded-full", n <= step ? "bg-accent" : "bg-elevated")} />
        ))}
      </div>

      {step === 0 && (
        <div className="rise mt-10 flex flex-1 flex-col">
          <p className="text-sm text-subtle">Private mesh</p>
          <h1 className="mt-3 font-display text-4xl leading-tight tracking-tight">No phone number. Ever.</h1>
          <p className="mt-4 text-muted">
            Nock never asks for a mobile number and cannot pretend to be one. Your account is this device: a
            username, a lock of 4 to 8 characters that never leaves this device, and a friend code that does not change.
          </p>
          {removed && (
            <p className="mt-4 text-sm text-muted">
              This device was removed, so its key was deleted. Link it again, or make a new account.
            </p>
          )}
          <div className="mt-auto flex flex-col gap-3">
            <Button className="w-full" size="lg" onClick={() => setStep(1)}>
              Continue
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => setLinking(true)}>
              I already have a device key
            </Button>
            <AndroidInstall />
          </div>
        </div>
      )}

      {step === 1 && (
        <form
          className="rise mt-10 flex flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) {
              setError("Use 3–18 lowercase letters, numbers, dots, or underscores.");
              return;
            }
            setError(null);
            setStep(2);
          }}
        >
          <h1 className="font-display text-4xl leading-tight tracking-tight">What should people call you?</h1>
          <p className="mt-3 text-muted">Permanent on this device. The code, not the name, is how you are found.</p>
          <label className="mt-8 text-sm text-subtle" htmlFor="username">
            Username
          </label>
          <input
            id="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(event) => {
              setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 18));
              setError(null);
            }}
            placeholder="your name"
            className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none placeholder:text-subtle"
          />
          {error && (
            <p className="mt-3 text-sm text-muted" role="alert">
              {error}
            </p>
          )}
          <div className="mt-auto flex gap-3">
            <Button variant="ghost" className="flex-1" onClick={() => setStep(0)}>
              Back
            </Button>
            <Button className="flex-1" type="submit" disabled={!valid}>
              Continue
            </Button>
          </div>
        </form>
      )}

      {step === 2 && (
        <form
          className="rise mt-10 flex flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (passphrase.length < 4 || passphrase.length > 8) {
              setError("Use 4 to 8 characters. It never leaves this device.");
              return;
            }
            if (passphrase !== confirm) {
              setError("Those don't match.");
              return;
            }
            setError(null);
            setStep(3);
          }}
        >
          <h1 className="font-display text-4xl leading-tight tracking-tight">Choose a lock</h1>
          <p className="mt-3 text-muted">
            4 to 8 characters. This stays on this device and is not your friend code. Nock does not store it and does
            not send it.
          </p>
          <label className="mt-8 text-sm text-subtle" htmlFor="passphrase">
            Lock
          </label>
          <input
            id="passphrase"
            type="password"
            autoComplete="new-password"
            maxLength={8}
            value={passphrase}
            onChange={(event) => {
              setPassphrase(event.target.value.slice(0, 8));
              setError(null);
            }}
            className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          <label className="mt-4 text-sm text-subtle" htmlFor="passphrase-again">
            Again
          </label>
          <input
            id="passphrase-again"
            type="password"
            autoComplete="new-password"
            maxLength={8}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value.slice(0, 8));
              setError(null);
            }}
            className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          {error && (
            <p className="mt-3 text-sm text-muted" role="alert">
              {error}
            </p>
          )}
          <div className="mt-auto flex gap-3">
            <Button variant="ghost" className="flex-1" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button className="flex-1" type="submit" disabled={passphrase.length < 4 || confirm.length < 4}>
              Continue
            </Button>
          </div>
        </form>
      )}

      {step === 3 && (
        <CodeStep
          key={username}
          username={username}
          error={error}
          onError={setError}
          onBack={() => {
            setError(null);
            setStep(2);
          }}
          onFinish={(draft) => createIdentity(draft, passphrase)}
        />
      )}
    </div>
  );
}

function CodeStep({
  username,
  error,
  onError,
  onBack,
  onFinish,
}: {
  username: string;
  error: string | null;
  onError: (value: string | null) => void;
  onBack: () => void;
  onFinish: (draft: Identity) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const [draft, setDraft] = useState<Identity | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancel = false;
    void buildIdentity(username).then((result) => {
      if (cancel) return;
      if ("error" in result) onError(result.error);
      else setDraft(result);
    });
    return () => {
      cancel = true;
    };
  }, [onError, username]);

  return (
    <div className="rise mt-10 flex flex-1 flex-col">
      <h1 className="font-display text-4xl tracking-tight">Your code</h1>
      <p className="mt-3 text-muted">
        Share this. It is tied to {username} on this device and does not change. People need it to add you.
      </p>
      <div className="mt-8 flex justify-center gap-2">
        {(draft?.code ?? "····").split("").map((digit, index) => (
          <span
            key={`${digit}-${index}`}
            className="grid h-16 w-14 place-items-center rounded-2xl bg-elevated text-2xl font-medium tabular-nums"
          >
            {digit}
          </span>
        ))}
      </div>
      <p className="mt-8 text-sm text-subtle">Device key</p>
      <p className="mt-1 font-mono text-sm tracking-wide text-fg">{draft?.deviceLabel ?? "Reading hardware…"}</p>
      <p className="mt-3 text-sm text-muted">
        Mixed from this hardware profile and a private key that stays wrapped on the install. It stands in for a phone
        number.
      </p>
      {error && (
        <p className="mt-3 text-sm text-muted" role="alert">
          {error}
        </p>
      )}
      <div className="mt-auto flex gap-3">
        <Button variant="ghost" className="flex-1" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <Button
          className="flex-1"
          size="lg"
          disabled={busy || !draft}
          onClick={() => {
            if (!draft) return;
            setBusy(true);
            void onFinish(draft).then((result) => {
              setBusy(false);
              if (!result.ok) onError(result.error);
            });
          }}
        >
          {busy ? "Saving…" : "Enter Nock"}
        </Button>
      </div>
    </div>
  );
}

function TabBar() {
  const tab = useNock((s) => s.tab);
  const setTab = useNock((s) => s.setTab);
  const unread = useNock((s) => s.unread);
  const total = Object.values(unread).reduce((sum, n) => sum + n, 0);
  const items: { id: TabId; label: string; icon: typeof MessageCircle }[] = [
    { id: "chats", label: "Chats", icon: MessageCircle },
    { id: "calls", label: "Calls", icon: Phone },
    { id: "people", label: "People", icon: Users },
    { id: "you", label: "You", icon: UserRound },
  ];
  return (
    <nav
      aria-label="Primary"
      className="sticky bottom-0 z-20 grid shrink-0 grid-cols-4 border-t border-line bg-ink pb-[max(0.35rem,env(safe-area-inset-bottom))]"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const on = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={cn("press flex h-14 flex-col items-center justify-center gap-1 text-xs", on ? "text-fg" : "text-subtle")}
            aria-current={on ? "page" : undefined}
            onClick={() => setTab(item.id)}
          >
            <span className="relative">
              <Icon className="size-5" strokeWidth={1.75} />
              {item.id === "chats" && total > 0 && (
                <span className="absolute -top-1 -right-2 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-xs font-medium text-accent-fg tabular-nums">
                  {total}
                </span>
              )}
            </span>
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}

function Chats() {
  const contacts = useNock((s) => s.contacts);
  const groups = useNock((s) => s.groups);
  const messages = useNock((s) => s.messages);
  const unread = useNock((s) => s.unread);
  const openThread = useNock((s) => s.openThread);
  const deleteChat = useNock((s) => s.deleteChat);
  const setTab = useNock((s) => s.setTab);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const seen = new Set<string>();
    const people = contacts
      .filter((c) => {
        if (seen.has(c.code)) return false;
        seen.add(c.code);
        return (messages[c.code]?.length ?? 0) > 0;
      })
      .map((c) => ({ id: c.code, name: c.name, group: false }));
    const rooms = groups
      .filter((group) => (messages[group.id]?.length ?? 0) > 0)
      .map((group) => ({ id: group.id, name: group.name, group: true }));
    return [...people, ...rooms]
      .filter((row) => !needle || row.name.toLowerCase().includes(needle) || row.id.includes(needle))
      .sort((a, b) => (lastOf(messages[b.id])?.ts ?? 0) - (lastOf(messages[a.id])?.ts ?? 0));
  }, [contacts, groups, messages, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="px-5 pt-6 pb-3">
        <p className="text-sm text-subtle">Nock</p>
        <h1 className="font-display text-4xl tracking-tight">Chats</h1>
      </header>
      {contacts.length > 0 && (
        <div className="px-5 pb-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            aria-label="Search chats"
            className="h-11 w-full rounded-full bg-elevated px-4 text-base outline-none placeholder:text-subtle"
          />
        </div>
      )}
      <div className="scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {rows.length === 0 ? (
          <div className="px-3 pt-10">
            <h2 className="font-display text-3xl tracking-tight">
              {contacts.length === 0 ? "No threads yet" : query ? "No matches" : "No chats yet"}
            </h2>
            <p className="mt-3 max-w-xs text-muted">
              {contacts.length === 0
                ? "Add someone with their 4-digit code. A phone number will not reach them."
                : query
                  ? "Try a name or a code."
                  : "People you add stay in People. A chat shows up here after the first message."}
            </p>
            {contacts.length === 0 && (
              <Button className="mt-6" onClick={() => setTab("people")}>
                Add a code
              </Button>
            )}
          </div>
        ) : (
          <ul>
            {rows.map((person) => {
              const last = lastOf(messages[person.id]);
              const count = unread[person.id] ?? 0;
              return (
                <li key={person.id} className="flex items-center">
                  <button
                    type="button"
                    onClick={() => openThread(person.id)}
                    className="press flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface"
                  >
                    <Avatar name={person.name} group={person.group} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate font-medium">{person.name}</span>
                        <span className="shrink-0 text-xs text-subtle tabular-nums">
                          {last ? shortWhen(last.ts) : ""}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-3">
                        <span className="truncate text-sm text-muted">{previewText(last)}</span>
                        {count > 0 && (
                          <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-medium text-accent-fg tabular-nums">
                            {count}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="press grid size-11 shrink-0 place-items-center text-subtle"
                    aria-label={`Delete chat with ${person.name}`}
                    onClick={() => deleteChat(person.id)}
                  >
                    <Trash2 className="size-4" strokeWidth={1.75} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

const Bubble = memo(function Bubble({
  message,
  mine,
  showMeta,
  showName,
  mineName,
}: {
  message: ChatMessage;
  mine: boolean;
  showMeta: boolean;
  showName: boolean;
  mineName: string;
}) {
  const blob = useBlobUrl(message.fileId);
  const frame = mine ? "rounded-br-md bg-accent text-accent-fg" : "rounded-bl-md bg-elevated text-fg";
  const who = message.sender || (mine ? mineName : "Someone");
  return (
    <li className={cn("bubble-in flex", mine ? "justify-end" : "justify-start")}>
      <div className="max-w-[80%]">
        {message.kind === "gif" && message.gif ? (
          <img
            src={message.gif.url}
            alt=""
            width={message.gif.w}
            height={message.gif.h}
            decoding="async"
            loading="lazy"
            className={cn("max-h-52 rounded-2xl bg-elevated object-cover", mine ? "rounded-br-md" : "rounded-bl-md")}
          />
        ) : message.kind === "image" && blob ? (
          <img src={blob} alt="" decoding="async" className={cn("max-h-64 rounded-2xl object-cover", mine ? "rounded-br-md" : "rounded-bl-md")} />
        ) : message.kind === "file" ? (
          <a
            href={blob ?? undefined}
            download={message.fileName}
            className={cn("block rounded-2xl px-3.5 py-2.5 text-sm", frame)}
          >
            {message.fileName || "File"}
          </a>
        ) : (
          <p className={cn("rounded-2xl px-3.5 py-2.5 text-sm leading-snug break-words", frame)}>{message.text}</p>
        )}
        {showName && <p className={cn("mt-1 px-1 text-xs font-medium", mine && "text-right")}>{who}</p>}
        {showMeta && (
          <p className={cn("mt-1 px-1 text-xs text-subtle tabular-nums", mine && "text-right")}>
            {shortWhen(message.ts)}
            {mine && message.delivery === "sealed" ? " · Sealed" : ""}
            {mine && message.delivery === "device" ? " · On device" : ""}
            {mine && message.delivery === "pending" ? " · Sending" : ""}
            {mine && message.delivery === "held" ? " · Held here" : ""}
          </p>
        )}
      </div>
    </li>
  );
});

function GifSheet({ onClose, onPick }: { onClose: () => void; onPick: (gif: GifPick) => void }) {
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<GifPick[]>([]);
  useEffect(() => {
    let dead = false;
    const timer = window.setTimeout(() => {
      void searchGifs(query).then((next) => {
        if (!dead) setGifs(next);
      });
    }, 280);
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
  }, [query]);
  return (
    <div className="border-t border-line bg-ink px-3 py-3">
      <div className="flex items-center gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search Giphy"
          aria-label="Search Giphy"
          className="h-11 min-w-0 flex-1 rounded-full bg-elevated px-4 text-base outline-none placeholder:text-subtle"
        />
        <Button variant="ghost" className="h-11 px-3" onClick={onClose}>
          Close
        </Button>
      </div>
      <div className="scroll mt-3 grid max-h-56 grid-cols-3 gap-2 overflow-y-auto">
        {gifs.map((gif) => (
          <button key={gif.id} type="button" className="press overflow-hidden rounded-xl bg-elevated" onClick={() => onPick(gif)}>
            <img src={gif.preview} alt="" decoding="async" className="aspect-square w-full object-cover" />
          </button>
        ))}
      </div>
      <p className="mt-2 text-center text-xs text-subtle">Powered by GIPHY</p>
    </div>
  );
}

function Thread() {
  const code = useNock((s) => s.thread);
  const contact = useNock((s) => s.contacts.find((c) => c.code === code));
  const group = useNock((s) => s.groups.find((row) => row.id === code));
  const contacts = useNock((s) => s.contacts);
  const mineName = useNock((s) => s.identity?.username ?? "You");
  const messages = useNock((s) => (code ? (s.messages[code] ?? NO_MESSAGES) : NO_MESSAGES));
  const typing = useNock((s) => s.typing === code);
  const direct = useNock((s) => (code ? s.direct[code] : false));
  const openThread = useNock((s) => s.openThread);
  const send = useNock((s) => s.send);
  const sendGif = useNock((s) => s.sendGif);
  const sendFile = useNock((s) => s.sendFile);
  const startCall = useNock((s) => s.startCall);
  const deleteChat = useNock((s) => s.deleteChat);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [gifs, setGifs] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, typing]);

  if ((!contact && !group) || !code) return null;
  const title = group?.name ?? contact?.name ?? "";
  const transport = group
    ? `Group · ${group.members.length} ${group.members.length === 1 ? "person" : "people"}`
    : contact?.kind === "mesh"
      ? "On this device · sealed at rest"
      : direct
        ? "Direct · end to end"
        : "Sealed relay · end to end";

  const attach = (file: File | undefined) => {
    if (!file) return;
    setNote(null);
    void sendFile(file).then((error) => {
      if (error) setNote(error);
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-line px-2 py-2">
        <Button variant="quiet" size="icon" aria-label="Back to chats" onClick={() => openThread(null)}>
          <ArrowLeft className="size-5" strokeWidth={1.75} />
        </Button>
        <Avatar name={title} group={Boolean(group)} className="size-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{title}</p>
          <p className="flex items-center gap-1 truncate text-xs text-subtle">
            <Lock className="size-3" strokeWidth={1.75} />
            {!group && <span className="tabular-nums">{contact?.code}</span>}
            {!group && <span aria-hidden="true">·</span>}
            <span className="truncate">{transport}</span>
          </p>
        </div>
        {contact?.kind === "direct" && (
          <Button variant="quiet" size="icon" aria-label="Voice call" onClick={() => startCall()}>
            <Phone className="size-5" strokeWidth={1.75} />
          </Button>
        )}
        {group && (
          <Button
            variant="quiet"
            size="icon"
            aria-label="People in this group"
            aria-pressed={peopleOpen}
            onClick={() => setPeopleOpen((open) => !open)}
          >
            <Users className="size-5" strokeWidth={1.75} />
          </Button>
        )}
      </header>
      {group && peopleOpen && (
        <div className="border-b border-line px-4 py-3">
          <p className="text-sm text-subtle">In this group</p>
          <ul className="mt-2">
            <li className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <span className="truncate font-medium">{mineName}</span>
              <span className="shrink-0 text-subtle">You</span>
            </li>
            {group.members.map((member) => {
              const person = contacts.find((row) => row.code === member);
              return (
                <li key={member} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="truncate">{person?.name || `nock:${member}`}</span>
                  <span className="shrink-0 tabular-nums text-subtle">{member}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div ref={scroller} className="scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <p className="mx-auto mt-8 max-w-xs text-center text-sm text-subtle">
            This thread is empty. What you send is sealed before it is stored.
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {messages.map((message, index) => {
            const next = messages[index + 1];
            return (
              <Bubble
                key={message.id}
                message={message}
                mine={message.from === "me"}
                showMeta={!next || next.from !== message.from}
                showName={Boolean(group)}
                mineName={mineName}
              />
            );
          })}
        </ul>
        {typing && (
          <div className="mt-3 flex w-fit gap-1 rounded-2xl bg-elevated px-3 py-3" aria-label="Typing">
            <span className="dot size-1.5 rounded-full bg-muted" />
            <span className="dot size-1.5 rounded-full bg-muted" />
            <span className="dot size-1.5 rounded-full bg-muted" />
          </div>
        )}
      </div>
      {confirm ? (
        <div className="border-t border-line px-4 py-3">
          <p className="text-sm text-muted">Delete this chat? {title} stays in People.</p>
          <div className="mt-3 flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="danger" className="flex-1" onClick={() => deleteChat(code)}>
              Delete chat
            </Button>
          </div>
        </div>
      ) : (
        <div className="border-t border-line">
          {gifs && (
            <GifSheet
              onClose={() => setGifs(false)}
              onPick={(gif) => {
                setGifs(false);
                void sendGif(gif);
              }}
            />
          )}
          {note && <p className="px-4 pt-2 text-sm text-muted">{note}</p>}
          <form
            className="flex items-center gap-1 px-2 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            onSubmit={(event) => {
              event.preventDefault();
              const next = text;
              setText("");
              void send(next);
            }}
          >
            <button type="button" className="press grid size-10 place-items-center text-subtle" aria-label="Delete chat" onClick={() => setConfirm(true)}>
              <Trash2 className="size-4" strokeWidth={1.75} />
            </button>
            <button type="button" className="press grid size-10 place-items-center text-subtle" aria-label="Send a picture" onClick={() => imageRef.current?.click()}>
              <ImageIcon className="size-4" strokeWidth={1.75} />
            </button>
            <button type="button" className="press grid size-10 place-items-center text-subtle" aria-label="Send a file" onClick={() => fileRef.current?.click()}>
              <Paperclip className="size-4" strokeWidth={1.75} />
            </button>
            <button type="button" className="press grid h-10 place-items-center px-1 text-xs font-medium text-subtle" aria-label="Send a GIF" onClick={() => setGifs((open) => !open)}>
              GIF
            </button>
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={`Message ${title.split(" ")[0]}`}
              aria-label={`Message ${title}`}
              className="h-11 min-w-0 flex-1 rounded-full bg-elevated px-4 text-base outline-none placeholder:text-subtle"
            />
            <Button size="icon" type="submit" disabled={!text.trim()} aria-label="Send">
              <SendHorizontal className="size-4" strokeWidth={1.75} />
            </Button>
            <input
              ref={imageRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                attach(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(event) => {
                attach(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </form>
        </div>
      )}
    </div>
  );
}

function Calls() {
  const calls = useNock((s) => s.calls);
  const openThread = useNock((s) => s.openThread);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="px-5 pt-6 pb-4">
        <p className="text-sm text-subtle">This device</p>
        <h1 className="font-display text-4xl tracking-tight">Calls</h1>
      </header>
      <div className="scroll min-h-0 flex-1 overflow-y-auto px-3">
        {calls.length === 0 ? (
          <div className="px-3 pt-8">
            <h2 className="font-display text-3xl tracking-tight">No calls yet</h2>
            <p className="mt-3 max-w-xs text-muted">
              Open a chat and tap the phone. It uses this device's microphone, not a phone line.
            </p>
          </div>
        ) : (
          <ul>
            {calls.map((call) => (
              <li key={call.id}>
                <button
                  type="button"
                  onClick={() => openThread(call.code)}
                  className="press flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface"
                >
                  <span className="grid size-11 place-items-center rounded-full bg-elevated text-fg">
                    <Phone className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{call.name}</span>
                    <span className="text-sm text-muted">
                      Voice · {clock(call.durationSec)}
                    </span>
                  </span>
                  <span className="text-xs text-subtle tabular-nums">{shortWhen(call.startedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function People() {
  const contacts = useNock((s) => s.contacts);
  const groups = useNock((s) => s.groups);
  const addByCode = useNock((s) => s.addByCode);
  const createGroup = useNock((s) => s.createGroup);
  const openThread = useNock((s) => s.openThread);
  const removeContact = useNock((s) => s.removeContact);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [groupError, setGroupError] = useState<string | null>(null);
  const saved = contacts.filter((person, index) => person.kind === "direct" && contacts.findIndex((row) => row.code === person.code) === index);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="px-5 pt-6 pb-2">
        <p className="text-sm text-subtle">Add by code</p>
        <h1 className="font-display text-4xl tracking-tight">People</h1>
      </header>
      <form
        className="px-5 pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          void addByCode(code).then((message) => {
            setBusy(false);
            if (message) setError(message);
            else setCode("");
          });
        }}
      >
        <label htmlFor="friend-code" className="text-sm text-subtle">
          Their 4-digit code
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="friend-code"
            inputMode="numeric"
            autoComplete="off"
            value={code}
            onChange={(event) => {
              setCode(event.target.value.replace(/\D/g, "").slice(0, 4));
              setError(null);
            }}
            placeholder="0000"
            className="h-12 min-w-0 flex-1 rounded-2xl bg-elevated px-4 text-center text-xl tracking-widest tabular-nums outline-none placeholder:text-subtle"
          />
          <Button type="submit" disabled={code.length !== 4 || busy} className="px-6">
            Add
          </Button>
        </div>
        {error && (
          <p className="mt-3 text-sm text-muted" role="status">
            {error}
          </p>
        )}
      </form>
      <div className="px-5 pt-4">
        {making ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const message = createGroup(groupName, picked);
              if (message) setGroupError(message);
              else {
                setMaking(false);
                setGroupName("");
                setPicked([]);
                setGroupError(null);
              }
            }}
          >
            <label htmlFor="group-name" className="text-sm text-subtle">
              Group name
            </label>
            <input
              id="group-name"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value.slice(0, 32))}
              placeholder="Saturday"
              className="mt-2 h-12 w-full rounded-2xl bg-elevated px-4 text-base outline-none placeholder:text-subtle"
            />
            <ul className="mt-3">
              {saved.map((person) => (
                <li key={person.code}>
                  <label className="flex items-center gap-3 rounded-2xl px-1 py-2 text-sm">
                    <input
                      type="checkbox"
                      checked={picked.includes(person.code)}
                      onChange={() =>
                        setPicked((current) =>
                          current.includes(person.code) ? current.filter((code) => code !== person.code) : [...current, person.code],
                        )
                      }
                    />
                    <span className="truncate">{person.name}</span>
                    <span className="ml-auto tabular-nums text-subtle">{person.code}</span>
                  </label>
                </li>
              ))}
            </ul>
            {saved.length === 0 && <p className="mt-2 text-sm text-muted">Add someone with their code first.</p>}
            {groupError && <p className="mt-2 text-sm text-muted">{groupError}</p>}
            <div className="mt-3 flex gap-2">
              <Button variant="ghost" type="button" className="flex-1" onClick={() => setMaking(false)}>
                Cancel
              </Button>
              <Button type="submit" className="flex-1">
                Create
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="ghost" onClick={() => setMaking(true)}>
            New group
          </Button>
        )}
      </div>
      <div className="scroll min-h-0 flex-1 overflow-y-auto px-3 pt-6 pb-4">
        <p className="px-2 text-sm text-subtle">Groups</p>
        {groups.length === 0 ? (
          <p className="mt-2 px-2 text-sm text-muted">A group sends one message, sealed separately to each person.</p>
        ) : (
          <ul className="mt-2">
            {groups.map((room) => (
              <li key={room.id}>
                <button
                  type="button"
                  onClick={() => openThread(room.id)}
                  className="press flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface"
                >
                  <Avatar name={room.name} group />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{room.name}</span>
                    <span className="text-sm text-muted">{room.members.length} people</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-6 px-2 text-sm text-subtle">Contacts</p>
        {saved.length === 0 ? (
          <p className="mt-2 px-2 text-sm text-muted">A 4-digit code saves here, even before the first message.</p>
        ) : (
          <ul className="mt-2">
            {saved.map((person) => (
              <li key={person.code} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openThread(person.code)}
                  className="press flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface"
                >
                  <Avatar name={person.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{person.name}</span>
                    <span className="text-sm text-muted tabular-nums">nock:{person.code}</span>
                  </span>
                </button>
                <Button variant="ghost" className="h-9 px-3" onClick={() => removeContact(person.code)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-6 px-2 text-sm text-subtle">Listening on this mesh</p>
        <ul className="mt-2">
          {MESH_LIST.map((person) => (
            <li key={person.code}>
              <button
                type="button"
                onClick={() => setCode(person.code)}
                className="press flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface"
              >
                <Avatar name={person.name} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{person.name}</span>
                    {person.presence === "online" && <span className="size-1.5 rounded-full bg-ok" aria-label="Online" />}
                  </span>
                  <span className="block truncate text-sm text-muted">
                    {person.about}
                    {person.presence === "away" ? " · Away" : ""}
                  </span>
                </span>
                <span className="font-mono text-sm text-fg tabular-nums">{person.code}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="px-2 pt-2 text-sm text-subtle">Tap a code to fill it, then add. You still need the digits.</p>
      </div>
    </div>
  );
}

function ExistingKey({ onBack }: { onBack?: () => void }) {
  const adoptDevice = useNock((s) => s.adoptDevice);
  const [pairing, setPairing] = useState("");
  const [pass, setPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="flex flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        void adoptDevice(pairing, pass).then((result) => {
          setBusy(false);
          if (!result.ok) setError(result.error);
        });
      }}
    >
      <h1 className="font-display text-4xl leading-tight tracking-tight">Use your key</h1>
      <p className="mt-3 text-muted">
        Enter the 8-character link code from the other Nock and the same lock. This install then uses that device key.
      </p>
      <label className="mt-8 text-sm text-subtle" htmlFor="link-code">
        Link code
      </label>
      <input
        id="link-code"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        value={pairing}
        onChange={(event) => {
          setPairing(event.target.value.toUpperCase().slice(0, 11));
          setError(null);
        }}
        placeholder="ABCD EFGH"
        className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base tracking-widest text-fg uppercase outline-none"
      />
      <label className="mt-4 text-sm text-subtle" htmlFor="link-pass">
        Lock
      </label>
      <input
        id="link-pass"
        type="password"
        autoComplete="current-password"
        maxLength={8}
        value={pass}
        onChange={(event) => {
          setPass(event.target.value.slice(0, 8));
          setError(null);
        }}
        className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
      />
      {error && (
        <p className="mt-3 text-sm text-muted" role="alert">
          {error}
        </p>
      )}
      <div className="mt-auto flex gap-3">
        {onBack && (
          <Button variant="ghost" className="flex-1" onClick={onBack} disabled={busy}>
            Back
          </Button>
        )}
        <Button
          className="flex-1"
          type="submit"
          disabled={busy || pass.length < 4 || pairing.replace(/\s/g, "").length < 8}
        >
          {busy ? "Opening…" : "Use this key"}
        </Button>
      </div>
    </form>
  );
}

function ShareKey() {
  const shareDevice = useNock((s) => s.shareDevice);
  const [pass, setPass] = useState("");
  const [pairing, setPairing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const make = () => {
    setBusy(true);
    setError(null);
    void shareDevice(pass).then((result) => {
      setBusy(false);
      if (result.ok) setPairing(result.pairing);
      else setError(result.error);
    });
  };

  return (
    <section className="mt-3 rounded-3xl bg-surface p-4">
      <p className="text-sm text-subtle">Same key on another Nock</p>
      {pairing ? (
        <>
          <p className="mt-3 font-mono text-2xl tracking-widest">{formatLinkCode(pairing)}</p>
          <p className="mt-3 text-sm text-muted">
            Enter this code on the other Nock with the same lock. It lasts 15 minutes. A code is never issued twice.
          </p>
          {error && (
            <p className="mt-3 text-sm text-muted" role="alert">
              {error}
            </p>
          )}
          <Button className="mt-3" type="button" variant="ghost" disabled={busy || pass.length < 4} onClick={make}>
            {busy ? "Sealing…" : "New link code"}
          </Button>
        </>
      ) : (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            make();
          }}
        >
          <p className="text-sm text-muted">
            Confirm the lock to make a link code. The other Nock only needs that code. It is tied to its own address,
            and it will never match another code.
          </p>
          <input
            type="password"
            autoComplete="current-password"
            maxLength={8}
            value={pass}
            onChange={(event) => setPass(event.target.value.slice(0, 8))}
            placeholder="Lock"
            className="mt-3 h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          {error && (
            <p className="mt-3 text-sm text-muted" role="alert">
              {error}
            </p>
          )}
          <Button className="mt-3" type="submit" disabled={busy || pass.length < 4}>
            {busy ? "Sealing…" : "Make a link code"}
          </Button>
        </form>
      )}
    </section>
  );
}

function ShellUpdate() {
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const bridge = (window as Window & { NockBridge?: { updateStatus?: () => string } }).NockBridge;
    if (!bridge?.updateStatus) return;
    const read = () => setNext(bridge.updateStatus?.() || "");
    read();
    const timer = window.setInterval(read, 15000);
    return () => window.clearInterval(timer);
  }, []);

  if (!next) return null;

  return (
    <div className="mx-5 mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3">
      <p className="text-sm">Nock {next} is ready.</p>
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          (window as Window & { NockBridge?: { updateNow?: () => void } }).NockBridge?.updateNow?.();
        }}
      >
        {busy ? "Updating…" : "Update now"}
      </Button>
    </div>
  );
}

function LinkedDevices() {
  const identity = useNock((s) => s.identity);
  const [rows, setRows] = useState<LinkedInstall[]>([]);
  const self = thisInstallId();

  useEffect(() => {
    const local = rememberInstall();
    setRows(local);
    if (!identity) return;
    void useNock.getState().releaseIfRevoked().then(async (gone) => {
      if (gone) return;
      const ok = await publishInstall(identity.code, identity.deviceId, self, thisInstallName());
      if (!ok) return;
      const remote = await fetchInstalls(identity.code, identity.deviceId);
      if (!remote) return;
      setRows(rememberInstall(remote));
    });
  }, [identity, self]);

  if (!identity) return null;

  return (
    <section className="mt-3 rounded-3xl bg-surface p-4">
      <p className="text-sm text-subtle">Linked devices</p>
      <ul className="mt-3 space-y-2">
        {(rows.length > 0 ? rows : readInstalls()).map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3">
            <span className="text-sm">
              {row.name}
              {row.id === self ? <span className="text-subtle"> · this one</span> : null}
            </span>
            {row.id !== self && (
              <Button
                variant="ghost"
                className="h-9 px-3"
                onClick={() => {
                  setRows(dropInstall(row.id));
                  void forgetInstall(identity.code, identity.deviceId, row.id);
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">
        These use the same device key. Remove deletes the key on that device the next time it opens Nock. It can be linked again after that.
      </p>
    </section>
  );
}

function ChangeLock() {
  const changeLock = useNock((s) => s.changeLock);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const clip = (value: string) => value.slice(0, 8);

  return (
    <section className="mt-3 rounded-3xl bg-surface p-4">
      <p className="text-sm text-subtle">Change the lock</p>
      <p className="mt-2 text-sm text-muted">4 to 8 characters. Not the friend code. It stays on this device.</p>
      {done ? (
        <p className="mt-3 text-sm text-fg">Lock updated. It stays on this device.</p>
      ) : (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (next !== again) {
              setError("Those don't match.");
              return;
            }
            setBusy(true);
            setError(null);
            void changeLock(current, next).then((result) => {
              setBusy(false);
              if (result.ok) {
                setDone(true);
                setCurrent("");
                setNext("");
                setAgain("");
              } else setError(result.error);
            });
          }}
        >
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
            placeholder="Current lock"
            className="h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            maxLength={8}
            value={next}
            onChange={(event) => setNext(clip(event.target.value))}
            placeholder="New lock"
            className="h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          <input
            type="password"
            autoComplete="new-password"
            maxLength={8}
            value={again}
            onChange={(event) => setAgain(clip(event.target.value))}
            placeholder="Again"
            className="h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
          {error && (
            <p className="text-sm text-muted" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || current.length < 4 || next.length < 4 || next !== again}>
            {busy ? "Sealing…" : "Change lock"}
          </Button>
        </form>
      )}
    </section>
  );
}

function You() {
  const identity = useNock((s) => s.identity);
  const sealOk = useNock((s) => s.sealOk);
  const checkSeal = useNock((s) => s.checkSeal);
  const lock = useNock((s) => s.lock);
  const [copied, setCopied] = useState(false);
  if (!identity) return null;

  return (
    <div className="scroll min-h-0 flex-1 overflow-y-auto px-5 pt-6 pb-8">
      <p className="text-sm text-subtle">This device</p>
      <h1 className="font-display text-4xl tracking-tight">You</h1>
      <div className="mt-6 flex items-center gap-4">
        <Avatar name={identity.username} className="size-16 text-lg" />
        <div>
          <p className="text-lg font-medium">{identity.username}</p>
          <p className="text-sm text-muted tabular-nums">nock:{identity.code}</p>
        </div>
      </div>

      <section className="mt-8 rounded-3xl bg-surface p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-subtle">Friend code</p>
            <p className="mt-2 flex gap-2">
              {identity.code.split("").map((digit, index) => (
                <span
                  key={`${digit}${index}`}
                  className="grid size-12 place-items-center rounded-xl bg-elevated text-xl font-medium tabular-nums"
                >
                  {digit}
                </span>
              ))}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Copy code"
            onClick={() => {
              void navigator.clipboard.writeText(identity.code).then(
                () => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                },
                () => setCopied(false),
              );
            }}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </Button>
        </div>
        <p className="mt-4 text-sm text-muted">
          Permanent. Give someone these four digits. Do not give them a phone number — you don't have one here.
        </p>
      </section>

      <section className="mt-3 rounded-3xl bg-surface p-4">
        <p className="text-sm text-subtle">Device key</p>
        <p className="mt-2 font-mono text-sm tracking-wide">{identity.deviceLabel}</p>
        <p className="mt-3 text-sm text-muted">
          This key stays on this device. It is not a phone number, and it is not shared with another device.
        </p>
      </section>

      <section className="mt-3 rounded-3xl bg-surface p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted" strokeWidth={1.75} />
          <p className="text-sm font-medium">How messages are sealed</p>
        </div>
        <ul className="mt-3 space-y-2 text-sm text-muted">
          <li>The private key is wrapped with a lock of 4 to 8 characters. That lock is not stored and is not sent.</li>
          <li>Each message is signed. A saved contact's key is pinned, so a lookalike cannot take their place.</li>
          <li>Text is AES-GCM. The relay only stores ciphertext, if a direct link is down.</li>
          <li>Chats on this device are sealed with a random key that lives inside the same wrap.</li>
          <li>Voice uses the direct line when it is up. It is not sealed the way a message is.</li>
        </ul>
        <Button variant="ghost" className="mt-4" onClick={() => void checkSeal()}>
          {sealOk === null ? "Check the seal" : sealOk ? "Seal holds" : "Seal failed"}
        </Button>
        <Button variant="ghost" className="mt-2" onClick={() => lock()}>
          Lock this device
        </Button>
      </section>
      <ChangeLock />
      <AndroidInstall detail />
    </div>
  );
}

function CallScreen() {
  const call = useNock((s) => s.call);
  const contactKind = useNock((s) => s.contacts.find((c) => c.code === call?.code)?.kind);
  const endCall = useNock((s) => s.endCall);
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  const [mediaNote, setMediaNote] = useState<string | null>(null);
  const remoteStream = useNock((s) => s.remoteStream);
  const audioRef = useRef<HTMLAudioElement>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mutedRef = useRef(false);

  useEffect(() => {
    mutedRef.current = muted;
    const audio = streamRef.current?.getAudioTracks()[0];
    if (audio) audio.enabled = !muted;
  }, [muted]);

  useEffect(() => {
    if (!call) return;
    const started = call.startedAt;
    const id = window.setInterval(() => setElapsed(Math.max(0, Math.round((Date.now() - started) / 1000))), 500);
    return () => window.clearInterval(id);
  }, [call]);

  useEffect(() => {
    const code = call?.code;
    if (!code) return;
    let dead = false;
    let started = false;
    let ctx: AudioContext | null = null;
    let raf = 0;
    let repeat = 0;
    const timer = window.setTimeout(() => {
      if (dead) return;
      started = true;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      openCall(code);
      signalCall(code, "voice");
      repeat = window.setInterval(() => {
        if (!dead) signalCall(code, "voice");
      }, 2000);
      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          if (dead) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          streamRef.current = stream;
          const audio = stream.getAudioTracks()[0];
          if (audio) audio.enabled = !mutedRef.current;
          setCallMedia(code, stream);
          if (!audio || reduced) return;
          ctx = new AudioContext();
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) sum += data[i] ?? 0;
            const level = sum / data.length / 255;
            const bars = barsRef.current?.children;
            if (bars) {
              for (let i = 0; i < bars.length; i += 1) {
                const wobble = 0.25 + ((i % 3) + 1) * 0.12;
                const h = mutedRef.current ? 0.18 : Math.min(1, 0.2 + level * wobble * 3.2);
                (bars[i] as HTMLElement).style.transform = `scaleY(${h})`;
              }
            }
            raf = requestAnimationFrame(tick);
          };
          tick();
        } catch {
          if (!dead) setMediaNote("The microphone stayed off. The other person can still hear if their side is up.");
        }
      })();
    }, 60);
    return () => {
      dead = true;
      window.clearTimeout(timer);
      window.clearInterval(repeat);
      cancelAnimationFrame(raf);
      void ctx?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (!started) return;
      setCallMedia(code, null);
      signalCall(code, "end");
    };
  }, [call?.code]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = remoteStream;
    el.muted = false;
    if (remoteStream) {
      const play = () => void el.play().catch(() => undefined);
      play();
      const tracks = remoteStream.getAudioTracks();
      for (const track of tracks) track.onunmute = play;
      return () => {
        for (const track of tracks) track.onunmute = null;
      };
    }
  }, [remoteStream]);

  if (!call) return null;
  const live = Boolean(remoteStream);

  return (
    <div className="relative flex h-full flex-col bg-field">
      <audio ref={audioRef} autoPlay playsInline />
      <div className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
        <Avatar name={call.name} className="size-24 text-2xl" />
        <h1 className="mt-5 font-display text-4xl tracking-tight">{call.name}</h1>
        <p className="mt-2 text-sm text-muted">Voice · {live ? "live" : "ringing"}</p>
        <p className="mt-6 font-mono text-3xl tabular-nums">{clock(elapsed)}</p>
        <div ref={barsRef} className="mt-8 flex h-16 items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: 7 }).map((_, index) => (
            <span key={index} className="h-12 w-1.5 origin-center rounded-full bg-accent" style={{ transform: "scaleY(0.2)" }} />
          ))}
        </div>
        {mediaNote && <p className="mt-6 max-w-xs text-sm text-subtle">{mediaNote}</p>}
        {contactKind === "mesh" && (
          <p className="mt-6 max-w-xs text-sm text-subtle">
            {call.name.split(" ")[0]} is on the local mesh. A second device on your code completes a live pair.
          </p>
        )}
      </div>
      <div className="flex items-center justify-center gap-5 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <Button
          variant="ghost"
          size="icon"
          className="size-14"
          aria-pressed={muted}
          aria-label={muted ? "Unmute" : "Mute"}
          onClick={() => setMuted((value) => !value)}
        >
          {muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
        </Button>
        <Button variant="danger" size="icon" className="size-14" aria-label="End call" onClick={endCall}>
          <PhoneOff className="size-5" />
        </Button>
      </div>
    </div>
  );
}

function DeskNav() {
  const tab = useNock((s) => s.tab);
  const setTab = useNock((s) => s.setTab);
  const phase = useNock((s) => s.phase);
  const identity = useNock((s) => s.identity);
  const items: { id: TabId; label: string; icon: typeof MessageCircle }[] = [
    { id: "chats", label: "Chats", icon: MessageCircle },
    { id: "calls", label: "Calls", icon: Phone },
    { id: "people", label: "People", icon: Users },
    { id: "you", label: "You", icon: UserRound },
  ];
  return (
    <nav className="flex w-64 shrink-0 flex-col border-r border-line bg-ink px-4 py-8" aria-label="Primary">
      <p className="px-3 font-display text-4xl tracking-tight">Nock</p>
      <p className="mt-2 px-3 text-sm text-muted">This device is the account. No sign-in.</p>
      {identity && phase === "ready" && (
        <p className="mt-4 px-3 text-sm tabular-nums text-subtle">nock:{identity.code}</p>
      )}
      {phase === "ready" && (
        <div className="mt-8 flex flex-col gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            const on = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={cn(
                  "press flex h-11 items-center gap-3 rounded-2xl px-3 text-sm",
                  on ? "bg-elevated text-fg" : "text-muted",
                )}
                aria-current={on ? "page" : undefined}
                onClick={() => setTab(item.id)}
              >
                <Icon className="size-5" strokeWidth={1.75} />
                {item.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-auto">
        <AndroidInstall />
      </div>
    </nav>
  );
}

function DeskEmpty() {
  const identity = useNock((s) => s.identity);
  return (
    <div className="flex h-full flex-col items-center justify-center px-10 text-center">
      <p className="font-display text-5xl tracking-tight">Nock</p>
      <p className="mt-3 max-w-sm text-muted">
        {identity ? `Pick a chat, or share nock:${identity.code}.` : "Choose a chat."}
      </p>
    </div>
  );
}

function IncomingCall() {
  const incoming = useNock((s) => s.incoming);
  const acceptCall = useNock((s) => s.acceptCall);
  const declineCall = useNock((s) => s.declineCall);
  if (!incoming) return null;
  return (
    <div className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3">
      <p className="min-w-0">
        <span className="block text-xs text-subtle">Incoming voice call</span>
        <span className="block truncate text-sm font-medium">{incoming.name}</span>
      </p>
      <div className="flex shrink-0 gap-2">
        <Button
          variant="ghost"
          className="h-9 px-3"
          onClick={() => {
            signalCall(incoming.code, "end");
            declineCall();
          }}
        >
          Decline
        </Button>
        <Button className="h-9 px-3" onClick={acceptCall}>
          Answer
        </Button>
      </div>
    </div>
  );
}

function Ready() {
  const phone = usePhoneLayout();
  const thread = useNock((s) => s.thread);
  const call = useNock((s) => s.call);
  const tab = useNock((s) => s.tab);
  if (call) return <CallScreen />;
  if (phone) {
    if (thread) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          <IncomingCall />
          <div className="flex min-h-0 flex-1 flex-col">
            <Thread />
          </div>
        </div>
      );
    }
    return (
      <div className="flex h-full min-h-0 flex-col">
        <IncomingCall />
        <ShellUpdate />
        {tab === "chats" && <Chats />}
        {tab === "calls" && <Calls />}
        {tab === "people" && <People />}
        {tab === "you" && <You />}
        <TabBar />
      </div>
    );
  }
  if (tab === "chats") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <IncomingCall />
        <div className="flex min-h-0 flex-1">
        <div className="flex h-full w-[340px] shrink-0 flex-col border-r border-line">
          <Chats />
        </div>
        <div className="flex h-full min-w-0 flex-1 flex-col">{thread ? <Thread /> : <DeskEmpty />}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-xl flex-col">
      <IncomingCall />
      {tab === "calls" && <Calls />}
      {tab === "people" && <People />}
      {tab === "you" && <You />}
    </div>
  );
}

function PassphraseGate({ mode }: { mode: "unlock" | "upgrade" }) {
  const locked = useNock((s) => s.locked);
  const unlock = useNock((s) => s.unlock);
  const protect = useNock((s) => s.protect);
  const [value, setValue] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const upgrade = mode === "upgrade";

  if (!upgrade && linking) {
    return (
      <div className="flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <ExistingKey onBack={() => setLinking(false)} />
      </div>
    );
  }

  return (
    <form
      className="flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.length < 4 || value.length > 8) {
          setError("Use 4 to 8 characters. It never leaves this device.");
          return;
        }
        if (upgrade && value !== again) {
          setError("Those don't match.");
          return;
        }
        setBusy(true);
        setError(null);
        void (upgrade ? protect(value) : unlock(value)).then((result) => {
          setBusy(false);
          if (!result.ok) setError(result.error);
        });
      }}
    >
      <p className="text-sm text-subtle">{locked ? `nock:${locked.code}` : "This device"}</p>
      <h1 className="mt-3 font-display text-4xl leading-tight tracking-tight">
        {upgrade ? "Wrap the key" : "Locked"}
      </h1>
      <p className="mt-4 text-muted">
        {upgrade
          ? "This install still keeps its private key in the open. Set a lock of 4 to 8 characters. Chats stay on this device."
          : "The private key stays wrapped until you enter the lock. It is not sent anywhere."}
      </p>
      <label className="mt-8 text-sm text-subtle" htmlFor="gate-pass">
        Lock
      </label>
      <input
        id="gate-pass"
        type="password"
        autoComplete={upgrade ? "new-password" : "current-password"}
        maxLength={8}
        value={value}
        onChange={(event) => {
          setValue(event.target.value.slice(0, 8));
          setError(null);
        }}
        className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
      />
      {upgrade && (
        <>
          <label className="mt-4 text-sm text-subtle" htmlFor="gate-pass-again">
            Again
          </label>
          <input
            id="gate-pass-again"
            type="password"
            autoComplete="new-password"
            maxLength={8}
            value={again}
            onChange={(event) => {
              setAgain(event.target.value.slice(0, 8));
              setError(null);
            }}
            className="mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
          />
        </>
      )}
      {error && (
        <p className="mt-3 text-sm text-muted" role="alert">
          {error}
        </p>
      )}
      <div className="mt-auto flex flex-col gap-3">
        <Button className="w-full" size="lg" type="submit" disabled={busy || value.length < 4}>
          {busy ? "Sealing…" : upgrade ? "Wrap and continue" : "Unlock"}
        </Button>
        {!upgrade && (
          <Button variant="ghost" className="w-full" type="button" onClick={() => setLinking(true)}>
            Use a key from another Nock
          </Button>
        )}
      </div>
    </form>
  );
}

class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Frame>
        <div className="flex h-full flex-col justify-end px-6 pb-16">
          <p className="font-display text-5xl tracking-tight">Nock</p>
          <p className="mt-3 text-muted">This screen failed to open.</p>
          <Button className="mt-6" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </Frame>
    );
  }
}

export function NockApp() {
  const phase = useNock((s) => s.phase);
  const identity = useNock((s) => s.identity);
  const contacts = useNock((s) => s.contacts);
  const boot = useNock((s) => s.boot);
  const releaseIfRevoked = useNock((s) => s.releaseIfRevoked);
  const phone = usePhoneLayout();

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    if (phase !== "ready") return;
    void releaseIfRevoked();
    const timer = window.setInterval(() => {
      void releaseIfRevoked();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [phase, releaseIfRevoked]);

  useEffect(() => {
    if (phase !== "ready" || !identity) return;
    return startMesh(identity, {
      onEnvelope: (env) => {
        void useNock.getState().receive(env);
      },
      onDirect: (code, on) => {
        useNock.getState().setDirect(code, on);
        if (on) void useNock.getState().pumpOutbox();
      },
      onCall: (code, name, kind) => {
        const state = useNock.getState();
        if (kind === "end") {
          if (state.call?.code === code) state.endCall();
          if (state.incoming?.code === code) state.setIncoming(null);
          return;
        }
        if (state.call?.code === code) return;
        state.setIncoming({ code, name, kind: "voice" });
      },
      onRemoteStream: (code, stream) => useNock.getState().setRemoteStream(code, stream),
      onPump: () => {
        void useNock.getState().pumpOutbox();
      },
    });
  }, [phase, identity]);

  useEffect(() => {
    if (phase !== "ready") return;
    for (const contact of contacts) {
      if (contact.kind === "direct") ensureOutbound(contact.code);
    }
  }, [phase, contacts]);

  const screen = (
    <>
      {phase === "boot" && <Boot />}
      {phase === "onboard" && <Onboarding />}
      {phase === "unlock" && <PassphraseGate mode="unlock" />}
      {phase === "upgrade" && <PassphraseGate mode="upgrade" />}
      {phase === "ready" && <Ready />}
    </>
  );

  return (
    <AppBoundary>
      {phone ? (
        <Frame>{screen}</Frame>
      ) : (
        <div className="flex h-full min-h-0 bg-field text-fg">
          <DeskNav />
          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", phase !== "ready" && "items-center")}>
            <div className={cn("flex h-full min-h-0 w-full flex-col", phase !== "ready" && "max-w-md")}>{screen}</div>
          </div>
        </div>
      )}
    </AppBoundary>
  );
}
