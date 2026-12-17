export type PublicJwk = {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
};

export type PrivateJwk = PublicJwk & { d: string };

export type Identity = {
  username: string;
  code: string;
  deviceId: string;
  deviceLabel: string;
  publicJwk: PublicJwk;
  privateJwk: PrivateJwk;
  signPublicJwk: PublicJwk;
  signPrivateJwk: PrivateJwk;
  vaultKey: string;
  createdAt: number;
};

export type ContactKind = "mesh" | "direct";

export type Contact = {
  code: string;
  name: string;
  about: string;
  kind: ContactKind;
  presence: "online" | "away";
  publicJwk?: PublicJwk;
  signPublicJwk?: PublicJwk;
};

export type ChatMessage = {
  id: string;
  from: "me" | "them";
  text: string;
  ts: number;
  delivery: "device" | "sealed" | "pending" | "held";
  kind?: "text" | "image" | "file" | "gif";
  gif?: { url: string; w: number; h: number };
  fileId?: string;
  fileName?: string;
  fileMime?: string;
  wire?: string;
  sender?: string;
};

export type Group = {
  id: string;
  name: string;
  members: string[];
};

export type CallKind = "voice" | "video";

export type CallRecord = {
  id: string;
  code: string;
  name: string;
  kind: CallKind;
  startedAt: number;
  durationSec: number;
};

export type WireEnvelope = {
  t: "msg";
  v: 2;
  id: string;
  iv: string;
  ct: string;
  fromCode: string;
  fromName: string;
  fromPub: PublicJwk;
  signPub: PublicJwk;
  ts: number;
  sig: string;
};

export type Vault = {
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  calls: CallRecord[];
  unread: Record<string, number>;
  groups?: Group[];
};

export type TabId = "chats" | "calls" | "people" | "you";
