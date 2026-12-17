import { o as __toESM } from "../_runtime.mjs";
import { Wt as require_react, y as require_jsx_runtime } from "../_libs/@tanstack/react-router+[...].mjs";
import { _ as ArrowLeft, c as SendHorizontal, d as Mic, f as MicOff, g as Check, h as Copy, i as UserRound, l as Phone, m as Lock, n as VideoOff, o as Trash2, p as MessageCircle, r as Users, s as ShieldCheck, t as Video, u as PhoneOff } from "../_libs/lucide-react.mjs";
import { n as clsx, t as cva } from "../_libs/class-variance-authority+clsx.mjs";
import { t as twMerge } from "../_libs/tailwind-merge.mjs";
import { t as create } from "../_libs/zustand.mjs";
// node_modules/.nitro/vite/services/ssr/assets/routes-BppYtZa2.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
function cn(...inputs) {
	return twMerge(clsx(inputs));
}
var buttonVariants = cva("press inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium disabled:opacity-40", {
	variants: {
		variant: {
			primary: "bg-accent text-accent-fg",
			ghost: "bg-elevated text-fg",
			quiet: "bg-transparent text-fg",
			danger: "bg-danger text-fg"
		},
		size: {
			md: "h-11 px-5",
			lg: "h-12 px-6",
			icon: "size-11"
		}
	},
	defaultVariants: {
		variant: "primary",
		size: "md"
	}
});
function Button({ className, variant, size, type = "button", ...props }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
		type,
		className: cn(buttonVariants({
			variant,
			size
		}), className),
		...props
	});
}
var FAST_POLL_MS = 400;
var IDLE_POLL_MS = 2e3;
var PING_INTERVAL_MS = 2e3;
var STALL_MS = 1e4;
var MAX_RECOVERY_ATTEMPTS = 3;
var SIGNAL_RETRY_DELAYS_MS = [250, 750];
function defaultIceServers() {
	return [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
}
var P2PRoom = class {
	opts;
	peers = /* @__PURE__ */ new Map();
	reliableQueue = [];
	localStream = null;
	/** Per-remote-peer signal delivery chains (order-preserving). */
	signalQueues = /* @__PURE__ */ new Map();
	cursor = 0;
	pollTimer = null;
	pingTimer = null;
	closed = false;
	everPolled = false;
	lastPeersFingerprint = "";
	constructor(opts) {
		this.opts = opts;
	}
	/**
	* The first poll IS the join: it registers this peer and returns the
	* roster. A failed first poll (cold DB, offline tab) must not strand the
	* room: the loop and timers start regardless and the next poll retries.
	*/
	async join() {
		try {
			await this.pollOnce();
		} catch {}
		if (this.closed) return;
		this.schedulePoll(this.anyPairConnecting() ? FAST_POLL_MS : IDLE_POLL_MS);
		this.pingTimer = setInterval(() => {
			this.pingAll();
			this.watchdog();
		}, PING_INTERVAL_MS);
	}
	close() {
		this.closed = true;
		if (this.pollTimer) clearTimeout(this.pollTimer);
		if (this.pingTimer) clearInterval(this.pingTimer);
		for (const slot of this.peers.values()) slot.pc.close();
		this.peers.clear();
		fetch("/api/rtc", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "leave",
				room: this.opts.room,
				peer: this.opts.selfId
			}),
			keepalive: true
		}).catch(() => {});
	}
	/** Send on the unreliable game-state channel (drops stale packets). */
	broadcast(data) {
		const wire = JSON.stringify({
			t: "d",
			d: data
		});
		for (const slot of this.peers.values()) if (slot.state?.readyState === "open") slot.state.send(wire);
	}
	/** Send reliably (ordered) to one peer, or to all when peerId is omitted. */
	send(data, peerId) {
		const targets = peerId ? [this.peers.get(peerId)].filter((slot) => Boolean(slot)) : [...this.peers.values()];
		let sent = false;
		for (const slot of targets) if (slot.reliable?.readyState === "open") {
			slot.reliable.send(JSON.stringify({
				t: "d",
				d: data
			}));
			sent = true;
		}
		if (!sent && this.reliableQueue.length < 40) this.reliableQueue.push({
			peerId,
			data
		});
		return sent;
	}
	/** Attach or clear the local mic and camera on every peer connection. */
	setLocalStream(stream) {
		this.localStream = stream;
		for (const slot of this.peers.values()) this.applyStream(slot);
	}
	peerList() {
		return [...this.peers.values()].map((s) => ({ ...s.info }));
	}
	schedulePoll(delay) {
		if (this.closed) return;
		if (this.pollTimer) clearTimeout(this.pollTimer);
		this.pollTimer = setTimeout(() => void this.poll(), delay);
	}
	anyPairConnecting() {
		for (const s of this.peers.values()) {
			if (s.terminal) continue;
			if (s.info.connectionState !== "connected") return true;
		}
		return false;
	}
	async pollOnce() {
		const params = new URLSearchParams({
			room: this.opts.room,
			peer: this.opts.selfId,
			name: this.opts.name ?? "",
			since: String(this.cursor)
		});
		const res = await fetch(`/api/rtc?${params}`);
		if (this.closed) return;
		if (!res.ok) throw new Error(`signaling poll failed: ${res.status}`);
		const body = await res.json();
		if (this.closed) return;
		if (!this.everPolled) {
			this.everPolled = true;
			this.opts.onConnected?.();
		}
		this.reconcileRoster(body.peers);
		const roster = new Set(body.peers.map((p) => p.id));
		for (const sig of body.signals) {
			this.cursor = Math.max(this.cursor, sig.id);
			await this.onSignal(sig.from, sig.kind, sig.payload, roster);
			if (this.closed) return;
		}
	}
	async poll() {
		if (this.closed) return;
		try {
			await this.pollOnce();
		} catch {}
		this.schedulePoll(this.anyPairConnecting() ? FAST_POLL_MS : IDLE_POLL_MS);
	}
	reconcileRoster(peers) {
		const alive = new Set(peers.map((p) => p.id));
		for (const p of peers) {
			if (p.id === this.opts.selfId) continue;
			const existing = this.peers.get(p.id);
			if (existing) existing.info.name = p.name;
			else this.connectTo(p.id, p.name, this.opts.selfId > p.id);
		}
		for (const [id, slot] of this.peers) if (!alive.has(id)) {
			slot.pc.close();
			this.peers.delete(id);
		}
		this.emitPeers();
	}
	connectTo(peerId, name, initiator) {
		if (this.closed) return null;
		const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers ?? defaultIceServers() });
		const slot = {
			pc,
			makingOffer: false,
			ignoreOffer: false,
			pendingCandidates: [],
			lastProgressAt: Date.now(),
			recoveryAttempts: 0,
			info: {
				id: peerId,
				name,
				connectionState: pc.connectionState,
				candidateType: null,
				rttMs: null
			}
		};
		this.peers.set(peerId, slot);
		pc.onicecandidate = (e) => {
			if (e.candidate) this.sendSignal(peerId, "ice", e.candidate.toJSON());
		};
		pc.onconnectionstatechange = () => {
			slot.info.connectionState = pc.connectionState;
			if (pc.connectionState === "connecting" || pc.connectionState === "connected") slot.lastProgressAt = Date.now();
			if (pc.connectionState === "connected") {
				slot.recoveryAttempts = 0;
				slot.terminal = false;
				this.readCandidateType(slot);
			}
			this.emitPeers();
			if (pc.connectionState === "failed") pc.restartIce();
			if (pc.connectionState === "failed" || pc.connectionState === "disconnected") this.schedulePoll(FAST_POLL_MS);
		};
		pc.onnegotiationneeded = async () => {
			try {
				slot.makingOffer = true;
				await pc.setLocalDescription();
				await this.sendSignal(peerId, "offer", pc.localDescription.toJSON());
			} catch {} finally {
				slot.makingOffer = false;
			}
		};
		pc.ondatachannel = (e) => this.attachChannel(slot, e.channel);
		pc.ontrack = (event) => {
			const stream = event.streams[0] ?? new MediaStream([event.track]);
			this.opts.onTrack?.(peerId, stream);
		};
		if (this.localStream) this.applyStream(slot);
		if (initiator) {
			this.attachChannel(slot, pc.createDataChannel("state", {
				ordered: false,
				maxRetransmits: 0
			}));
			this.attachChannel(slot, pc.createDataChannel("reliable", { ordered: true }));
		}
		return slot;
	}
	attachChannel(slot, channel) {
		if (channel.label === "state") slot.state = channel;
		else slot.reliable = channel;
		channel.onopen = () => {
			slot.lastProgressAt = Date.now();
			this.flushReliable(slot);
		};
		channel.onmessage = (e) => {
			let msg;
			try {
				msg = JSON.parse(e.data);
			} catch {
				return;
			}
			if (msg.t === "ping") {
				if (slot.state?.readyState === "open") slot.state.send(JSON.stringify({ t: "pong" }));
			} else if (msg.t === "pong") {
				if (slot.pingSentAt) {
					slot.info.rttMs = Math.round(performance.now() - slot.pingSentAt);
					slot.pingSentAt = void 0;
					this.emitPeers();
				}
			} else this.opts.onMessage?.(slot.info.id, msg.d, channel.label === "state" ? "state" : "reliable");
		};
	}
	flushReliable(slot) {
		if (slot.reliable?.readyState !== "open") return;
		const rest = [];
		for (const item of this.reliableQueue) {
			if (item.peerId && item.peerId !== slot.info.id) {
				rest.push(item);
				continue;
			}
			slot.reliable.send(JSON.stringify({
				t: "d",
				d: item.data
			}));
		}
		this.reliableQueue.length = 0;
		this.reliableQueue.push(...rest);
	}
	applyStream(slot) {
		const stream = this.localStream;
		const senders = slot.pc.getSenders().filter((sender) => sender.track);
		if (!stream) {
			for (const sender of senders) slot.pc.removeTrack(sender);
			return;
		}
		for (const track of stream.getTracks()) {
			const existing = senders.find((sender) => sender.track?.kind === track.kind);
			if (existing) existing.replaceTrack(track);
			else slot.pc.addTrack(track, stream);
		}
	}
	/** Apply buffered ICE candidates once a remote description is in place. */
	async flushPendingCandidates(slot) {
		while (slot.pendingCandidates.length > 0) {
			const candidate = slot.pendingCandidates.shift();
			try {
				await slot.pc.addIceCandidate(candidate);
			} catch (err) {
				if (!slot.ignoreOffer) console.warn("[p2p] addIceCandidate failed:", err);
			}
			if (this.closed) return;
		}
	}
	async onSignal(from, kind, payload, roster) {
		if (this.closed) return;
		let slot = this.peers.get(from);
		if (!slot) {
			if (!roster.has(from)) return;
			const created = this.connectTo(from, "", false);
			if (!created) return;
			slot = created;
		}
		const polite = this.opts.selfId < from;
		try {
			if (kind === "offer" || kind === "answer") {
				const description = payload;
				const collision = kind === "offer" && (slot.makingOffer || slot.pc.signalingState !== "stable");
				slot.ignoreOffer = !polite && collision;
				if (slot.ignoreOffer) return;
				try {
					await slot.pc.setRemoteDescription(description);
				} catch (err) {
					if (kind !== "offer" || slot.recreatedForOffer) throw err;
					const attempts = slot.recoveryAttempts;
					const name = slot.info.name;
					slot.pc.close();
					this.peers.delete(from);
					const fresh = this.connectTo(from, name, false);
					if (!fresh) return;
					fresh.recoveryAttempts = attempts;
					fresh.recreatedForOffer = true;
					slot = fresh;
					await slot.pc.setRemoteDescription(description);
				}
				if (this.closed) return;
				await this.flushPendingCandidates(slot);
				if (this.closed) return;
				if (kind === "offer") {
					await slot.pc.setLocalDescription();
					if (this.closed) return;
					await this.sendSignal(from, "answer", slot.pc.localDescription.toJSON());
				}
			} else if (kind === "ice") {
				const candidate = payload;
				if (!slot.pc.remoteDescription) {
					slot.pendingCandidates.push(candidate);
					return;
				}
				try {
					await slot.pc.addIceCandidate(candidate);
				} catch (err) {
					if (!slot.ignoreOffer) console.warn("[p2p] addIceCandidate failed:", err);
				}
			}
		} catch {}
	}
	/**
	* Signals are serialized per remote peer (a candidate must never overtake
	* its SDP into the DB) and retried on failure with short backoff.
	*/
	sendSignal(to, kind, payload) {
		const next = (this.signalQueues.get(to) ?? Promise.resolve()).then(() => this.postSignal(to, kind, payload));
		this.signalQueues.set(to, next.catch(() => {}));
		return next;
	}
	async postSignal(to, kind, payload) {
		for (let attempt = 0;; attempt++) {
			if (this.closed) return;
			try {
				const res = await fetch("/api/rtc", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						op: "signal",
						room: this.opts.room,
						from: this.opts.selfId,
						to,
						kind,
						payload
					})
				});
				if (res.ok) return;
				throw new Error(`signal POST failed: ${res.status}`);
			} catch (err) {
				if (attempt >= SIGNAL_RETRY_DELAYS_MS.length) {
					console.warn(`[p2p] signal ${kind} to ${to} failed after retries`, err);
					return;
				}
				await new Promise((r) => setTimeout(r, SIGNAL_RETRY_DELAYS_MS[attempt]));
			}
		}
	}
	pingAll() {
		const wire = JSON.stringify({ t: "ping" });
		for (const slot of this.peers.values()) {
			if (slot.state?.readyState !== "open") continue;
			const stale = slot.pingSentAt !== void 0 && performance.now() - slot.pingSentAt > 2 * PING_INTERVAL_MS;
			if (slot.pingSentAt === void 0 || stale) {
				slot.pingSentAt = performance.now();
				slot.state.send(wire);
			}
		}
	}
	/**
	* Stuck-pair recovery, piggybacked on the ping interval. A pair that has
	* made no progress for STALL_MS gets rebuilt by the dialer with a FRESH
	* RTCPeerConnection (new DTLS identity — fixes the suspend/resume
	* fingerprint wedge). After MAX_RECOVERY_ATTEMPTS the pair is terminal:
	* visible to the app as its last connectionState, ignored by fast-poll.
	*/
	watchdog() {
		if (this.closed) return;
		const now = Date.now();
		for (const [peerId, slot] of this.peers) {
			const live = slot.pc.connectionState;
			if (live !== slot.info.connectionState) {
				slot.info.connectionState = live;
				if (live === "connecting" || live === "connected") slot.lastProgressAt = now;
				this.emitPeers();
			}
			if (slot.terminal || live === "connected") continue;
			if (now - slot.lastProgressAt <= STALL_MS) continue;
			if (slot.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
				slot.terminal = true;
				this.emitPeers();
				continue;
			}
			slot.recoveryAttempts += 1;
			slot.lastProgressAt = now;
			if (this.opts.selfId > peerId) {
				const { name } = slot.info;
				const attempts = slot.recoveryAttempts;
				slot.pc.close();
				this.peers.delete(peerId);
				const fresh = this.connectTo(peerId, name, true);
				if (fresh) fresh.recoveryAttempts = attempts;
				this.schedulePoll(FAST_POLL_MS);
			}
		}
	}
	async readCandidateType(slot) {
		try {
			const stats = await slot.pc.getStats();
			let selected;
			stats.forEach((s) => {
				if (s.type === "candidate-pair" && s.nominated) selected = s;
			});
			const localId = selected?.localCandidateId;
			if (localId) {
				const local = stats.get(localId);
				slot.info.candidateType = local?.candidateType ?? null;
				this.emitPeers();
			}
		} catch {}
	}
	emitPeers() {
		const list = this.peerList();
		const fingerprint = JSON.stringify(list.map((p) => [
			p.id,
			p.name,
			p.connectionState,
			p.candidateType,
			p.rttMs
		]));
		if (fingerprint === this.lastPeersFingerprint) return;
		this.lastPeersFingerprint = fingerprint;
		this.opts.onPeersChanged?.(list);
	}
};
var RELAY = "https://kvs.ix.workers.dev/nock-mesh-7f3c9a2e1b";
var LINK_MS = 9e5;
var MAIL_MS = 6048e5;
async function put(key, value) {
	try {
		return (await fetch(`${RELAY}/${encodeURIComponent(key)}`, {
			method: "PUT",
			body: value
		})).ok;
	} catch {
		return false;
	}
}
async function get(key) {
	try {
		const res = await fetch(`${RELAY}/${encodeURIComponent(key)}`);
		if (!res.ok) return null;
		const text = await res.text();
		return text.length > 0 ? text : null;
	} catch {
		return null;
	}
}
async function relaySaveDirectory(code, row) {
	const existing = await relayLoadDirectory(code);
	if (existing && existing.deviceId !== row.deviceId) return "code";
	return await put(`who-${code}`, JSON.stringify(row)) ? "ok" : "offline";
}
async function relayLoadDirectory(code) {
	const raw = await get(`who-${code}`);
	if (!raw) return null;
	try {
		const row = JSON.parse(raw);
		if (!row?.username || !row.deviceId || !row.publicJwk?.x || !row.signJwk?.x) return null;
		return row;
	} catch {
		return null;
	}
}
async function relaySaveLink(code, payload) {
	const raw = await get(`link-${code}`);
	if (raw) try {
		const row = JSON.parse(raw);
		if (typeof row.exp === "number" && row.exp > Date.now()) return row.payload === payload ? "ok" : "collision";
	} catch {
		return "collision";
	}
	return await put(`link-${code}`, JSON.stringify({
		exp: Date.now() + LINK_MS,
		payload
	})) ? "ok" : "offline";
}
async function relayLoadLink(code) {
	const raw = await get(`link-${code}`);
	if (!raw) return null;
	try {
		const row = JSON.parse(raw);
		if (typeof row.exp !== "number" || row.exp <= Date.now() || typeof row.payload !== "string") return null;
		return row.payload;
	} catch {
		return null;
	}
}
async function relaySaveMail(toCode, envelope) {
	const raw = await get(`box-${toCode}`);
	let rows = [];
	if (raw) try {
		const parsed = JSON.parse(raw);
		if (Array.isArray(parsed)) rows = parsed.filter((row) => row?.exp > Date.now() && row.envelope?.id);
	} catch {
		rows = [];
	}
	if (!rows.some((row) => row.envelope.id === envelope.id)) rows.push({
		exp: Date.now() + MAIL_MS,
		envelope
	});
	if (rows.length > 40) rows = rows.slice(-40);
	return put(`box-${toCode}`, JSON.stringify(rows));
}
async function relaySaveRing(toCode, ring) {
	return put(`ring-${toCode}`, JSON.stringify({
		...ring,
		exp: Date.now() + 45e3
	}));
}
async function relayLoadRing(toCode) {
	const raw = await get(`ring-${toCode}`);
	if (!raw) return null;
	try {
		const row = JSON.parse(raw);
		if (typeof row.exp !== "number" || row.exp <= Date.now()) return null;
		if (!/^\d{4}$/.test(row.from) || row.kind !== "voice" && row.kind !== "video" && row.kind !== "end") return null;
		return {
			from: row.from,
			name: typeof row.name === "string" ? row.name.slice(0, 32) : row.from,
			kind: row.kind,
			at: Number(row.at) || 0
		};
	} catch {
		return null;
	}
}
async function relayLoadMail(toCode) {
	const raw = await get(`box-${toCode}`);
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((row) => row?.exp > Date.now() && row.envelope?.id ? [row.envelope] : []);
	} catch {
		return [];
	}
}
var link = null;
var hooks = null;
var activeIdentity = null;
var since = 0;
var seenRelay = /* @__PURE__ */ new Set();
var seenRing = "";
var pollTimer = null;
var stopped = true;
var remoteStreams = /* @__PURE__ */ new Map();
function isEnvelope(value) {
	if (!value || typeof value !== "object") return false;
	const env = value;
	return env.t === "msg" && env.v === 2 && typeof env.id === "string" && typeof env.ct === "string" && typeof env.sig === "string" && typeof env.fromCode === "string";
}
function notePeer(peerId, code, connected) {
	if (!link) return;
	link.peerCode.set(peerId, code);
	hooks?.onDirect(code, connected);
	const stream = remoteStreams.get(peerId);
	if (stream) hooks?.onRemoteStream?.(code, stream);
}
function handleData(fromPeer, data) {
	if (!data || typeof data !== "object") return;
	const msg = data;
	if (msg.t === "hello" && typeof msg.code === "string") {
		notePeer(fromPeer, msg.code, true);
		return;
	}
	if (msg.t === "call" && (msg.kind === "voice" || msg.kind === "video" || msg.kind === "end") && typeof msg.code === "string") {
		notePeer(fromPeer, msg.code, true);
		hooks?.onCall?.(msg.code, typeof msg.name === "string" ? msg.name : msg.code, msg.kind);
		return;
	}
	if (msg.t === "msg" && isEnvelope(data)) {
		notePeer(fromPeer, data.fromCode, true);
		hooks?.onEnvelope(data);
	}
}
function sayHello(room, identity) {
	room.send({
		t: "hello",
		code: identity.code,
		name: identity.username,
		pub: identity.publicJwk
	});
}
function ensureOutbound(code) {
	if (!link || !activeIdentity || link.outbounds.has(code) || stopped) return;
	const identity = activeIdentity;
	const room = new P2PRoom({
		room: `c${code}`,
		selfId: identity.deviceId,
		name: identity.username,
		onMessage: (from, data, channel) => {
			if (channel === "reliable") handleData(from, data);
		},
		onTrack: (peerId, stream) => {
			remoteStreams.set(peerId, stream);
			hooks?.onRemoteStream?.(code, stream);
		},
		onPeersChanged: (peers) => {
			const up = peers.some((p) => p.connectionState === "connected");
			hooks?.onDirect(code, up);
			if (up) {
				sayHello(room, identity);
				hooks?.onPump?.();
			}
		}
	});
	room.join();
	link.outbounds.set(code, room);
}
async function pullInbox(identity) {
	const params = new URLSearchParams({
		op: "inbox",
		code: identity.code,
		device: identity.deviceId,
		since: String(since)
	});
	try {
		const res = await fetch(`/api/mesh?${params}`);
		if (res.ok) {
			const body = await res.json();
			for (const row of body.messages ?? []) {
				since = Math.max(since, Number(row.id) || 0);
				if (isEnvelope(row.envelope)) hooks?.onEnvelope(row.envelope);
			}
		}
	} catch {}
	for (const envelope of await relayLoadMail(identity.code)) {
		if (!isEnvelope(envelope) || seenRelay.has(envelope.id)) continue;
		seenRelay.add(envelope.id);
		hooks?.onEnvelope(envelope);
	}
	const ring = await relayLoadRing(identity.code);
	if (ring && ring.from !== identity.code) {
		const stamp = `${ring.from}:${ring.kind}:${ring.at}`;
		if (stamp !== seenRing) {
			seenRing = stamp;
			hooks?.onCall?.(ring.from, ring.name, ring.kind);
		}
	}
}
function schedulePoll(identity) {
	if (stopped) return;
	pollTimer = setTimeout(() => {
		pullInbox(identity).catch(() => void 0).finally(() => {
			hooks?.onPump?.();
			schedulePoll(identity);
		});
	}, 1e3);
}
function startMesh(identity, next) {
	stopMesh();
	stopped = false;
	hooks = next;
	activeIdentity = identity;
	since = 0;
	seenRing = "";
	const inbox = new P2PRoom({
		room: `c${identity.code}`,
		selfId: identity.deviceId,
		name: identity.username,
		onMessage: (from, data, channel) => {
			if (channel === "reliable") handleData(from, data);
		},
		onTrack: (peerId, stream) => {
			remoteStreams.set(peerId, stream);
			const friend = link?.peerCode.get(peerId);
			if (friend) hooks?.onRemoteStream?.(friend, stream);
		},
		onPeersChanged: (peers) => {
			for (const peer of peers) {
				const code = link?.peerCode.get(peer.id);
				if (code) hooks?.onDirect(code, peer.connectionState === "connected");
			}
		}
	});
	link = {
		inbox,
		outbounds: /* @__PURE__ */ new Map(),
		peerCode: /* @__PURE__ */ new Map()
	};
	inbox.join().then(() => {
		if (!stopped) sayHello(inbox, identity);
	});
	publishIdentity(identity).catch(() => void 0);
	fetch("/api/mesh", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			op: "touch",
			code: identity.code,
			deviceId: identity.deviceId
		})
	}).catch(() => void 0);
	pullInbox(identity).catch(() => void 0);
	schedulePoll(identity);
	return stopMesh;
}
function stopMesh() {
	stopped = true;
	if (pollTimer) clearTimeout(pollTimer);
	pollTimer = null;
	link?.inbox.close();
	link?.outbounds.forEach((room) => room.close());
	link = null;
	hooks = null;
	activeIdentity = null;
}
async function publishIdentity(identity) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 4e3);
	try {
		const res = await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "register",
				code: identity.code,
				username: identity.username,
				deviceId: identity.deviceId,
				publicJwk: identity.publicJwk,
				signJwk: identity.signPublicJwk
			}),
			signal: controller.signal
		});
		if (res.ok) {
			await relaySaveDirectory(identity.code, {
				username: identity.username,
				deviceId: identity.deviceId,
				publicJwk: identity.publicJwk,
				signJwk: identity.signPublicJwk
			}).catch(() => "offline");
			return "ok";
		}
		if (res.status === 409) return (await res.json().catch(() => null))?.error === "code" ? "code" : "username";
		const relay = await relaySaveDirectory(identity.code, {
			username: identity.username,
			deviceId: identity.deviceId,
			publicJwk: identity.publicJwk,
			signJwk: identity.signPublicJwk
		});
		return relay === "ok" ? "ok" : relay === "code" ? "code" : "offline";
	} catch {
		const relay = await relaySaveDirectory(identity.code, {
			username: identity.username,
			deviceId: identity.deviceId,
			publicJwk: identity.publicJwk,
			signJwk: identity.signPublicJwk
		}).catch(() => "offline");
		return relay === "ok" ? "ok" : relay === "code" ? "code" : "offline";
	} finally {
		clearTimeout(timer);
	}
}
async function lookupCode(code) {
	try {
		const res = await fetch(`/api/mesh?op=lookup&code=${code}`);
		if (res.ok) {
			const body = await res.json();
			if (body.username && body.publicJwk?.x && body.publicJwk?.y) {
				const signJwk = body.signJwk?.x && body.signJwk?.y ? body.signJwk : null;
				return {
					username: body.username,
					publicJwk: body.publicJwk,
					signJwk
				};
			}
		}
	} catch {}
	const relay = await relayLoadDirectory(code).catch(() => null);
	return relay ? {
		username: relay.username,
		publicJwk: relay.publicJwk,
		signJwk: relay.signJwk
	} : null;
}
async function publishLink(code, deviceId, id, payload, link) {
	try {
		const res = await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "link",
				code,
				deviceId,
				id,
				payload,
				link
			})
		});
		if (res.status === 409) return "collision";
		let localOk = false;
		if (res.ok) localOk = (await res.json().catch(() => null))?.ok === true;
		let relay = await relaySaveLink(link, payload);
		if (relay === "offline") relay = await relaySaveLink(link, payload);
		if (localOk) return "ok";
		if (relay === "collision") return "collision";
		if (relay === "ok") return "ok";
		return "offline";
	} catch {
		const relay = await relaySaveLink(link, payload);
		if (relay === "ok" || relay === "collision") return relay;
		return relaySaveLink(link, payload);
	}
}
async function publishInstall(code, deviceId, installId, name) {
	try {
		return (await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "install",
				code,
				deviceId,
				installId,
				name
			})
		})).ok;
	} catch {
		return false;
	}
}
async function fetchInstalls(code, deviceId) {
	try {
		const res = await fetch(`/api/mesh?op=devices&code=${code}&device=${deviceId}`);
		if (!res.ok) return null;
		const body = await res.json();
		if (!Array.isArray(body.devices)) return null;
		return body.devices.flatMap((row) => row.id && row.name ? [{
			id: row.id,
			name: row.name,
			seen: row.seen || Date.now()
		}] : []);
	} catch {
		return null;
	}
}
async function forgetInstall(code, deviceId, installId) {
	try {
		return (await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "forget",
				code,
				deviceId,
				installId
			})
		})).ok;
	} catch {
		return false;
	}
}
async function fetchRevoke(code, deviceId, installId) {
	try {
		const res = await fetch(`/api/mesh?op=revoke&code=${code}&device=${deviceId}&install=${installId}`);
		if (!res.ok) return null;
		return (await res.json()).revoked === true;
	} catch {
		return null;
	}
}
async function clearRevoke(code, deviceId, installId) {
	try {
		return (await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "wiped",
				code,
				deviceId,
				installId
			})
		})).ok;
	} catch {
		return false;
	}
}
async function fetchLink(link) {
	try {
		const res = await fetch(`/api/mesh?op=link&link=${link}`);
		if (!res.ok) return relayLoadLink(link);
		const body = await res.json();
		if (typeof body.payload === "string") return body.payload;
		return relayLoadLink(link);
	} catch {
		return relayLoadLink(link);
	}
}
function setCallMedia(code, stream) {
	ensureOutbound(code);
	link?.outbounds.get(code)?.setLocalStream(stream);
}
function signalCall(code, kind) {
	if (!activeIdentity) return;
	ensureOutbound(code);
	link?.outbounds.get(code)?.send({
		t: "call",
		kind,
		code: activeIdentity.code,
		name: activeIdentity.username
	});
	relaySaveRing(code, {
		from: activeIdentity.code,
		name: activeIdentity.username,
		kind,
		at: Date.now()
	});
}
async function deliverLive(identity, toCode, envelope) {
	ensureOutbound(toCode);
	const direct = link?.outbounds.get(toCode)?.send(envelope) ?? false;
	try {
		const res = await fetch("/api/mesh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				op: "send",
				fromCode: identity.code,
				deviceId: identity.deviceId,
				toCode,
				envelope
			})
		});
		let mailed = await relaySaveMail(toCode, envelope);
		if (!mailed) mailed = await relaySaveMail(toCode, envelope);
		let localOk = false;
		if (res.ok) localOk = (await res.json().catch(() => null))?.ok === true;
		return direct || localOk || mailed;
	} catch {
		let mailed = await relaySaveMail(toCode, envelope);
		if (!mailed) mailed = await relaySaveMail(toCode, envelope);
		return direct || mailed;
	}
}
var MESH = {
	"1842": {
		code: "1842",
		name: "Mira Chen",
		about: "Designs quiet interfaces.",
		kind: "mesh",
		presence: "online"
	},
	"3907": {
		code: "3907",
		name: "Jules Okonkwo",
		about: "Records in the field.",
		kind: "mesh",
		presence: "away"
	},
	"6520": {
		code: "6520",
		name: "Ada Voss",
		about: "Builds the transport.",
		kind: "mesh",
		presence: "online"
	},
	"8174": {
		code: "8174",
		name: "Ren Sato",
		about: "Edits still pictures.",
		kind: "mesh",
		presence: "online"
	}
};
var MESH_LIST = [
	"1842",
	"3907",
	"6520",
	"8174"
].map((code) => MESH[code]);
var RESERVED_CODES = new Set(Object.keys(MESH));
var RESERVED_NAMES = /* @__PURE__ */ new Set([
	"mira",
	"jules",
	"ada",
	"ren",
	"nock",
	"mirachen",
	"adavoss",
	"rensato"
]);
function meshByCode(code) {
	return MESH[code] ?? null;
}
var te = new TextEncoder();
var td = new TextDecoder();
var KDF_ITERS = 21e4;
function bytesToB64(bytes) {
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}
function b64ToBytes(b64) {
	const s = atob(b64);
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
	return out;
}
function hex(bytes) {
	return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomId(prefix, bytes = 8) {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	return prefix + hex(buf);
}
function randomCode(avoid) {
	const buf = /* @__PURE__ */ new Uint8Array(2);
	for (let i = 0; i < 12; i += 1) {
		crypto.getRandomValues(buf);
		const code = ((buf[0] << 8 | buf[1]) % 1e4).toString().padStart(4, "0");
		if (!avoid.has(code)) return code;
	}
	return "0000";
}
function randomVaultKey() {
	const buf = /* @__PURE__ */ new Uint8Array(32);
	crypto.getRandomValues(buf);
	return bytesToB64(buf);
}
function lockCodeError(value) {
	if (value.length < 4 || value.length > 8) return "Use 4 to 8 characters. It never leaves this device.";
	return null;
}
function passphraseError(value) {
	return lockCodeError(value);
}
function sameKey(a, b) {
	return !!a && !!b && a.x === b.x && a.y === b.y && a.crv === b.crv;
}
async function deviceLabel(privateJwk) {
	const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-device-v2:${privateJwk.d}`));
	return hex(new Uint8Array(hash)).slice(0, 16).toUpperCase().replace(/(.{4})/g, "$1 · ").trim().replace(/ ·$/, "");
}
async function ecdhPair() {
	const pair = await crypto.subtle.generateKey({
		name: "ECDH",
		namedCurve: "P-256"
	}, true, ["deriveBits"]);
	const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
	return {
		publicJwk: {
			kty: "EC",
			crv: "P-256",
			x: pub.x,
			y: pub.y
		},
		privateJwk: {
			kty: "EC",
			crv: "P-256",
			x: priv.x,
			y: priv.y,
			d: priv.d
		}
	};
}
async function ecdsaPair() {
	const pair = await crypto.subtle.generateKey({
		name: "ECDSA",
		namedCurve: "P-256"
	}, true, ["sign", "verify"]);
	const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
	return {
		publicJwk: {
			kty: "EC",
			crv: "P-256",
			x: pub.x,
			y: pub.y
		},
		privateJwk: {
			kty: "EC",
			crv: "P-256",
			x: priv.x,
			y: priv.y,
			d: priv.d
		}
	};
}
async function createKeyMaterial() {
	const enc = await ecdhPair();
	const sig = await ecdsaPair();
	return {
		publicJwk: enc.publicJwk,
		privateJwk: enc.privateJwk,
		signPublicJwk: sig.publicJwk,
		signPrivateJwk: sig.privateJwk
	};
}
async function importPrivate(jwk) {
	return crypto.subtle.importKey("jwk", jwk, {
		name: "ECDH",
		namedCurve: "P-256"
	}, false, ["deriveBits"]);
}
async function importPublic(jwk) {
	return crypto.subtle.importKey("jwk", {
		kty: "EC",
		crv: "P-256",
		x: jwk.x,
		y: jwk.y
	}, {
		name: "ECDH",
		namedCurve: "P-256"
	}, false, []);
}
async function sharedAes(mine, theirs) {
	const bits = await crypto.subtle.deriveBits({
		name: "ECDH",
		public: await importPublic(theirs)
	}, await importPrivate(mine), 256);
	const ikm = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveBits"]);
	const left = mine.x < theirs.x ? mine.x : theirs.x;
	const right = mine.x < theirs.x ? theirs.x : mine.x;
	const okm = await crypto.subtle.deriveBits({
		name: "HKDF",
		hash: "SHA-256",
		salt: te.encode("nock-hkdf-v2"),
		info: te.encode(`nock-msg-v2:${left}:${right}`)
	}, ikm, 256);
	return crypto.subtle.importKey("raw", okm, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function aesSeal(key, text) {
	const iv = /* @__PURE__ */ new Uint8Array(12);
	crypto.getRandomValues(iv);
	const ct = await crypto.subtle.encrypt({
		name: "AES-GCM",
		iv
	}, key, te.encode(text));
	return {
		iv: bytesToB64(iv),
		ct: bytesToB64(new Uint8Array(ct))
	};
}
async function aesOpen(key, sealed) {
	const iv = b64ToBytes(sealed.iv);
	const ct = b64ToBytes(sealed.ct);
	const plain = await crypto.subtle.decrypt({
		name: "AES-GCM",
		iv
	}, key, ct);
	return td.decode(plain);
}
async function vaultCryptoKey(vaultKey) {
	return crypto.subtle.importKey("raw", b64ToBytes(vaultKey), "AES-GCM", false, ["encrypt", "decrypt"]);
}
function parseVault(text) {
	const data = JSON.parse(text);
	if (!data || !Array.isArray(data.contacts) || typeof data.messages !== "object") return null;
	return {
		contacts: data.contacts,
		messages: data.messages,
		calls: Array.isArray(data.calls) ? data.calls : [],
		unread: data.unread && typeof data.unread === "object" ? data.unread : {}
	};
}
async function sealVault(vaultKey, vault) {
	return aesSeal(await vaultCryptoKey(vaultKey), JSON.stringify(vault));
}
async function openVault(vaultKey, sealed) {
	try {
		return parseVault(await aesOpen(await vaultCryptoKey(vaultKey), sealed));
	} catch {
		return null;
	}
}
async function legacyStorageKey(privateJwk) {
	const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-vault:${privateJwk.d}`));
	return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function openLegacyVault(privateJwk, sealed) {
	try {
		return parseVault(await aesOpen(await legacyStorageKey(privateJwk), sealed));
	} catch {
		return null;
	}
}
async function sealText(identity, peer, text) {
	return aesSeal(await sharedAes(identity.privateJwk, peer), text);
}
async function openText(identity, peer, sealed) {
	try {
		return await aesOpen(await sharedAes(identity.privateJwk, peer), sealed);
	} catch {
		return null;
	}
}
function canon(env) {
	return [
		"nock2",
		env.id,
		env.iv,
		env.ct,
		env.fromCode,
		env.fromName,
		env.fromPub.x,
		env.fromPub.y,
		env.signPub.x,
		env.signPub.y,
		String(env.ts)
	].join("\n");
}
async function signEnvelope(identity, env) {
	const key = await crypto.subtle.importKey("jwk", identity.signPrivateJwk, {
		name: "ECDSA",
		namedCurve: "P-256"
	}, false, ["sign"]);
	const sig = await crypto.subtle.sign({
		name: "ECDSA",
		hash: "SHA-256"
	}, key, te.encode(canon(env)));
	return bytesToB64(new Uint8Array(sig));
}
async function verifyEnvelope(env) {
	try {
		const key = await crypto.subtle.importKey("jwk", {
			kty: "EC",
			crv: "P-256",
			x: env.signPub.x,
			y: env.signPub.y
		}, {
			name: "ECDSA",
			namedCurve: "P-256"
		}, false, ["verify"]);
		const { sig, ...rest } = env;
		return crypto.subtle.verify({
			name: "ECDSA",
			hash: "SHA-256"
		}, key, b64ToBytes(sig), te.encode(canon(rest)));
	} catch {
		return false;
	}
}
async function passphraseKey(passphrase, salt) {
	const base = await crypto.subtle.importKey("raw", te.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
	return crypto.subtle.deriveKey({
		name: "PBKDF2",
		salt,
		iterations: KDF_ITERS,
		hash: "SHA-256"
	}, base, {
		name: "AES-GCM",
		length: 256
	}, false, ["encrypt", "decrypt"]);
}
async function wrapSecrets(passphrase, secrets) {
	const salt = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(16));
	const sealed = await aesSeal(await passphraseKey(passphrase, salt), JSON.stringify(secrets));
	return {
		salt: bytesToB64(salt),
		iv: sealed.iv,
		ct: sealed.ct
	};
}
async function unwrapSecrets(passphrase, wrapped) {
	try {
		const text = await aesOpen(await passphraseKey(passphrase, b64ToBytes(wrapped.salt)), {
			iv: wrapped.iv,
			ct: wrapped.ct
		});
		const data = JSON.parse(text);
		if (!data?.deviceId || !data.privateJwk?.d || !data.signPrivateJwk?.d || !data.vaultKey) return null;
		return data;
	} catch {
		return null;
	}
}
async function probeSeal(vaultKey) {
	const key = await vaultCryptoKey(vaultKey);
	return await aesOpen(key, await aesSeal(key, "nock-seal")) === "nock-seal";
}
var LINK_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomLinkCode() {
	return [...crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(8))].map((b) => LINK_ALPHABET[b % 32]).join("");
}
function normalizeLinkCode(raw) {
	const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
	if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(code)) return null;
	return code;
}
function formatLinkCode(code) {
	return `${code.slice(0, 4)} ${code.slice(4)}`;
}
async function linkId(pairing) {
	const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-link:${pairing}`));
	return hex(new Uint8Array(hash)).slice(0, 32);
}
async function linkKey(passphrase, pairing) {
	const base = await crypto.subtle.importKey("raw", te.encode(`${passphrase}\n${pairing}`), "PBKDF2", false, ["deriveKey"]);
	return crypto.subtle.deriveKey({
		name: "PBKDF2",
		salt: te.encode("nock-link-v1"),
		iterations: 12e4,
		hash: "SHA-256"
	}, base, {
		name: "AES-GCM",
		length: 256
	}, false, ["encrypt", "decrypt"]);
}
async function sealLink(passphrase, pairing, text) {
	const sealed = await aesSeal(await linkKey(passphrase, pairing), text);
	return JSON.stringify(sealed);
}
async function openLink(passphrase, pairing, packed) {
	try {
		const sealed = JSON.parse(packed);
		if (!sealed?.iv || !sealed?.ct) return null;
		return await aesOpen(await linkKey(passphrase, pairing), sealed);
	} catch {
		return null;
	}
}
var LIST_KEY = "nock-installs-v1";
var ID_KEY$1 = "nock-install-id";
function thisInstallName() {
	if (typeof navigator === "undefined") return "This device";
	const ua = navigator.userAgent;
	if (/NockAndroid\//.test(ua)) return "This phone";
	if (/Android|iPhone|iPod|Mobile/i.test(ua)) return "Phone browser";
	return "This browser";
}
function thisInstallId() {
	let id = localStorage.getItem(ID_KEY$1);
	if (!id || !/^[a-f0-9]{16}$/.test(id)) {
		id = [...crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
		localStorage.setItem(ID_KEY$1, id);
	}
	return id;
}
function readInstalls() {
	try {
		const parsed = JSON.parse(localStorage.getItem(LIST_KEY) || "[]");
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((row) => row && /^[a-f0-9]{16}$/.test(row.id) && typeof row.name === "string");
	} catch {
		return [];
	}
}
function writeInstalls(rows) {
	localStorage.setItem(LIST_KEY, JSON.stringify(rows.slice(0, 12)));
}
function rememberInstall(extra = []) {
	const id = thisInstallId();
	const now = Date.now();
	const merged = /* @__PURE__ */ new Map();
	for (const row of [...extra, ...readInstalls()]) {
		if (!/^[a-f0-9]{16}$/.test(row.id)) continue;
		merged.set(row.id, {
			id: row.id,
			name: row.name.slice(0, 32),
			seen: row.seen || now
		});
	}
	merged.set(id, {
		id,
		name: thisInstallName(),
		seen: now
	});
	const rows = [...merged.values()].sort((a, b) => b.seen - a.seen);
	writeInstalls(rows);
	return rows;
}
function dropInstall(id) {
	if (id === thisInstallId()) return readInstalls();
	const rows = readInstalls().filter((row) => row.id !== id);
	writeInstalls(rows);
	return rows;
}
var VOICES = {
	"1842": {
		greet: ["Hey. You're in — I only answer codes, never numbers.", "Hi. Glad this didn't start with a phone prompt."],
		idle: [
			"I'm here. Keep it short if you can.",
			"Got it. The thread stays on your device.",
			"Noted. I'll stay on this code.",
			"Okay. Say the next thing plainly."
		],
		ask: ["Ask it straight. I don't need a number attached.", "I can answer that. The mesh already knows who you are."],
		onCall: "Tap the phone or camera in this thread. It uses your mic, not a carrier line.",
		onCode: "Your code is the whole address. Mine stays 1842.",
		onSeal: "Messages on my side are sealed to this device. I never see a phone number."
	},
	"3907": {
		greet: ["Hey.", "You're through."],
		idle: [
			"Listening.",
			"Say that again slower if it matters.",
			"Quiet here. That's fine.",
			"I caught it."
		],
		ask: ["Depends on the room you're in.", "I don't know yet. Try it out loud."],
		onCall: "A call is just air between devices. Start it when you want.",
		onCode: "Codes, not numbers. Mine is 3907.",
		onSeal: "Sealed is enough. I don't want a trail of digits."
	},
	"6520": {
		greet: ["Hello. Transport is up on this code.", "You're paired locally. I can answer from here."],
		idle: [
			"Received.",
			"That stays in the thread.",
			"Ack. No phone route involved.",
			"Logged on my side of the mesh."
		],
		ask: ["The short version: identity is the device key. The code is how people find it.", "Direct when both devices are awake. Otherwise a sealed relay. Either way, not a phone number."],
		onCall: "Voice and video ride this device's hardware. There is no PSTN hop.",
		onCode: "Four digits on purpose, so you can say it. The private key never moves.",
		onSeal: "ECDH P-256, then AES-GCM. I can't open your other threads."
	},
	"8174": {
		greet: ["Hi. Code looks right.", "Hello — I kept the afternoon clear."],
		idle: [
			"I see it.",
			"Hold that thought. The light's better in a minute.",
			"Alright.",
			"I'll remember the way you said it."
		],
		ask: ["Look at it once more before you decide.", "What do you want the frame to hold?"],
		onCall: "Video will show your camera. Mine stays on my device until a live pair connects.",
		onCode: "Tell people 8174. Don't give them a number I don't have.",
		onSeal: "Private is the point. I don't want this in someone else's contacts app."
	}
};
function pick(lines, n) {
	return lines[Math.abs(n) % lines.length] ?? lines[0];
}
function meshReply(code, text, turn) {
	const voice = VOICES[code];
	if (!voice) return "Got it.";
	const t = text.trim().toLowerCase();
	if (t.includes("call") || t.includes("video") || t.includes("voice") || t.includes("phone")) return voice.onCall;
	if (t.includes("code") || t.includes("number") || t.includes("username")) return voice.onCode;
	if (t.includes("encrypt") || t.includes("seal") || t.includes("private") || t.includes("lock") || t.includes("safe")) return voice.onSeal;
	if (t.includes("?")) return pick(voice.ask, turn);
	if (/^(hi|hey|hello|yo|hiya)\b/.test(t)) return pick(voice.greet, turn);
	return pick(voice.idle, turn + t.length);
}
var ID_KEY = "nock-identity-v1";
var VAULT_KEY = "nock-vault-v1";
var WIPE_FLAG = "nock-wiped-v3";
var PENDING_KEY = "nock-revoke-pending";
var REMOVED_NOTE = "nock-removed-note";
var receiving = /* @__PURE__ */ new Set();
function readPending() {
	try {
		const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
		if (!parsed?.code || !parsed.deviceId || !/^[a-f0-9]{16}$/.test(parsed.installId)) return null;
		return parsed;
	} catch {
		return null;
	}
}
async function flushPending() {
	const pending = readPending();
	if (!pending) return;
	if (await clearRevoke(pending.code, pending.deviceId, pending.installId)) localStorage.removeItem(PENDING_KEY);
}
function clearSecrets() {
	localStorage.removeItem(ID_KEY);
	localStorage.removeItem(VAULT_KEY);
	localStorage.removeItem("nock-installs-v1");
}
function wipeStoredAccount() {
	try {
		if (localStorage.getItem(WIPE_FLAG) === "1") return;
		localStorage.removeItem(ID_KEY);
		localStorage.removeItem(VAULT_KEY);
		localStorage.setItem(WIPE_FLAG, "1");
	} catch {}
}
var EMPTY = {
	contacts: [],
	messages: {},
	calls: [],
	unread: {}
};
var bootPromise = null;
var saveChain = Promise.resolve();
var pumping = false;
function isRecord(value) {
	return !!value && typeof value === "object";
}
function readRecord() {
	try {
		const raw = localStorage.getItem(ID_KEY);
		if (!raw) return null;
		const data = JSON.parse(raw);
		if (!isRecord(data) || typeof data.code !== "string" || typeof data.username !== "string") return null;
		if (data.v === 2 && isRecord(data.wrap) && isRecord(data.publicJwk) && isRecord(data.signPublicJwk)) return data;
		if (isRecord(data.privateJwk) && typeof data.privateJwk.d === "string" && typeof data.deviceId === "string") return data;
		return null;
	} catch {
		return null;
	}
}
function isV2(record) {
	return "v" in record && record.v === 2;
}
async function readVault(identity) {
	const raw = localStorage.getItem(VAULT_KEY);
	if (!raw || !identity.vaultKey) return EMPTY;
	try {
		const sealed = JSON.parse(raw);
		return await openVault(identity.vaultKey, sealed) ?? EMPTY;
	} catch {
		return EMPTY;
	}
}
async function readLegacyVault(identity) {
	const raw = localStorage.getItem(VAULT_KEY);
	if (!raw) return EMPTY;
	try {
		const sealed = JSON.parse(raw);
		return await openLegacyVault(identity.privateJwk, sealed) ?? EMPTY;
	} catch {
		return EMPTY;
	}
}
function persist(identity, vault) {
	if (!identity.vaultKey) return;
	saveChain = saveChain.then(async () => {
		const sealed = await sealVault(identity.vaultKey, vault);
		localStorage.setItem(VAULT_KEY, JSON.stringify(sealed));
	}).catch(() => void 0);
}
async function writeAccount(identity, passphrase) {
	const wrap = await wrapSecrets(passphrase, {
		deviceId: identity.deviceId,
		privateJwk: identity.privateJwk,
		signPrivateJwk: identity.signPrivateJwk,
		vaultKey: identity.vaultKey
	});
	const stored = {
		v: 2,
		username: identity.username,
		code: identity.code,
		deviceLabel: identity.deviceLabel,
		createdAt: identity.createdAt,
		publicJwk: identity.publicJwk,
		signPublicJwk: identity.signPublicJwk,
		wrap
	};
	localStorage.setItem(ID_KEY, JSON.stringify(stored));
}
function snapshot(state) {
	return {
		contacts: state.contacts,
		messages: state.messages,
		calls: state.calls,
		unread: state.unread
	};
}
function usernameError(name) {
	if (!/^[a-z0-9._]{3,18}$/.test(name)) return "Use 3–18 lowercase letters, numbers, dots, or underscores.";
	if (RESERVED_NAMES.has(name)) return "That name belongs to someone already listening.";
	return null;
}
async function buildIdentity(username) {
	const local = usernameError(username.trim().toLowerCase());
	if (local) return { error: local };
	const keys = await createKeyMaterial();
	const code = randomCode(RESERVED_CODES);
	return {
		username: username.trim().toLowerCase(),
		code,
		deviceId: randomId("d", 12),
		deviceLabel: await deviceLabel(keys.privateJwk),
		publicJwk: keys.publicJwk,
		privateJwk: keys.privateJwk,
		signPublicJwk: keys.signPublicJwk,
		signPrivateJwk: keys.signPrivateJwk,
		vaultKey: "",
		createdAt: Date.now()
	};
}
var useNock = create((set, get) => {
	const commit = (partial) => {
		set(partial);
		const state = get();
		if (state.identity && state.phase === "ready") persist(state.identity, snapshot(state));
	};
	const dropRevoked = async (pending) => {
		try {
			clearSecrets();
			localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
			sessionStorage.setItem(REMOVED_NOTE, "1");
		} catch {}
		set({
			phase: "onboard",
			identity: null,
			locked: null,
			contacts: [],
			messages: {},
			calls: [],
			unread: {},
			thread: null,
			call: null,
			typing: null,
			direct: {},
			sealOk: null
		});
		await flushPending();
	};
	return {
		phase: "boot",
		identity: null,
		locked: null,
		contacts: [],
		messages: {},
		calls: [],
		unread: {},
		tab: "chats",
		thread: null,
		call: null,
		incoming: null,
		remoteStream: null,
		typing: null,
		direct: {},
		sealOk: null,
		boot: () => {
			if (!bootPromise) bootPromise = (async () => {
				try {
					wipeStoredAccount();
					await flushPending();
					const record = readRecord();
					if (!record) {
						set({ phase: "onboard" });
						return;
					}
					if (!isV2(record)) {
						const vault = await readLegacyVault(record);
						set({
							phase: "upgrade",
							identity: {
								...record,
								signPublicJwk: record.publicJwk,
								signPrivateJwk: { ...record.privateJwk },
								vaultKey: ""
							},
							locked: {
								username: record.username,
								code: record.code,
								deviceLabel: record.deviceLabel
							},
							contacts: vault.contacts,
							messages: vault.messages,
							calls: vault.calls,
							unread: vault.unread
						});
						return;
					}
					set({
						phase: "unlock",
						identity: null,
						locked: {
							username: record.username,
							code: record.code,
							deviceLabel: record.deviceLabel
						}
					});
				} catch (error) {
					console.error("[nock] boot failed", error);
					bootPromise = null;
					set({
						phase: "onboard",
						identity: null,
						locked: null
					});
				}
			})();
			return bootPromise;
		},
		unlock: async (passphrase) => {
			const record = readRecord();
			if (!record || !isV2(record)) return {
				ok: false,
				error: "This device has no locked account."
			};
			const secrets = await unwrapSecrets(passphrase, record.wrap);
			if (!secrets) return {
				ok: false,
				error: "That lock code doesn't open this device."
			};
			const identity = {
				username: record.username,
				code: record.code,
				deviceId: secrets.deviceId,
				deviceLabel: record.deviceLabel,
				publicJwk: record.publicJwk,
				privateJwk: secrets.privateJwk,
				signPublicJwk: record.signPublicJwk,
				signPrivateJwk: secrets.signPrivateJwk,
				vaultKey: secrets.vaultKey,
				createdAt: record.createdAt
			};
			const vault = await readVault(identity);
			const installId = thisInstallId();
			if (await fetchRevoke(identity.code, identity.deviceId, installId) === true) {
				await dropRevoked({
					code: identity.code,
					deviceId: identity.deviceId,
					installId
				});
				return {
					ok: false,
					error: "This device was removed. Its key is gone. You can link it again."
				};
			}
			set({
				identity,
				locked: null,
				phase: "ready",
				contacts: vault.contacts,
				messages: vault.messages,
				calls: vault.calls,
				unread: vault.unread
			});
			return { ok: true };
		},
		protect: async (passphrase) => {
			const problem = passphraseError(passphrase);
			if (problem) return {
				ok: false,
				error: problem
			};
			const current = get().identity;
			if (!current?.privateJwk?.d) return {
				ok: false,
				error: "This device isn't ready."
			};
			const signing = await createKeyMaterial();
			const identity = {
				...current,
				signPublicJwk: signing.signPublicJwk,
				signPrivateJwk: signing.signPrivateJwk,
				vaultKey: randomVaultKey()
			};
			const published = await publishIdentity(identity);
			if (published === "username" || published === "code") return {
				ok: false,
				error: "Could not publish the signing key. Try again."
			};
			await writeAccount(identity, passphrase);
			set({
				identity,
				phase: "ready",
				locked: null
			});
			persist(identity, snapshot({
				...get(),
				identity
			}));
			return { ok: true };
		},
		releaseIfRevoked: async () => {
			await flushPending();
			const identity = get().identity;
			if (!identity || get().phase !== "ready") return false;
			const installId = thisInstallId();
			if (await fetchRevoke(identity.code, identity.deviceId, installId) !== true) return false;
			await dropRevoked({
				code: identity.code,
				deviceId: identity.deviceId,
				installId
			});
			return true;
		},
		lock: () => {
			const identity = get().identity;
			set({
				phase: "unlock",
				identity: null,
				locked: identity ? {
					username: identity.username,
					code: identity.code,
					deviceLabel: identity.deviceLabel
				} : get().locked,
				contacts: [],
				messages: {},
				calls: [],
				unread: {},
				thread: null,
				call: null,
				typing: null,
				direct: {},
				sealOk: null
			});
		},
		shareDevice: async (passphrase) => {
			const record = readRecord();
			if (!record || !isV2(record)) return {
				ok: false,
				error: "Unlock this device first."
			};
			const secrets = await unwrapSecrets(passphrase, record.wrap);
			if (!secrets) return {
				ok: false,
				error: "That lock code doesn't open this device."
			};
			const installs = rememberInstall();
			const body = JSON.stringify({
				username: record.username,
				code: record.code,
				deviceLabel: record.deviceLabel,
				createdAt: record.createdAt,
				publicJwk: record.publicJwk,
				signPublicJwk: record.signPublicJwk,
				deviceId: secrets.deviceId,
				privateJwk: secrets.privateJwk,
				signPrivateJwk: secrets.signPrivateJwk,
				vaultKey: secrets.vaultKey,
				vault: localStorage.getItem(VAULT_KEY),
				installs
			});
			if (await publishIdentity({
				username: record.username,
				code: record.code,
				deviceId: secrets.deviceId,
				deviceLabel: record.deviceLabel,
				publicJwk: record.publicJwk,
				privateJwk: secrets.privateJwk,
				signPublicJwk: record.signPublicJwk,
				signPrivateJwk: secrets.signPrivateJwk,
				vaultKey: secrets.vaultKey,
				createdAt: record.createdAt
			}) === "offline") return {
				ok: false,
				error: "The mesh didn't take the link. Try again."
			};
			for (let attempt = 0; attempt < 8; attempt += 1) {
				const pairing = randomLinkCode();
				const packed = await sealLink(passphrase, pairing, body);
				const stored = await publishLink(record.code, secrets.deviceId, await linkId(pairing), packed, pairing);
				if (stored === "ok") return {
					ok: true,
					pairing
				};
				if (stored === "collision") continue;
				return {
					ok: false,
					error: "The mesh didn't take the link. Try again."
				};
			}
			return {
				ok: false,
				error: "Could not make a unique link code. Try again."
			};
		},
		adoptDevice: async (pairingRaw, passphrase) => {
			await flushPending();
			if (passphrase.length < 4 || passphrase.length > 8) return {
				ok: false,
				error: "Use 4 to 8 characters."
			};
			const pairing = normalizeLinkCode(pairingRaw);
			if (!pairing) return {
				ok: false,
				error: "Enter the 8-character link code."
			};
			const packed = await fetchLink(pairing);
			if (!packed) return {
				ok: false,
				error: "That code is not active. Make a new one on the other Nock."
			};
			const text = await openLink(passphrase, pairing, packed);
			if (!text) return {
				ok: false,
				error: "That lock code does not open this key."
			};
			let data;
			try {
				data = JSON.parse(text);
			} catch {
				return {
					ok: false,
					error: "That link was damaged."
				};
			}
			if (!data.username || !data.code || !data.deviceId || !data.privateJwk?.d || !data.signPrivateJwk?.d || !data.vaultKey || !data.publicJwk || !data.signPublicJwk) return {
				ok: false,
				error: "That link was damaged."
			};
			const identity = {
				username: data.username,
				code: data.code,
				deviceId: data.deviceId,
				deviceLabel: data.deviceLabel || await deviceLabel(data.privateJwk),
				publicJwk: data.publicJwk,
				privateJwk: data.privateJwk,
				signPublicJwk: data.signPublicJwk,
				signPrivateJwk: data.signPrivateJwk,
				vaultKey: data.vaultKey,
				createdAt: data.createdAt || Date.now()
			};
			await writeAccount(identity, passphrase);
			if (data.vault) localStorage.setItem(VAULT_KEY, data.vault);
			else localStorage.removeItem(VAULT_KEY);
			rememberInstall(data.installs);
			try {
				localStorage.removeItem(PENDING_KEY);
			} catch {}
			await clearRevoke(identity.code, identity.deviceId, thisInstallId());
			publishInstall(identity.code, identity.deviceId, thisInstallId(), thisInstallName());
			const vault = await readVault(identity);
			set({
				identity,
				locked: null,
				phase: "ready",
				contacts: vault.contacts,
				messages: vault.messages,
				calls: vault.calls,
				unread: vault.unread,
				tab: "chats",
				thread: null,
				call: null
			});
			return { ok: true };
		},
		changeLock: async (current, next) => {
			const problem = passphraseError(next);
			if (problem) return {
				ok: false,
				error: problem
			};
			const record = readRecord();
			const identity = get().identity;
			if (!record || !isV2(record) || !identity) return {
				ok: false,
				error: "Unlock this device first."
			};
			if (!await unwrapSecrets(current, record.wrap)) return {
				ok: false,
				error: "That lock code doesn't open this device."
			};
			await writeAccount(identity, next);
			return { ok: true };
		},
		createIdentity: async (draft, passphrase) => {
			const local = usernameError(draft.username);
			if (local) return {
				ok: false,
				error: local
			};
			const problem = passphraseError(passphrase);
			if (problem) return {
				ok: false,
				error: problem
			};
			let identity = {
				...draft,
				vaultKey: randomVaultKey()
			};
			let published = await publishIdentity(identity);
			if (published === "code") {
				identity = {
					...identity,
					code: randomCode(/* @__PURE__ */ new Set([identity.code, ...RESERVED_CODES]))
				};
				published = await publishIdentity(identity);
			}
			if (published === "username") return {
				ok: false,
				error: "That username is already on the mesh."
			};
			if (published === "code") return {
				ok: false,
				error: "Could not reserve a code. Try again."
			};
			await writeAccount(identity, passphrase);
			localStorage.removeItem(VAULT_KEY);
			set({
				identity,
				locked: null,
				contacts: [],
				messages: {},
				calls: [],
				unread: {},
				phase: "ready",
				tab: "chats",
				thread: null
			});
			persist(identity, EMPTY);
			return { ok: true };
		},
		setTab: (tab) => set({
			tab,
			thread: null,
			call: null
		}),
		openThread: (code) => {
			if (!code) {
				set({ thread: null });
				return;
			}
			const unread = {
				...get().unread,
				[code]: 0
			};
			commit({
				thread: code,
				tab: "chats",
				call: null,
				unread
			});
		},
		addByCode: async (raw) => {
			const code = raw.replace(/\D/g, "").slice(0, 4);
			const me = get().identity;
			if (!me) return "Set up this device first.";
			if (code.length !== 4) return "Codes are 4 digits.";
			if (code === me.code) return "That's your code.";
			if (get().contacts.some((c) => c.code === code)) {
				get().openThread(code);
				return null;
			}
			const mesh = meshByCode(code);
			if (mesh) {
				commit({ contacts: [...get().contacts, mesh] });
				get().openThread(code);
				return null;
			}
			try {
				const found = await lookupCode(code).catch(() => null);
				const contact = {
					code,
					name: found?.username || `nock:${code}`,
					about: found?.signJwk ? "Direct device" : "Saved contact",
					kind: "direct",
					presence: found?.signJwk ? "online" : "away",
					publicJwk: found?.publicJwk,
					signPublicJwk: found?.signJwk ?? void 0
				};
				commit({ contacts: [...get().contacts, contact] });
				get().openThread(code);
				return null;
			} catch {
				return "The mesh didn't answer. Try again in a moment.";
			}
		},
		removeContact: (code) => {
			const messages = { ...get().messages };
			delete messages[code];
			const unread = { ...get().unread };
			delete unread[code];
			commit({
				contacts: get().contacts.filter((c) => c.code !== code),
				messages,
				unread,
				thread: get().thread === code ? null : get().thread,
				call: get().call?.code === code ? null : get().call
			});
		},
		deleteChat: (code) => {
			const messages = { ...get().messages };
			delete messages[code];
			const unread = { ...get().unread };
			delete unread[code];
			commit({
				messages,
				unread,
				thread: get().thread === code ? null : get().thread
			});
		},
		pumpOutbox: async () => {
			if (pumping) return;
			const identity = get().identity;
			if (!identity || get().phase !== "ready") return;
			pumping = true;
			try {
				let contacts = get().contacts;
				for (const contact of contacts) {
					if (contact.kind !== "direct" || contact.publicJwk && contact.signPublicJwk) continue;
					const found = await lookupCode(contact.code).catch(() => null);
					if (!found?.publicJwk || !found.signJwk) continue;
					const signJwk = found.signJwk;
					const publicJwk = found.publicJwk;
					contacts = contacts.map((row) => row.code === contact.code ? {
						...row,
						name: found.username || row.name,
						about: "Direct device",
						presence: "online",
						publicJwk,
						signPublicJwk: signJwk
					} : row);
				}
				if (contacts !== get().contacts) commit({ contacts });
				for (const [code, list] of Object.entries(get().messages)) {
					const contact = get().contacts.find((row) => row.code === code);
					if (!contact || contact.kind === "mesh" || !contact.publicJwk || !contact.signPublicJwk) continue;
					for (const message of list) {
						if (message.from !== "me" || message.delivery !== "pending" && message.delivery !== "held") continue;
						const sealed = await sealText(identity, contact.publicJwk, message.text);
						const unsigned = {
							t: "msg",
							v: 2,
							id: message.id,
							iv: sealed.iv,
							ct: sealed.ct,
							fromCode: identity.code,
							fromName: identity.username,
							fromPub: identity.publicJwk,
							signPub: identity.signPublicJwk,
							ts: message.ts
						};
						if (!await deliverLive(identity, code, {
							...unsigned,
							sig: await signEnvelope(identity, unsigned)
						})) continue;
						const next = (get().messages[code] ?? []).map((row) => row.id === message.id ? {
							...row,
							delivery: "sealed"
						} : row);
						commit({ messages: {
							...get().messages,
							[code]: next
						} });
					}
				}
			} finally {
				pumping = false;
			}
		},
		send: async (text) => {
			const trimmed = text.trim();
			const code = get().thread;
			const identity = get().identity;
			if (!trimmed || !code || !identity) return;
			const contact = get().contacts.find((c) => c.code === code);
			if (!contact) return;
			const message = {
				id: randomId("m", 6),
				from: "me",
				text: trimmed.slice(0, 2e3),
				ts: Date.now(),
				delivery: contact.kind === "mesh" ? "device" : "pending"
			};
			const prev = get().messages[code] ?? [];
			commit({ messages: {
				...get().messages,
				[code]: [...prev, message]
			} });
			if (contact.kind === "mesh") {
				const delay = 700 + Math.min(trimmed.length * 14, 1100);
				set({ typing: code });
				window.setTimeout(() => {
					if (get().typing === code) set({ typing: null });
					if (!get().contacts.some((c) => c.code === code)) return;
					const turn = (get().messages[code] ?? []).length;
					const reply = {
						id: randomId("m", 6),
						from: "them",
						text: meshReply(code, trimmed, turn),
						ts: Date.now(),
						delivery: "device"
					};
					const list = get().messages[code] ?? [];
					const unread = get().thread === code ? get().unread : {
						...get().unread,
						[code]: (get().unread[code] ?? 0) + 1
					};
					commit({
						messages: {
							...get().messages,
							[code]: [...list, reply]
						},
						unread
					});
				}, delay);
				return;
			}
			if (!contact.publicJwk || !contact.signPublicJwk) return;
			const sealed = await sealText(identity, contact.publicJwk, message.text);
			const unsigned = {
				t: "msg",
				v: 2,
				id: message.id,
				iv: sealed.iv,
				ct: sealed.ct,
				fromCode: identity.code,
				fromName: identity.username,
				fromPub: identity.publicJwk,
				signPub: identity.signPublicJwk,
				ts: message.ts
			};
			if (!await deliverLive(identity, code, {
				...unsigned,
				sig: await signEnvelope(identity, unsigned)
			})) return;
			const list = (get().messages[code] ?? []).map((m) => m.id === message.id ? {
				...m,
				delivery: "sealed"
			} : m);
			commit({ messages: {
				...get().messages,
				[code]: list
			} });
		},
		receive: async (env) => {
			const identity = get().identity;
			if (!identity || env.fromCode === identity.code || env.v !== 2) return;
			if (receiving.has(env.id)) return;
			receiving.add(env.id);
			if (!await verifyEnvelope(env)) {
				receiving.delete(env.id);
				return;
			}
			if (Object.values(get().messages).some((list) => list.some((m) => m.id === env.id))) return;
			let contacts = get().contacts;
			const known = contacts.find((c) => c.code === env.fromCode);
			if (known?.kind === "mesh") return;
			if (known?.publicJwk && !sameKey(known.publicJwk, env.fromPub)) return;
			if (known?.signPublicJwk && !sameKey(known.signPublicJwk, env.signPub)) return;
			const text = await openText(identity, known?.publicJwk ?? env.fromPub, {
				iv: env.iv,
				ct: env.ct
			});
			if (!text) return;
			if (!known) contacts = [...contacts, {
				code: env.fromCode,
				name: env.fromName,
				about: "Reached you with your code",
				kind: "direct",
				presence: "online",
				publicJwk: env.fromPub,
				signPublicJwk: env.signPub
			}];
			const list = get().messages[env.fromCode] ?? [];
			const unread = get().thread === env.fromCode ? get().unread : {
				...get().unread,
				[env.fromCode]: (get().unread[env.fromCode] ?? 0) + 1
			};
			commit({
				contacts,
				unread,
				messages: {
					...get().messages,
					[env.fromCode]: [...list, {
						id: env.id,
						from: "them",
						text,
						ts: env.ts || Date.now(),
						delivery: "sealed"
					}]
				}
			});
		},
		setDirect: (code, on) => set({ direct: {
			...get().direct,
			[code]: on
		} }),
		startCall: (kind) => {
			const code = get().thread;
			const contact = get().contacts.find((c) => c.code === code);
			if (!contact) return;
			set({
				call: {
					code: contact.code,
					name: contact.name,
					kind,
					startedAt: Date.now()
				},
				incoming: null,
				remoteStream: null
			});
		},
		acceptCall: () => {
			const incoming = get().incoming;
			if (!incoming) return;
			set({
				call: {
					code: incoming.code,
					name: incoming.name,
					kind: incoming.kind,
					startedAt: Date.now()
				},
				incoming: null,
				remoteStream: get().remoteStream,
				thread: incoming.code,
				tab: "chats"
			});
		},
		declineCall: () => set({ incoming: null }),
		setIncoming: (incoming) => set({ incoming }),
		setRemoteStream: (code, stream) => {
			if (get().call?.code === code || get().incoming?.code === code) set({ remoteStream: stream });
		},
		endCall: () => {
			const call = get().call;
			if (!call) return;
			const record = {
				id: randomId("c", 5),
				code: call.code,
				name: call.name,
				kind: call.kind,
				startedAt: call.startedAt,
				durationSec: Math.max(1, Math.round((Date.now() - call.startedAt) / 1e3))
			};
			commit({
				call: null,
				calls: [record, ...get().calls]
			});
			set({
				remoteStream: null,
				incoming: null
			});
		},
		checkSeal: async () => {
			const identity = get().identity;
			if (!identity?.vaultKey) return;
			set({ sealOk: await probeSeal(identity.vaultKey) });
		}
	};
});
function monogram(name) {
	const clean = (name || "").trim();
	if (!clean) return "·";
	const parts = clean.split(/\s+/);
	return (parts.length > 1 ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}` : clean.slice(0, 2)).toUpperCase();
}
function shortWhen(ts) {
	const delta = Date.now() - ts;
	if (delta < 6e4) return "Now";
	if (delta < 36e5) return `${Math.floor(delta / 6e4)}m`;
	if (delta < 864e5) return new Date(ts).toLocaleTimeString([], {
		hour: "numeric",
		minute: "2-digit"
	});
	return new Date(ts).toLocaleDateString([], {
		month: "short",
		day: "numeric"
	});
}
function clock(total) {
	return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, "0")}`;
}
var NO_MESSAGES = [];
function lastOf(messages) {
	return messages?.[messages.length - 1];
}
function Avatar({ name, className }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
		className: cn("grid size-11 shrink-0 place-items-center rounded-full bg-elevated text-sm font-medium text-fg", className),
		"aria-hidden": "true",
		children: monogram(name)
	});
}
function usePhoneLayout() {
	const [phone, setPhone] = (0, import_react.useState)(true);
	(0, import_react.useEffect)(() => {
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
function Frame({ children }) {
	if (usePhoneLayout()) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: "h-full min-h-0 bg-ink text-fg",
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
			className: "mx-auto flex h-full min-h-0 w-full max-w-[430px] flex-col overflow-hidden bg-ink",
			children
		})
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full min-h-0 bg-field text-fg",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(DeskNav, {}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("main", {
			className: "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-ink",
			children
		})]
	});
}
function AndroidInstall({ detail = false }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
		className: detail ? "nock-apk mt-3 rounded-3xl bg-surface p-4" : "nock-apk flex flex-col gap-2",
		children: [detail ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "text-sm text-subtle",
			children: "Android · version 2.1.1"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "mt-2 text-sm text-muted",
			children: "The phone opens this same Nock. It does not ask for an address. Use a link code if it should share this device key."
		})] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "text-center text-xs text-subtle",
			children: "Android · version 2.1.1"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
			className: detail ? "press mt-4 inline-flex h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-accent-fg" : "press inline-flex h-11 w-full items-center justify-center rounded-full border border-line text-sm font-medium text-fg",
			href: "/api/android",
			rel: "noopener",
			onClick: (event) => {
				const site = encodeURIComponent(window.location.origin);
				event.currentTarget.href = `/api/android?site=${site}`;
			},
			children: "Download Nock.apk"
		})]
	});
}
function Boot() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full flex-col justify-end px-6 pb-16",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "font-display text-5xl tracking-tight",
			children: "Nock"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "mt-3 text-muted",
			children: "Opening this device…"
		})]
	});
}
function Onboarding() {
	const createIdentity = useNock((s) => s.createIdentity);
	const [step, setStep] = (0, import_react.useState)(0);
	const [username, setUsername] = (0, import_react.useState)("");
	const [passphrase, setPassphrase] = (0, import_react.useState)("");
	const [confirm, setConfirm] = (0, import_react.useState)("");
	const [error, setError] = (0, import_react.useState)(null);
	const [linking, setLinking] = (0, import_react.useState)(false);
	const [removed] = (0, import_react.useState)(() => {
		try {
			return sessionStorage.getItem("nock-removed-note") === "1";
		} catch {
			return false;
		}
	});
	const valid = /^[a-z0-9._]{3,18}$/.test(username);
	if (linking) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: "flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]",
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ExistingKey, { onBack: () => {
			setError(null);
			setLinking(false);
		} })
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "flex gap-2",
				"aria-hidden": "true",
				children: [
					0,
					1,
					2,
					3
				].map((n) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: cn("h-1 flex-1 rounded-full", n <= step ? "bg-accent" : "bg-elevated") }, n))
			}),
			step === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "rise mt-10 flex flex-1 flex-col",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm text-subtle",
						children: "Private mesh"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						className: "mt-3 font-display text-4xl leading-tight tracking-tight",
						children: "No phone number. Ever."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-4 text-muted",
						children: "Nock never asks for a mobile number and cannot pretend to be one. Your account is this device: a username, a lock of 4 to 8 characters that never leaves this device, and a friend code that does not change."
					}),
					removed && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-4 text-sm text-muted",
						children: "This device was removed, so its key was deleted. Link it again, or make a new account."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "mt-auto flex flex-col gap-3",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
								className: "w-full",
								size: "lg",
								onClick: () => setStep(1),
								children: "Continue"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
								variant: "ghost",
								className: "w-full",
								onClick: () => setLinking(true),
								children: "I already have a device key"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AndroidInstall, {})
						]
					})
				]
			}),
			step === 1 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				className: "rise mt-10 flex flex-1 flex-col",
				onSubmit: (event) => {
					event.preventDefault();
					if (!valid) {
						setError("Use 3–18 lowercase letters, numbers, dots, or underscores.");
						return;
					}
					setError(null);
					setStep(2);
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						className: "font-display text-4xl leading-tight tracking-tight",
						children: "What should people call you?"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-muted",
						children: "Permanent on this device. The code, not the name, is how you are found."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						className: "mt-8 text-sm text-subtle",
						htmlFor: "username",
						children: "Username"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						id: "username",
						autoCapitalize: "none",
						autoCorrect: "off",
						spellCheck: false,
						value: username,
						onChange: (event) => {
							setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 18));
							setError(null);
						},
						placeholder: "your name",
						className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none placeholder:text-subtle"
					}),
					error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-sm text-muted",
						role: "alert",
						children: error
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "mt-auto flex gap-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							variant: "ghost",
							className: "flex-1",
							onClick: () => setStep(0),
							children: "Back"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							className: "flex-1",
							type: "submit",
							disabled: !valid,
							children: "Continue"
						})]
					})
				]
			}),
			step === 2 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				className: "rise mt-10 flex flex-1 flex-col",
				onSubmit: (event) => {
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
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						className: "font-display text-4xl leading-tight tracking-tight",
						children: "Choose a lock"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-muted",
						children: "4 to 8 characters. This stays on this device and is not your friend code. Nock does not store it and does not send it."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						className: "mt-8 text-sm text-subtle",
						htmlFor: "passphrase",
						children: "Lock"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						id: "passphrase",
						type: "password",
						autoComplete: "new-password",
						maxLength: 8,
						value: passphrase,
						onChange: (event) => {
							setPassphrase(event.target.value.slice(0, 8));
							setError(null);
						},
						className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						className: "mt-4 text-sm text-subtle",
						htmlFor: "passphrase-again",
						children: "Again"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						id: "passphrase-again",
						type: "password",
						autoComplete: "new-password",
						maxLength: 8,
						value: confirm,
						onChange: (event) => {
							setConfirm(event.target.value.slice(0, 8));
							setError(null);
						},
						className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
					}),
					error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-sm text-muted",
						role: "alert",
						children: error
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "mt-auto flex gap-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							variant: "ghost",
							className: "flex-1",
							onClick: () => setStep(1),
							children: "Back"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							className: "flex-1",
							type: "submit",
							disabled: passphrase.length < 4 || confirm.length < 4,
							children: "Continue"
						})]
					})
				]
			}),
			step === 3 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CodeStep, {
				username,
				error,
				onError: setError,
				onBack: () => {
					setError(null);
					setStep(2);
				},
				onFinish: (draft) => createIdentity(draft, passphrase)
			}, username)
		]
	});
}
function CodeStep({ username, error, onError, onBack, onFinish }) {
	const [draft, setDraft] = (0, import_react.useState)(null);
	const [busy, setBusy] = (0, import_react.useState)(false);
	(0, import_react.useEffect)(() => {
		let cancel = false;
		buildIdentity(username).then((result) => {
			if (cancel) return;
			if ("error" in result) onError(result.error);
			else setDraft(result);
		});
		return () => {
			cancel = true;
		};
	}, [onError, username]);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "rise mt-10 flex flex-1 flex-col",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "font-display text-4xl tracking-tight",
				children: "Your code"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
				className: "mt-3 text-muted",
				children: [
					"Share this. It is tied to ",
					username,
					" on this device and does not change. People need it to add you."
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "mt-8 flex justify-center gap-2",
				children: (draft?.code ?? "····").split("").map((digit, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "grid h-16 w-14 place-items-center rounded-2xl bg-elevated text-2xl font-medium tabular-nums",
					children: digit
				}, `${digit}-${index}`))
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-8 text-sm text-subtle",
				children: "Device key"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-1 font-mono text-sm tracking-wide text-fg",
				children: draft?.deviceLabel ?? "Reading hardware…"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				children: "Mixed from this hardware profile and a private key that stays wrapped on the install. It stands in for a phone number."
			}),
			error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				role: "alert",
				children: error
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "mt-auto flex gap-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					variant: "ghost",
					className: "flex-1",
					onClick: onBack,
					disabled: busy,
					children: "Back"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					className: "flex-1",
					size: "lg",
					disabled: busy || !draft,
					onClick: () => {
						if (!draft) return;
						setBusy(true);
						onFinish(draft).then((result) => {
							setBusy(false);
							if (!result.ok) onError(result.error);
						});
					},
					children: busy ? "Saving…" : "Enter Nock"
				})]
			})
		]
	});
}
function TabBar() {
	const tab = useNock((s) => s.tab);
	const setTab = useNock((s) => s.setTab);
	const unread = useNock((s) => s.unread);
	const total = Object.values(unread).reduce((sum, n) => sum + n, 0);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("nav", {
		"aria-label": "Primary",
		className: "sticky bottom-0 z-20 grid shrink-0 grid-cols-4 border-t border-line bg-ink pb-[max(0.35rem,env(safe-area-inset-bottom))]",
		children: [
			{
				id: "chats",
				label: "Chats",
				icon: MessageCircle
			},
			{
				id: "calls",
				label: "Calls",
				icon: Phone
			},
			{
				id: "people",
				label: "People",
				icon: Users
			},
			{
				id: "you",
				label: "You",
				icon: UserRound
			}
		].map((item) => {
			const Icon = item.icon;
			const on = tab === item.id;
			return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				className: cn("press flex h-14 flex-col items-center justify-center gap-1 text-xs", on ? "text-fg" : "text-subtle"),
				"aria-current": on ? "page" : void 0,
				onClick: () => setTab(item.id),
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
					className: "relative",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Icon, {
						className: "size-5",
						strokeWidth: 1.75
					}), item.id === "chats" && total > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "absolute -top-1 -right-2 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-xs font-medium text-accent-fg tabular-nums",
						children: total
					})]
				}), item.label]
			}, item.id);
		})
	});
}
function Chats() {
	const contacts = useNock((s) => s.contacts);
	const messages = useNock((s) => s.messages);
	const unread = useNock((s) => s.unread);
	const openThread = useNock((s) => s.openThread);
	const deleteChat = useNock((s) => s.deleteChat);
	const setTab = useNock((s) => s.setTab);
	const [query, setQuery] = (0, import_react.useState)("");
	const rows = (0, import_react.useMemo)(() => {
		const needle = query.trim().toLowerCase();
		return contacts.filter((c) => (messages[c.code]?.length ?? 0) > 0).filter((c) => !needle || (c.name || "").toLowerCase().includes(needle) || c.code.includes(needle)).slice().sort((a, b) => (lastOf(messages[b.code])?.ts ?? 0) - (lastOf(messages[a.code])?.ts ?? 0));
	}, [
		contacts,
		messages,
		query
	]);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
				className: "px-5 pt-6 pb-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-sm text-subtle",
					children: "Nock"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
					className: "font-display text-4xl tracking-tight",
					children: "Chats"
				})]
			}),
			contacts.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "px-5 pb-3",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
					value: query,
					onChange: (event) => setQuery(event.target.value),
					placeholder: "Search",
					"aria-label": "Search chats",
					className: "h-11 w-full rounded-full bg-elevated px-4 text-base outline-none placeholder:text-subtle"
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4",
				children: rows.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "px-3 pt-10",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
							className: "font-display text-3xl tracking-tight",
							children: contacts.length === 0 ? "No threads yet" : query ? "No matches" : "No chats yet"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "mt-3 max-w-xs text-muted",
							children: contacts.length === 0 ? "Add someone with their 4-digit code. A phone number will not reach them." : query ? "Try a name or a code." : "People you add stay in People. A chat shows up here after the first message."
						}),
						contacts.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							className: "mt-6",
							onClick: () => setTab("people"),
							children: "Add a code"
						})
					]
				}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { children: rows.map((person) => {
					const last = lastOf(messages[person.code]);
					const count = unread[person.code] ?? 0;
					return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", {
						className: "flex items-center",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => openThread(person.code),
							className: "press flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, { name: person.name }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "min-w-0 flex-1",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "flex items-baseline justify-between gap-3",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "truncate font-medium",
										children: person.name
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "shrink-0 text-xs text-subtle tabular-nums",
										children: last ? shortWhen(last.ts) : person.code
									})]
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "mt-0.5 flex items-center justify-between gap-3",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "truncate text-sm text-muted",
										children: last?.text ?? `nock:${person.code}`
									}), count > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-medium text-accent-fg tabular-nums",
										children: count
									})]
								})]
							})]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "press grid size-11 shrink-0 place-items-center text-subtle",
							"aria-label": `Delete chat with ${person.name}`,
							onClick: () => deleteChat(person.code),
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Trash2, {
								className: "size-4",
								strokeWidth: 1.75
							})
						})]
					}, person.code);
				}) })
			})
		]
	});
}
function Thread() {
	const code = useNock((s) => s.thread);
	const contact = useNock((s) => s.contacts.find((c) => c.code === code));
	const messages = useNock((s) => code ? s.messages[code] ?? NO_MESSAGES : NO_MESSAGES);
	const typing = useNock((s) => s.typing === code);
	const direct = useNock((s) => code ? s.direct[code] : false);
	const openThread = useNock((s) => s.openThread);
	const send = useNock((s) => s.send);
	const startCall = useNock((s) => s.startCall);
	const deleteChat = useNock((s) => s.deleteChat);
	const [text, setText] = (0, import_react.useState)("");
	const [confirm, setConfirm] = (0, import_react.useState)(false);
	const scroller = (0, import_react.useRef)(null);
	(0, import_react.useEffect)(() => {
		const el = scroller.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
	}, [messages.length, typing]);
	if (!contact || !code) return null;
	const transport = contact.kind === "mesh" ? "On this device · sealed at rest" : direct ? "Direct · end to end" : "Sealed relay · end to end";
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
				className: "flex items-center gap-2 border-b border-line px-2 py-2",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "quiet",
						size: "icon",
						"aria-label": "Back to chats",
						onClick: () => openThread(null),
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowLeft, {
							className: "size-5",
							strokeWidth: 1.75
						})
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, {
						name: contact.name,
						className: "size-10"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "min-w-0 flex-1",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "truncate font-medium",
							children: contact.name
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "flex items-center gap-1 truncate text-xs text-subtle",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Lock, {
									className: "size-3",
									strokeWidth: 1.75
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "tabular-nums",
									children: contact.code
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									"aria-hidden": "true",
									children: "·"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "truncate",
									children: transport
								})
							]
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "quiet",
						size: "icon",
						"aria-label": "Voice call",
						onClick: () => startCall("voice"),
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Phone, {
							className: "size-5",
							strokeWidth: 1.75
						})
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "quiet",
						size: "icon",
						"aria-label": "Video call",
						onClick: () => startCall("video"),
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Video, {
							className: "size-5",
							strokeWidth: 1.75
						})
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				ref: scroller,
				className: "scroll min-h-0 flex-1 overflow-y-auto px-4 py-4",
				children: [
					messages.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mx-auto mt-8 max-w-xs text-center text-sm text-subtle",
						children: "This thread is empty. What you send is sealed before it is stored."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", {
						className: "flex flex-col gap-2",
						children: messages.map((message, index) => {
							const mine = message.from === "me";
							const next = messages[index + 1];
							const showMeta = !next || next.from !== message.from;
							return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", {
								className: cn("bubble-in flex", mine ? "justify-end" : "justify-start"),
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									className: "max-w-[80%]",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
										className: cn("rounded-2xl px-3.5 py-2.5 text-sm leading-snug break-words", mine ? "rounded-br-md bg-accent text-accent-fg" : "rounded-bl-md bg-elevated text-fg"),
										children: message.text
									}), showMeta && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
										className: cn("mt-1 px-1 text-xs text-subtle tabular-nums", mine && "text-right"),
										children: [
											shortWhen(message.ts),
											mine && message.delivery === "sealed" ? " · Sealed" : "",
											mine && message.delivery === "device" ? " · On device" : "",
											mine && message.delivery === "pending" ? " · Sending" : "",
											mine && message.delivery === "held" ? " · Held here" : ""
										]
									})]
								})
							}, message.id);
						})
					}),
					typing && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "mt-3 flex w-fit gap-1 rounded-2xl bg-elevated px-3 py-3",
						"aria-label": "Typing",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot size-1.5 rounded-full bg-muted" }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot size-1.5 rounded-full bg-muted" }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dot size-1.5 rounded-full bg-muted" })
						]
					})
				]
			}),
			confirm ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "border-t border-line px-4 py-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
					className: "text-sm text-muted",
					children: [
						"Delete this chat? ",
						contact.name,
						" stays in People."
					]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "mt-3 flex gap-2",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						className: "flex-1",
						onClick: () => setConfirm(false),
						children: "Cancel"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "danger",
						className: "flex-1",
						onClick: () => deleteChat(code),
						children: "Delete chat"
					})]
				})]
			}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				className: "flex items-center gap-2 border-t border-line px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
				onSubmit: (event) => {
					event.preventDefault();
					const next = text;
					setText("");
					send(next);
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "press grid size-11 place-items-center text-subtle",
						"aria-label": "Delete chat",
						onClick: () => setConfirm(true),
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Trash2, {
							className: "size-4",
							strokeWidth: 1.75
						})
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						value: text,
						onChange: (event) => setText(event.target.value),
						placeholder: `Message ${contact.name.split(" ")[0]}`,
						"aria-label": `Message ${contact.name}`,
						className: "h-11 min-w-0 flex-1 rounded-full bg-elevated px-4 text-base outline-none placeholder:text-subtle"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						size: "icon",
						type: "submit",
						disabled: !text.trim(),
						"aria-label": "Send",
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SendHorizontal, {
							className: "size-4",
							strokeWidth: 1.75
						})
					})
				]
			})
		]
	});
}
function Calls() {
	const calls = useNock((s) => s.calls);
	const openThread = useNock((s) => s.openThread);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
			className: "px-5 pt-6 pb-4",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-subtle",
				children: "This device"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "font-display text-4xl tracking-tight",
				children: "Calls"
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "scroll min-h-0 flex-1 overflow-y-auto px-3",
			children: calls.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "px-3 pt-8",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
					className: "font-display text-3xl tracking-tight",
					children: "No calls yet"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "mt-3 max-w-xs text-muted",
					children: "Open a chat and start voice or video. It uses the mic and camera here — not a phone line."
				})]
			}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { children: calls.map((call) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				onClick: () => openThread(call.code),
				className: "press flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "grid size-11 place-items-center rounded-full bg-elevated text-fg",
						children: call.kind === "video" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Video, { className: "size-5" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Phone, { className: "size-5" })
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
						className: "min-w-0 flex-1",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "block truncate font-medium",
							children: call.name
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
							className: "text-sm text-muted",
							children: [
								call.kind === "video" ? "Video" : "Voice",
								" · ",
								clock(call.durationSec)
							]
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "text-xs text-subtle tabular-nums",
						children: shortWhen(call.startedAt)
					})
				]
			}) }, call.id)) })
		})]
	});
}
function People() {
	const contacts = useNock((s) => s.contacts);
	const addByCode = useNock((s) => s.addByCode);
	const openThread = useNock((s) => s.openThread);
	const removeContact = useNock((s) => s.removeContact);
	const [code, setCode] = (0, import_react.useState)("");
	const [error, setError] = (0, import_react.useState)(null);
	const [busy, setBusy] = (0, import_react.useState)(false);
	const saved = contacts.filter((person) => person.kind === "direct");
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
				className: "px-5 pt-6 pb-2",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-sm text-subtle",
					children: "Add by code"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
					className: "font-display text-4xl tracking-tight",
					children: "People"
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				className: "px-5 pt-4",
				onSubmit: (event) => {
					event.preventDefault();
					setBusy(true);
					setError(null);
					addByCode(code).then((message) => {
						setBusy(false);
						if (message) setError(message);
						else setCode("");
					});
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "friend-code",
						className: "text-sm text-subtle",
						children: "Their 4-digit code"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "mt-2 flex gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							id: "friend-code",
							inputMode: "numeric",
							autoComplete: "off",
							value: code,
							onChange: (event) => {
								setCode(event.target.value.replace(/\D/g, "").slice(0, 4));
								setError(null);
							},
							placeholder: "0000",
							className: "h-12 min-w-0 flex-1 rounded-2xl bg-elevated px-4 text-center text-xl tracking-widest tabular-nums outline-none placeholder:text-subtle"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
							type: "submit",
							disabled: code.length !== 4 || busy,
							className: "px-6",
							children: "Add"
						})]
					}),
					error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-sm text-muted",
						role: "status",
						children: error
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "scroll min-h-0 flex-1 overflow-y-auto px-3 pt-6 pb-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "px-2 text-sm text-subtle",
						children: "Contacts"
					}),
					saved.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-2 px-2 text-sm text-muted",
						children: "A 4-digit code saves here, even before the first message."
					}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", {
						className: "mt-2",
						children: saved.map((person) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								onClick: () => openThread(person.code),
								className: "press flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, { name: person.name }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "min-w-0 flex-1",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "block truncate font-medium",
										children: person.name
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
										className: "text-sm text-muted tabular-nums",
										children: ["nock:", person.code]
									})]
								})]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
								variant: "ghost",
								className: "h-9 px-3",
								onClick: () => removeContact(person.code),
								children: "Remove"
							})]
						}, person.code))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-6 px-2 text-sm text-subtle",
						children: "Listening on this mesh"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", {
						className: "mt-2",
						children: MESH_LIST.map((person) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => setCode(person.code),
							className: "press flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left hover:bg-surface",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, { name: person.name }),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "min-w-0 flex-1",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
										className: "flex items-center gap-2",
										children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											className: "truncate font-medium",
											children: person.name
										}), person.presence === "online" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											className: "size-1.5 rounded-full bg-ok",
											"aria-label": "Online"
										})]
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
										className: "block truncate text-sm text-muted",
										children: [person.about, person.presence === "away" ? " · Away" : ""]
									})]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "font-mono text-sm text-fg tabular-nums",
									children: person.code
								})
							]
						}) }, person.code))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "px-2 pt-2 text-sm text-subtle",
						children: "Tap a code to fill it, then add. You still need the digits."
					})
				]
			})
		]
	});
}
function ExistingKey({ onBack }) {
	const adoptDevice = useNock((s) => s.adoptDevice);
	const [pairing, setPairing] = (0, import_react.useState)("");
	const [pass, setPass] = (0, import_react.useState)("");
	const [error, setError] = (0, import_react.useState)(null);
	const [busy, setBusy] = (0, import_react.useState)(false);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
		className: "flex flex-1 flex-col",
		onSubmit: (event) => {
			event.preventDefault();
			setBusy(true);
			setError(null);
			adoptDevice(pairing, pass).then((result) => {
				setBusy(false);
				if (!result.ok) setError(result.error);
			});
		},
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "font-display text-4xl leading-tight tracking-tight",
				children: "Use your key"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-muted",
				children: "Enter the 8-character link code from the other Nock and the same lock. This install then uses that device key."
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
				className: "mt-8 text-sm text-subtle",
				htmlFor: "link-code",
				children: "Link code"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				id: "link-code",
				autoCapitalize: "characters",
				autoCorrect: "off",
				spellCheck: false,
				value: pairing,
				onChange: (event) => {
					setPairing(event.target.value.toUpperCase().slice(0, 11));
					setError(null);
				},
				placeholder: "ABCD EFGH",
				className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base tracking-widest text-fg uppercase outline-none"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
				className: "mt-4 text-sm text-subtle",
				htmlFor: "link-pass",
				children: "Lock"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				id: "link-pass",
				type: "password",
				autoComplete: "current-password",
				maxLength: 8,
				value: pass,
				onChange: (event) => {
					setPass(event.target.value.slice(0, 8));
					setError(null);
				},
				className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
			}),
			error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				role: "alert",
				children: error
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "mt-auto flex gap-3",
				children: [onBack && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					variant: "ghost",
					className: "flex-1",
					onClick: onBack,
					disabled: busy,
					children: "Back"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					className: "flex-1",
					type: "submit",
					disabled: busy || pass.length < 4 || pairing.replace(/\s/g, "").length < 8,
					children: busy ? "Opening…" : "Use this key"
				})]
			})
		]
	});
}
function ShareKey() {
	const shareDevice = useNock((s) => s.shareDevice);
	const [pass, setPass] = (0, import_react.useState)("");
	const [pairing, setPairing] = (0, import_react.useState)(null);
	const [error, setError] = (0, import_react.useState)(null);
	const [busy, setBusy] = (0, import_react.useState)(false);
	const make = () => {
		setBusy(true);
		setError(null);
		shareDevice(pass).then((result) => {
			setBusy(false);
			if (result.ok) setPairing(result.pairing);
			else setError(result.error);
		});
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
		className: "mt-3 rounded-3xl bg-surface p-4",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "text-sm text-subtle",
			children: "Same key on another Nock"
		}), pairing ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 font-mono text-2xl tracking-widest",
				children: formatLinkCode(pairing)
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				children: "Enter this code on the other Nock with the same lock. It lasts 15 minutes. A code is never issued twice."
			}),
			error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				role: "alert",
				children: error
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
				className: "mt-3",
				type: "button",
				variant: "ghost",
				disabled: busy || pass.length < 4,
				onClick: make,
				children: busy ? "Sealing…" : "New link code"
			})
		] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
			className: "mt-3",
			onSubmit: (event) => {
				event.preventDefault();
				make();
			},
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-sm text-muted",
					children: "Confirm the lock to make a link code. The other Nock only needs that code. It is tied to its own address, and it will never match another code."
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
					type: "password",
					autoComplete: "current-password",
					maxLength: 8,
					value: pass,
					onChange: (event) => setPass(event.target.value.slice(0, 8)),
					placeholder: "Lock",
					className: "mt-3 h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
				}),
				error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "mt-3 text-sm text-muted",
					role: "alert",
					children: error
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					className: "mt-3",
					type: "submit",
					disabled: busy || pass.length < 4,
					children: busy ? "Sealing…" : "Make a link code"
				})
			]
		})]
	});
}
function ShellUpdate() {
	const [next, setNext] = (0, import_react.useState)("");
	const [busy, setBusy] = (0, import_react.useState)(false);
	(0, import_react.useEffect)(() => {
		const bridge = window.NockBridge;
		if (!bridge?.updateStatus) return;
		const read = () => setNext(bridge.updateStatus?.() || "");
		read();
		const timer = window.setInterval(read, 15e3);
		return () => window.clearInterval(timer);
	}, []);
	if (!next) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "mx-5 mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
			className: "text-sm",
			children: [
				"Nock ",
				next,
				" is ready."
			]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
			type: "button",
			disabled: busy,
			onClick: () => {
				setBusy(true);
				window.NockBridge?.updateNow?.();
			},
			children: busy ? "Updating…" : "Update now"
		})]
	});
}
function LinkedDevices() {
	const identity = useNock((s) => s.identity);
	const [rows, setRows] = (0, import_react.useState)([]);
	const self = thisInstallId();
	(0, import_react.useEffect)(() => {
		const local = rememberInstall();
		setRows(local);
		if (!identity) return;
		useNock.getState().releaseIfRevoked().then(async (gone) => {
			if (gone) return;
			if (!await publishInstall(identity.code, identity.deviceId, self, thisInstallName())) return;
			const remote = await fetchInstalls(identity.code, identity.deviceId);
			if (!remote) return;
			setRows(rememberInstall(remote));
		});
	}, [identity, self]);
	if (!identity) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
		className: "mt-3 rounded-3xl bg-surface p-4",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-subtle",
				children: "Linked devices"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", {
				className: "mt-3 space-y-2",
				children: (rows.length > 0 ? rows : readInstalls()).map((row) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", {
					className: "flex items-center justify-between gap-3",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
						className: "text-sm",
						children: [row.name, row.id === self ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "text-subtle",
							children: " · this one"
						}) : null]
					}), row.id !== self && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						className: "h-9 px-3",
						onClick: () => {
							setRows(dropInstall(row.id));
							forgetInstall(identity.code, identity.deviceId, row.id);
						},
						children: "Remove"
					})]
				}, row.id))
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				children: "These use the same device key. Remove deletes the key on that device the next time it opens Nock. It can be linked again after that."
			})
		]
	});
}
function ChangeLock() {
	const changeLock = useNock((s) => s.changeLock);
	const [current, setCurrent] = (0, import_react.useState)("");
	const [next, setNext] = (0, import_react.useState)("");
	const [again, setAgain] = (0, import_react.useState)("");
	const [error, setError] = (0, import_react.useState)(null);
	const [done, setDone] = (0, import_react.useState)(false);
	const [busy, setBusy] = (0, import_react.useState)(false);
	const clip = (value) => value.slice(0, 8);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
		className: "mt-3 rounded-3xl bg-surface p-4",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-subtle",
				children: "Change the lock"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-2 text-sm text-muted",
				children: "4 to 8 characters. Not the friend code. It stays on this device."
			}),
			done ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-fg",
				children: "Lock updated. It stays on this device."
			}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				className: "mt-3 space-y-2",
				onSubmit: (event) => {
					event.preventDefault();
					if (next !== again) {
						setError("Those don't match.");
						return;
					}
					setBusy(true);
					setError(null);
					changeLock(current, next).then((result) => {
						setBusy(false);
						if (result.ok) {
							setDone(true);
							setCurrent("");
							setNext("");
							setAgain("");
						} else setError(result.error);
					});
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						type: "password",
						autoComplete: "current-password",
						value: current,
						onChange: (event) => setCurrent(event.target.value),
						placeholder: "Current lock",
						className: "h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						type: "password",
						autoComplete: "new-password",
						maxLength: 8,
						value: next,
						onChange: (event) => setNext(clip(event.target.value)),
						placeholder: "New lock",
						className: "h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						type: "password",
						autoComplete: "new-password",
						maxLength: 8,
						value: again,
						onChange: (event) => setAgain(clip(event.target.value)),
						placeholder: "Again",
						className: "h-12 w-full rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
					}),
					error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm text-muted",
						role: "alert",
						children: error
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						type: "submit",
						disabled: busy || current.length < 4 || next.length < 4 || next !== again,
						children: busy ? "Sealing…" : "Change lock"
					})
				]
			})
		]
	});
}
function You() {
	const identity = useNock((s) => s.identity);
	const sealOk = useNock((s) => s.sealOk);
	const checkSeal = useNock((s) => s.checkSeal);
	const lock = useNock((s) => s.lock);
	const [copied, setCopied] = (0, import_react.useState)(false);
	if (!identity) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "scroll min-h-0 flex-1 overflow-y-auto px-5 pt-6 pb-8",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-subtle",
				children: "This device"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "font-display text-4xl tracking-tight",
				children: "You"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "mt-6 flex items-center gap-4",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, {
					name: identity.username,
					className: "size-16 text-lg"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-lg font-medium",
					children: identity.username
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
					className: "text-sm text-muted tabular-nums",
					children: ["nock:", identity.code]
				})] })]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "mt-8 rounded-3xl bg-surface p-4",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-start justify-between gap-3",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm text-subtle",
						children: "Friend code"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-2 flex gap-2",
						children: identity.code.split("").map((digit, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "grid size-12 place-items-center rounded-xl bg-elevated text-xl font-medium tabular-nums",
							children: digit
						}, `${digit}${index}`))
					})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						size: "icon",
						"aria-label": "Copy code",
						onClick: () => {
							navigator.clipboard.writeText(identity.code).then(() => {
								setCopied(true);
								window.setTimeout(() => setCopied(false), 1600);
							}, () => setCopied(false));
						},
						children: copied ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Check, { className: "size-4" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Copy, { className: "size-4" })
					})]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "mt-4 text-sm text-muted",
					children: "Permanent. Give someone these four digits. Do not give them a phone number — you don't have one here."
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "mt-3 rounded-3xl bg-surface p-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-sm text-subtle",
						children: "Device key"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-2 font-mono text-sm tracking-wide",
						children: identity.deviceLabel
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-sm text-muted",
						children: "The same on the web and the phone once this account is linked. It comes from the key, not from whichever screen you opened."
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(LinkedDevices, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShareKey, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "mt-3 rounded-3xl bg-surface p-4",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShieldCheck, {
							className: "size-4 text-muted",
							strokeWidth: 1.75
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "text-sm font-medium",
							children: "How messages are sealed"
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("ul", {
						className: "mt-3 space-y-2 text-sm text-muted",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: "The private key is wrapped with a lock of 4 to 8 characters. That lock is not stored and is not sent." }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: "Each message is signed. A saved contact's key is pinned, so a lookalike cannot take their place." }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: "Text is AES-GCM. The relay only stores ciphertext, if a direct link is down." }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: "Chats on this device are sealed with a random key that lives inside the same wrap." }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: "Voice and video use the direct line when it is up. They are not sealed the way a message is." })
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						className: "mt-4",
						onClick: () => void checkSeal(),
						children: sealOk === null ? "Check the seal" : sealOk ? "Seal holds" : "Seal failed"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						className: "mt-2",
						onClick: () => lock(),
						children: "Lock this device"
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChangeLock, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AndroidInstall, { detail: true })
		]
	});
}
function CallScreen() {
	const call = useNock((s) => s.call);
	const kind = call?.kind;
	const contactKind = useNock((s) => s.contacts.find((c) => c.code === call?.code)?.kind);
	const endCall = useNock((s) => s.endCall);
	const [elapsed, setElapsed] = (0, import_react.useState)(0);
	const [muted, setMuted] = (0, import_react.useState)(false);
	const [camOn, setCamOn] = (0, import_react.useState)(kind === "video");
	const [mediaNote, setMediaNote] = (0, import_react.useState)(null);
	const remoteStream = useNock((s) => s.remoteStream);
	const videoRef = (0, import_react.useRef)(null);
	const remoteRef = (0, import_react.useRef)(null);
	const audioRef = (0, import_react.useRef)(null);
	const barsRef = (0, import_react.useRef)(null);
	const streamRef = (0, import_react.useRef)(null);
	const mutedRef = (0, import_react.useRef)(false);
	(0, import_react.useEffect)(() => {
		mutedRef.current = muted;
		const audio = streamRef.current?.getAudioTracks()[0];
		if (audio) audio.enabled = !muted;
	}, [muted]);
	(0, import_react.useEffect)(() => {
		const video = streamRef.current?.getVideoTracks()[0];
		if (video) video.enabled = camOn;
	}, [camOn]);
	(0, import_react.useEffect)(() => {
		if (!call) return;
		const started = call.startedAt;
		const id = window.setInterval(() => setElapsed(Math.max(0, Math.round((Date.now() - started) / 1e3))), 500);
		return () => window.clearInterval(id);
	}, [call]);
	(0, import_react.useEffect)(() => {
		const code = call?.code;
		const callKind = call?.kind;
		if (!code || !callKind) return;
		let dead = false;
		let ctx = null;
		let raf = 0;
		const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		signalCall(code, callKind);
		(async () => {
			try {
				const stream = await navigator.mediaDevices.getUserMedia({
					audio: true,
					video: callKind === "video"
				});
				if (dead) {
					stream.getTracks().forEach((track) => track.stop());
					return;
				}
				streamRef.current = stream;
				const audio = stream.getAudioTracks()[0];
				if (audio) audio.enabled = !mutedRef.current;
				if (videoRef.current) videoRef.current.srcObject = stream;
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
					if (bars) for (let i = 0; i < bars.length; i += 1) {
						const wobble = .25 + (i % 3 + 1) * .12;
						const h = mutedRef.current ? .18 : Math.min(1, .2 + level * wobble * 3.2);
						bars[i].style.transform = `scaleY(${h})`;
					}
					raf = requestAnimationFrame(tick);
				};
				tick();
			} catch {
				if (!dead) {
					signalCall(code, callKind);
					setMediaNote("Mic and camera stayed off. The other person still sees the call.");
				}
			}
		})();
		return () => {
			dead = true;
			cancelAnimationFrame(raf);
			ctx?.close();
			setCallMedia(code, null);
			signalCall(code, "end");
			streamRef.current?.getTracks().forEach((track) => track.stop());
			streamRef.current = null;
		};
	}, [call?.code, call?.kind]);
	const video = call?.kind === "video";
	(0, import_react.useEffect)(() => {
		const el = video ? remoteRef.current : audioRef.current;
		if (el) el.srcObject = remoteStream;
	}, [remoteStream, video]);
	if (!call) return null;
	const live = Boolean(remoteStream);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "relative flex h-full flex-col bg-field",
		children: [
			video && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("video", {
				ref: remoteRef,
				autoPlay: true,
				playsInline: true,
				className: cn("absolute inset-0 h-full w-full object-cover", !live && "opacity-0")
			}),
			video && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("video", {
				ref: videoRef,
				autoPlay: true,
				playsInline: true,
				muted: true,
				className: cn("absolute right-4 bottom-36 z-10 h-40 w-28 rounded-2xl bg-elevated object-cover", !camOn && "opacity-0")
			}),
			!video && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("audio", {
				ref: audioRef,
				autoPlay: true
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: cn("relative flex flex-1 flex-col items-center justify-center px-6 text-center", video && live && "bg-black/35"),
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Avatar, {
						name: call.name,
						className: "size-24 text-2xl"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
						className: "mt-5 font-display text-4xl tracking-tight",
						children: call.name
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "mt-2 text-sm text-muted",
						children: [
							video ? "Video" : "Voice",
							" · ",
							live ? "live" : "ringing"
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-6 font-mono text-3xl tabular-nums",
						children: clock(elapsed)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						ref: barsRef,
						className: "mt-8 flex h-16 items-center gap-1.5",
						"aria-hidden": "true",
						children: Array.from({ length: 7 }).map((_, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "h-12 w-1.5 origin-center rounded-full bg-accent",
							style: { transform: "scaleY(0.2)" }
						}, index))
					}),
					mediaNote && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-6 max-w-xs text-sm text-subtle",
						children: mediaNote
					}),
					video && !camOn && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-4 text-sm text-subtle",
						children: "Camera off"
					}),
					contactKind === "mesh" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "mt-6 max-w-xs text-sm text-subtle",
						children: [call.name.split(" ")[0], " is on the local mesh. A second device on your code completes a live pair."]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex items-center justify-center gap-5 pb-[max(2rem,env(safe-area-inset-bottom))]",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						size: "icon",
						className: "size-14",
						"aria-pressed": muted,
						"aria-label": muted ? "Unmute" : "Mute",
						onClick: () => setMuted((value) => !value),
						children: muted ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MicOff, { className: "size-5" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Mic, { className: "size-5" })
					}),
					video && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						size: "icon",
						className: "size-14",
						"aria-pressed": !camOn,
						"aria-label": camOn ? "Turn camera off" : "Turn camera on",
						onClick: () => setCamOn((value) => !value),
						children: camOn ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Video, { className: "size-5" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(VideoOff, { className: "size-5" })
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
						variant: "danger",
						size: "icon",
						className: "size-14",
						"aria-label": "End call",
						onClick: endCall,
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PhoneOff, { className: "size-5" })
					})
				]
			})
		]
	});
}
function DeskNav() {
	const tab = useNock((s) => s.tab);
	const setTab = useNock((s) => s.setTab);
	const phase = useNock((s) => s.phase);
	const identity = useNock((s) => s.identity);
	const items = [
		{
			id: "chats",
			label: "Chats",
			icon: MessageCircle
		},
		{
			id: "calls",
			label: "Calls",
			icon: Phone
		},
		{
			id: "people",
			label: "People",
			icon: Users
		},
		{
			id: "you",
			label: "You",
			icon: UserRound
		}
	];
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("nav", {
		className: "flex w-64 shrink-0 flex-col border-r border-line bg-ink px-4 py-8",
		"aria-label": "Primary",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "px-3 font-display text-4xl tracking-tight",
				children: "Nock"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-2 px-3 text-sm text-muted",
				children: "This device is the account. No sign-in."
			}),
			identity && phase === "ready" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
				className: "mt-4 px-3 text-sm tabular-nums text-subtle",
				children: ["nock:", identity.code]
			}),
			phase === "ready" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "mt-8 flex flex-col gap-1",
				children: items.map((item) => {
					const Icon = item.icon;
					const on = tab === item.id;
					return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
						type: "button",
						className: cn("press flex h-11 items-center gap-3 rounded-2xl px-3 text-sm", on ? "bg-elevated text-fg" : "text-muted"),
						"aria-current": on ? "page" : void 0,
						onClick: () => setTab(item.id),
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Icon, {
							className: "size-5",
							strokeWidth: 1.75
						}), item.label]
					}, item.id);
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "mt-auto",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AndroidInstall, {})
			})
		]
	});
}
function DeskEmpty() {
	const identity = useNock((s) => s.identity);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full flex-col items-center justify-center px-10 text-center",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "font-display text-5xl tracking-tight",
			children: "Nock"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "mt-3 max-w-sm text-muted",
			children: identity ? `Pick a chat, or share nock:${identity.code}.` : "Choose a chat."
		})]
	});
}
function IncomingCall() {
	const incoming = useNock((s) => s.incoming);
	const acceptCall = useNock((s) => s.acceptCall);
	const declineCall = useNock((s) => s.declineCall);
	if (!incoming) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "mx-3 mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
			className: "min-w-0 truncate text-sm",
			children: [
				incoming.name,
				" · ",
				incoming.kind === "video" ? "video" : "voice"
			]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex shrink-0 gap-2",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
				variant: "ghost",
				className: "h-9 px-3",
				onClick: () => {
					signalCall(incoming.code, "end");
					declineCall();
				},
				children: "Decline"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
				className: "h-9 px-3",
				onClick: acceptCall,
				children: "Answer"
			})]
		})]
	});
}
function Ready() {
	const phone = usePhoneLayout();
	const thread = useNock((s) => s.thread);
	const call = useNock((s) => s.call);
	const tab = useNock((s) => s.tab);
	if (call) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CallScreen, {});
	if (phone) {
		if (thread) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex h-full min-h-0 flex-col",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(IncomingCall, {}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "flex min-h-0 flex-1 flex-col",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Thread, {})
			})]
		});
		return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex h-full min-h-0 flex-col",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(IncomingCall, {}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShellUpdate, {}),
				tab === "chats" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Chats, {}),
				tab === "calls" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Calls, {}),
				tab === "people" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(People, {}),
				tab === "you" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(You, {}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(TabBar, {})
			]
		});
	}
	if (tab === "chats") return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full min-h-0 flex-col",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(IncomingCall, {}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex min-h-0 flex-1",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "flex h-full w-[340px] shrink-0 flex-col border-r border-line",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Chats, {})
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "flex h-full min-w-0 flex-1 flex-col",
				children: thread ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Thread, {}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DeskEmpty, {})
			})]
		})]
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "mx-auto flex h-full min-h-0 w-full max-w-xl flex-col",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(IncomingCall, {}),
			tab === "calls" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Calls, {}),
			tab === "people" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(People, {}),
			tab === "you" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(You, {})
		]
	});
}
function PassphraseGate({ mode }) {
	const locked = useNock((s) => s.locked);
	const unlock = useNock((s) => s.unlock);
	const protect = useNock((s) => s.protect);
	const [value, setValue] = (0, import_react.useState)("");
	const [again, setAgain] = (0, import_react.useState)("");
	const [error, setError] = (0, import_react.useState)(null);
	const [busy, setBusy] = (0, import_react.useState)(false);
	const [linking, setLinking] = (0, import_react.useState)(false);
	const upgrade = mode === "upgrade";
	if (!upgrade && linking) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: "flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]",
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ExistingKey, { onBack: () => setLinking(false) })
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
		className: "flex h-full w-full max-w-lg mx-auto flex-col px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]",
		onSubmit: (event) => {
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
			(upgrade ? protect(value) : unlock(value)).then((result) => {
				setBusy(false);
				if (!result.ok) setError(result.error);
			});
		},
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-sm text-subtle",
				children: locked ? `nock:${locked.code}` : "This device"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "mt-3 font-display text-4xl leading-tight tracking-tight",
				children: upgrade ? "Wrap the key" : "Locked"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-4 text-muted",
				children: upgrade ? "This install still keeps its private key in the open. Set a lock of 4 to 8 characters. Chats stay on this device." : "The private key stays wrapped until you enter the lock. It is not sent anywhere."
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
				className: "mt-8 text-sm text-subtle",
				htmlFor: "gate-pass",
				children: "Lock"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				id: "gate-pass",
				type: "password",
				autoComplete: upgrade ? "new-password" : "current-password",
				maxLength: 8,
				value,
				onChange: (event) => {
					setValue(event.target.value.slice(0, 8));
					setError(null);
				},
				className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
			}),
			upgrade && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
				className: "mt-4 text-sm text-subtle",
				htmlFor: "gate-pass-again",
				children: "Again"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				id: "gate-pass-again",
				type: "password",
				autoComplete: "new-password",
				maxLength: 8,
				value: again,
				onChange: (event) => {
					setAgain(event.target.value.slice(0, 8));
					setError(null);
				},
				className: "mt-2 h-12 rounded-2xl bg-elevated px-4 text-base text-fg outline-none"
			})] }),
			error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-3 text-sm text-muted",
				role: "alert",
				children: error
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "mt-auto flex flex-col gap-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					className: "w-full",
					size: "lg",
					type: "submit",
					disabled: busy || value.length < 4,
					children: busy ? "Sealing…" : upgrade ? "Wrap and continue" : "Unlock"
				}), !upgrade && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					variant: "ghost",
					className: "w-full",
					type: "button",
					onClick: () => setLinking(true),
					children: "Use a key from another Nock"
				})]
			})
		]
	});
}
var AppBoundary = class extends import_react.Component {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		if (!this.state.failed) return this.props.children;
		return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Frame, { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex h-full flex-col justify-end px-6 pb-16",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "font-display text-5xl tracking-tight",
					children: "Nock"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "mt-3 text-muted",
					children: "This screen failed to open."
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Button, {
					className: "mt-6",
					onClick: () => window.location.reload(),
					children: "Reload"
				})
			]
		}) });
	}
};
function NockApp() {
	const phase = useNock((s) => s.phase);
	const identity = useNock((s) => s.identity);
	const contacts = useNock((s) => s.contacts);
	const boot = useNock((s) => s.boot);
	const releaseIfRevoked = useNock((s) => s.releaseIfRevoked);
	const phone = usePhoneLayout();
	(0, import_react.useEffect)(() => {
		boot();
	}, [boot]);
	(0, import_react.useEffect)(() => {
		if (phase !== "ready") return;
		releaseIfRevoked();
		const timer = window.setInterval(() => {
			releaseIfRevoked();
		}, 2e4);
		return () => window.clearInterval(timer);
	}, [phase, releaseIfRevoked]);
	(0, import_react.useEffect)(() => {
		if (phase !== "ready" || !identity) return;
		return startMesh(identity, {
			onEnvelope: (env) => {
				useNock.getState().receive(env);
			},
			onDirect: (code, on) => {
				useNock.getState().setDirect(code, on);
				if (on) useNock.getState().pumpOutbox();
			},
			onCall: (code, name, kind) => {
				const state = useNock.getState();
				if (kind === "end") {
					if (state.call?.code === code) state.endCall();
					if (state.incoming?.code === code) state.setIncoming(null);
					return;
				}
				if (state.call?.code === code) return;
				state.setIncoming({
					code,
					name,
					kind
				});
			},
			onRemoteStream: (code, stream) => useNock.getState().setRemoteStream(code, stream),
			onPump: () => {
				useNock.getState().pumpOutbox();
			}
		});
	}, [phase, identity]);
	(0, import_react.useEffect)(() => {
		if (phase !== "ready") return;
		for (const contact of contacts) if (contact.kind === "direct") ensureOutbound(contact.code);
	}, [phase, contacts]);
	const screen = /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
		phase === "boot" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Boot, {}),
		phase === "onboard" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Onboarding, {}),
		phase === "unlock" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PassphraseGate, { mode: "unlock" }),
		phase === "upgrade" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PassphraseGate, { mode: "upgrade" }),
		phase === "ready" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Ready, {})
	] });
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AppBoundary, { children: phone ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Frame, { children: screen }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex h-full min-h-0 bg-field text-fg",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(DeskNav, {}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: cn("flex min-h-0 min-w-0 flex-1 flex-col", phase !== "ready" && "items-center"),
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: cn("flex h-full min-h-0 w-full flex-col", phase !== "ready" && "max-w-md"),
				children: screen
			})
		})]
	}) });
}
function Home() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NockApp, {});
}
export { Home as component };
