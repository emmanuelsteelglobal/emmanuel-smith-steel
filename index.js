const COOKIE_NAME = "es_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers }
  });
}
function b64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function unb64url(value) {
  value = value.replace(/-/g, "+").replace(/_/g, "/");
  while (value.length % 4) value += "=";
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function makeSession(secret) {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ admin: true, exp: Math.floor(Date.now()/1000) + SESSION_SECONDS })));
  return `${payload}.${b64url(await hmac(secret, payload))}`;
}
async function validSession(request, secret) {
  const cookie = request.headers.get("Cookie") || "";
  const token = cookie.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE_NAME + "="))?.slice(COOKIE_NAME.length + 1);
  if (!token || !secret) return false;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;
  const expected = await hmac(secret, payload);
  const supplied = unb64url(signature);
  if (expected.length !== supplied.length || !expected.every((v, i) => v === supplied[i])) return false;
  try { const data = JSON.parse(new TextDecoder().decode(unb64url(payload))); return data.admin === true && data.exp > Math.floor(Date.now()/1000); } catch { return false; }
}
async function derivePin(pin, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64url(salt), iterations: 150000, hash: "SHA-256" }, key, 256);
  return b64url(new Uint8Array(bits));
}
async function hashPin(pin) {
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await derivePin(pin, salt) };
}
async function getPinRecord(env) {
  return await env.DB.prepare("SELECT pin_salt, pin_hash FROM admin_config WHERE id=1").first();
}
async function ensurePinRecord(env) {
  let row = await getPinRecord(env);
  if (!row) {
    if (!env.ADMIN_PIN || env.ADMIN_PIN.length < 6) throw new Error("Set a secure ADMIN_PIN secret of at least 6 characters before deployment.");
    const pair = await hashPin(env.ADMIN_PIN);
    await env.DB.prepare("INSERT OR IGNORE INTO admin_config (id,pin_salt,pin_hash) VALUES (1,?,?)").bind(pair.salt,pair.hash).run();
    row = await getPinRecord(env);
  }
  return row;
}
async function authorized(request, env) {
  return validSession(request, env.SESSION_SECRET);
}
function cookieHeader(value, request, clear = false) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${clear ? "" : value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : SESSION_SECONDS}${secure}`;
}
async function api(request, env) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || url.pathname.split("/").filter(Boolean).pop();
  const method = request.method;
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: { "Allow": "GET, POST, OPTIONS" } });

  if (action === "load" && method === "GET") {
    const row = await env.DB.prepare("SELECT state_json FROM site_state WHERE id=1").first();
    let state = null;
    if (row) { try { state = JSON.parse(row.state_json); } catch {} }
    return json({ success: true, state });
  }

  if (action === "login" && method === "POST") {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = b64url(await hmac(env.SESSION_SECRET, ip));
    const now = Math.floor(Date.now()/1000);
    let attempts = await env.DB.prepare("SELECT attempts, window_started FROM login_attempts WHERE ip_hash=?").bind(ipHash).first();
    if (attempts && now - attempts.window_started < 900 && attempts.attempts >= 8) return json({ success:false, message:"Too many attempts. Please wait 15 minutes and try again." }, 429);
    if (!attempts || now - attempts.window_started >= 900) {
      await env.DB.prepare("INSERT OR REPLACE INTO login_attempts (ip_hash,attempts,window_started) VALUES (?,0,?)").bind(ipHash,now).run();
    }
    let body = {}; try { body = await request.json(); } catch {}
    const pin = String(body.pin || "");
    const record = await ensurePinRecord(env);
    const candidate = await derivePin(pin, record.pin_salt);
    if (candidate !== record.pin_hash) {
      await env.DB.prepare("UPDATE login_attempts SET attempts=attempts+1 WHERE ip_hash=?").bind(ipHash).run();
      return json({ success:false, message:"Incorrect PIN. Please try again." }, 401);
    }
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip_hash=?").bind(ipHash).run();
    const token = await makeSession(env.SESSION_SECRET);
    return json({ success:true, message:"Signed in." }, 200, { "set-cookie": cookieHeader(token, request) });
  }

  if (!(await authorized(request, env))) return json({ success:false, message:"Please sign in to the Owner Admin Studio again." }, 401);

  if (action === "save" && method === "POST") {
    let state = {}; try { state = await request.json(); } catch {}
    if (!state || !Array.isArray(state.products)) return json({ success:false, message:"Website data was incomplete; nothing was saved." }, 400);
    const encoded = JSON.stringify(state);
    if (encoded.length > 4 * 1024 * 1024) return json({ success:false, message:"Website settings are too large to save." }, 413);
    const hasDataUrl = (state.products || []).some(p => String(p.image || "").startsWith("data:")) || String(state.logoUrl || "").startsWith("data:");
    if (hasDataUrl) return json({ success:false, message:"An image is still waiting to upload. Please retry the image upload." }, 400);
    await env.DB.prepare("INSERT INTO site_state (id,state_json,updated_at) VALUES (1,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET state_json=excluded.state_json, updated_at=CURRENT_TIMESTAMP").bind(encoded).run();
    return json({ success:true, message:"Saved and published." });
  }

  if (action === "upload" && method === "POST") {
    const form = await request.formData();
    const file = form.get("image");
    if (!file || typeof file.arrayBuffer !== "function") return json({ success:false, message:"Choose an image file to upload." }, 400);
    const max = Number(env.MAX_IMAGE_BYTES || 8388608);
    if (file.size > max) return json({ success:false, message:"Image is too large. Maximum size is 8MB." }, 413);
    const allowed = { "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/gif":"gif" };
    if (!allowed[file.type]) return json({ success:false, message:"Use a JPG, PNG, WEBP or GIF image." }, 415);
    const key = `${crypto.randomUUID()}.${allowed[file.type]}`;
    await env.IMAGES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType:file.type, cacheControl:"public, max-age=31536000, immutable" } });
    return json({ success:true, url:`/media/${key}` });
  }

  if (action === "change-pin" && method === "POST") {
    let body = {}; try { body = await request.json(); } catch {}
    const pin = String(body.pin || "");
    if (!/^[0-9A-Za-z!@#$%^&*()_+.-]{6,64}$/.test(pin)) return json({ success:false, message:"Use a PIN/password of 6–64 allowed characters." }, 400);
    const pair = await hashPin(pin);
    await env.DB.prepare("INSERT INTO admin_config (id,pin_salt,pin_hash,updated_at) VALUES (1,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET pin_salt=excluded.pin_salt,pin_hash=excluded.pin_hash,updated_at=CURRENT_TIMESTAMP").bind(pair.salt,pair.hash).run();
    return json({ success:true, message:"Admin PIN updated securely." });
  }
  if (action === "logout" && method === "POST") return json({ success:true }, 200, { "set-cookie": cookieHeader("", request, true) });
  return json({ success:false, message:"Unknown API request." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return await api(request, env);
      if (url.pathname.startsWith("/media/")) {
        const key = decodeURIComponent(url.pathname.slice("/media/".length));
        const object = await env.IMAGES.get(key);
        if (!object) return new Response("Not found", { status:404 });
        const headers = new Headers();
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        headers.set("x-content-type-options", "nosniff");
        return new Response(object.body, { headers });
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("Worker error", error);
      return json({ success:false, message:"The server could not complete this request. Check your Cloudflare bindings and database setup." }, 500);
    }
  }
};
