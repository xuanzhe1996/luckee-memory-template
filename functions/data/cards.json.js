const AUTH_COOKIE = "luckee_auth";
const SESSION_DAYS = 30;

export async function onRequest({ request, env }) {
  if (!(await isAuthenticated(request, env))) {
    return new Response(JSON.stringify({ error: "Authentication required" }), {
      status: 401,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  return env.ASSETS.fetch(request);
}

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const found = cookie.split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : "";
}

async function isAuthenticated(request, env) {
  const password = env.ACCESS_PASSWORD || "";
  if (!password) return false;
  const raw = getCookie(request, AUTH_COOKIE);
  const [issuedAt, signature] = raw.split(".");
  if (!issuedAt || !signature) return false;
  const age = Date.now() - Number(issuedAt);
  if (!Number.isFinite(age) || age < 0 || age > SESSION_DAYS * 24 * 60 * 60 * 1000) return false;
  const expected = await signSession(env, issuedAt);
  return timingSafeEqual(signature, expected);
}

async function signSession(env, value) {
  const secret = env.ACCESS_SESSION_SECRET || env.ACCESS_PASSWORD || "";
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}
