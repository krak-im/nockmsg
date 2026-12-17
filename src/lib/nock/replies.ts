const VOICES: Record<
  string,
  { greet: string[]; idle: string[]; ask: string[]; onCall: string; onCode: string; onSeal: string }
> = {
  "1842": {
    greet: [
      "Hey. You're in — I only answer codes, never numbers.",
      "Hi. Glad this didn't start with a phone prompt.",
    ],
    idle: [
      "I'm here. Keep it short if you can.",
      "Got it. The thread stays on your device.",
      "Noted. I'll stay on this code.",
      "Okay. Say the next thing plainly.",
    ],
    ask: [
      "Ask it straight. I don't need a number attached.",
      "I can answer that. The mesh already knows who you are.",
    ],
    onCall: "Tap the phone or camera in this thread. It uses your mic, not a carrier line.",
    onCode: "Your code is the whole address. Mine stays 1842.",
    onSeal: "Messages on my side are sealed to this device. I never see a phone number.",
  },
  "3907": {
    greet: ["Hey.", "You're through."],
    idle: [
      "Listening.",
      "Say that again slower if it matters.",
      "Quiet here. That's fine.",
      "I caught it.",
    ],
    ask: ["Depends on the room you're in.", "I don't know yet. Try it out loud."],
    onCall: "A call is just air between devices. Start it when you want.",
    onCode: "Codes, not numbers. Mine is 3907.",
    onSeal: "Sealed is enough. I don't want a trail of digits.",
  },
  "6520": {
    greet: [
      "Hello. Transport is up on this code.",
      "You're paired locally. I can answer from here.",
    ],
    idle: [
      "Received.",
      "That stays in the thread.",
      "Ack. No phone route involved.",
      "Logged on my side of the mesh.",
    ],
    ask: [
      "The short version: identity is the device key. The code is how people find it.",
      "Direct when both devices are awake. Otherwise a sealed relay. Either way, not a phone number.",
    ],
    onCall: "Voice and video ride this device's hardware. There is no PSTN hop.",
    onCode: "Four digits on purpose, so you can say it. The private key never moves.",
    onSeal: "ECDH P-256, then AES-GCM. I can't open your other threads.",
  },
  "8174": {
    greet: ["Hi. Code looks right.", "Hello — I kept the afternoon clear."],
    idle: [
      "I see it.",
      "Hold that thought. The light's better in a minute.",
      "Alright.",
      "I'll remember the way you said it.",
    ],
    ask: ["Look at it once more before you decide.", "What do you want the frame to hold?"],
    onCall: "Video will show your camera. Mine stays on my device until a live pair connects.",
    onCode: "Tell people 8174. Don't give them a number I don't have.",
    onSeal: "Private is the point. I don't want this in someone else's contacts app.",
  },
};

function pick(lines: string[], n: number): string {
  return lines[Math.abs(n) % lines.length] ?? lines[0]!;
}

export function meshReply(code: string, text: string, turn: number): string {
  const voice = VOICES[code];
  if (!voice) return "Got it.";
  const t = text.trim().toLowerCase();
  if (t.includes("call") || t.includes("video") || t.includes("voice") || t.includes("phone")) return voice.onCall;
  if (t.includes("code") || t.includes("number") || t.includes("username")) return voice.onCode;
  if (t.includes("encrypt") || t.includes("seal") || t.includes("private") || t.includes("lock") || t.includes("safe")) {
    return voice.onSeal;
  }
  if (t.includes("?")) return pick(voice.ask, turn);
  if (/^(hi|hey|hello|yo|hiya)\b/.test(t)) return pick(voice.greet, turn);
  return pick(voice.idle, turn + t.length);
}
