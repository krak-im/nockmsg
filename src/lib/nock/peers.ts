import type { Contact } from "./types";

export const MESH: Record<string, Contact> = {
  "1842": {
    code: "1842",
    name: "Mira Chen",
    about: "Designs quiet interfaces.",
    kind: "mesh",
    presence: "online",
  },
  "3907": {
    code: "3907",
    name: "Jules Okonkwo",
    about: "Records in the field.",
    kind: "mesh",
    presence: "away",
  },
  "6520": {
    code: "6520",
    name: "Ada Voss",
    about: "Builds the transport.",
    kind: "mesh",
    presence: "online",
  },
  "8174": {
    code: "8174",
    name: "Ren Sato",
    about: "Edits still pictures.",
    kind: "mesh",
    presence: "online",
  },
};

export const MESH_LIST = ["1842", "3907", "6520", "8174"].map((code) => MESH[code]!);

export const RESERVED_CODES = new Set(Object.keys(MESH));

export const RESERVED_NAMES = new Set([
  "mira",
  "jules",
  "ada",
  "ren",
  "nock",
  "mirachen",
  "adavoss",
  "rensato",
]);

export function meshByCode(code: string): Contact | null {
  return MESH[code] ?? null;
}
