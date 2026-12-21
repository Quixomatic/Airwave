/** Signs a JWT with WebCrypto (no dependency): ES256 for App Store Connect, RS256 for Google service accounts. */
const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).toString("base64url");

export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\\n|\s/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(body) || body.length < 64) throw new Error("That isn't a PEM private key");
  return Uint8Array.from(Buffer.from(body, "base64"));
}

export async function signJwt(alg: "ES256" | "RS256", header: Record<string, unknown>, claims: Record<string, unknown>, pem: string): Promise<string> {
  const der = pemToDer(pem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const input = `${b64url(JSON.stringify({ ...header, alg, typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  // WebCrypto's ECDSA output is already the raw r||s form JWS expects.
  const sig = await crypto.subtle.sign(alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" }, key, new TextEncoder().encode(input));
  return `${input}.${b64url(new Uint8Array(sig))}`;
}
