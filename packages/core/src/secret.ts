import { hex, hmac, sha256Hex } from "./hash";

const HIDDEN = "[secret]";

export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  equals(other: Secret): boolean {
    return this.#value === other.#value;
  }

  isEmpty(): boolean {
    return !this.#value;
  }

  includes(text: string): boolean {
    return this.#value.includes(text);
  }

  toString(): string {
    return HIDDEN;
  }

  toJSON(): string {
    return HIDDEN;
  }

  [Symbol.toPrimitive](): string {
    return HIDDEN;
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return HIDDEN;
  }
}

export function keyIdText(id: Secret): string {
  return id.reveal();
}

export type Generation = string;

export function generationOf(secret: Secret): Promise<Generation> {
  return hashText(secret.reveal());
}

export async function hashText(text: string): Promise<string> {
  return (await sha256Hex(text)).slice(0, 16);
}

export async function signedBy(secret: Secret, text: string): Promise<string> {
  return hex(await hmac(`keypin:${secret.reveal()}`, text));
}
