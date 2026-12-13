export interface Credentials {
  readonly id: string;
  readonly secret: string;
  readonly token?: string;
}

interface Unsigned {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

interface Scope {
  readonly region: string;
  readonly service: string;
}

interface Signing {
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
  headers: Record<string, string>;
}

const ALGORITHM = "AWS4-HMAC-SHA256";

const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(data: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(data)));
}

async function hmac(
  key: ArrayBuffer | Uint8Array<ArrayBuffer>,
  data: string,
): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", imported, encoder.encode(data));
}

function amzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
}

function uriEncode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalQuery(search: string): string {
  if (search.length <= 1) return "";
  return search
    .slice(1)
    .split("&")
    .map((pair) => {
      const at = pair.indexOf("=");
      const [name, value] = at < 0 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)];
      return [uriEncode(decodeURIComponent(name)), uriEncode(decodeURIComponent(value))] as const;
    })
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
}

export async function signing(
  request: Unsigned,
  credentials: Credentials,
  scope: Scope,
  now: Date,
): Promise<Signing> {
  const url = new URL(request.url);
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const lowered = new Map<string, string>();
  for (const [name, value] of Object.entries(request.headers))
    lowered.set(name.toLowerCase(), value.trim().replace(/\s+/g, " "));
  lowered.set("host", url.host);
  lowered.set("x-amz-date", date);
  if (credentials.token) lowered.set("x-amz-security-token", credentials.token);
  const names = [...lowered.keys()].sort();
  const signedHeaders = names.join(";");
  const canonicalRequest = [
    request.method,
    url.pathname.split("/").map(uriEncode).join("/") || "/",
    canonicalQuery(url.search),
    names.map((name) => `${name}:${lowered.get(name)}\n`).join(""),
    signedHeaders,
    await sha256Hex(request.body),
  ].join("\n");
  const credentialScope = `${day}/${scope.region}/${scope.service}/aws4_request`;
  const stringToSign = [ALGORITHM, date, credentialScope, await sha256Hex(canonicalRequest)].join(
    "\n",
  );
  let key: ArrayBuffer | Uint8Array<ArrayBuffer> = encoder.encode(`AWS4${credentials.secret}`);
  for (const part of [day, scope.region, scope.service, "aws4_request"])
    key = await hmac(key, part);
  const signature = hex(await hmac(key, stringToSign));
  const headers: Record<string, string> = {
    ...request.headers,
    "X-Amz-Date": date,
    ...(credentials.token ? { "X-Amz-Security-Token": credentials.token } : {}),
    Authorization: `${ALGORITHM} Credential=${credentials.id}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  return { canonicalRequest, stringToSign, signature, headers };
}
