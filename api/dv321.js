import crypto from "crypto";
import zlib from "zlib";

const BASE = "https://dichvumxh.net/live";
const UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36";

function toB64Url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64Url(str) {
  const b64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  return new Uint8Array(Buffer.from(b64 + pad, "base64"));
}

async function deriveKeys(sharedBits, sid) {
  const hkdfKey = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveBits"]);
  const okm = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new TextEncoder().encode(`lm3|${sid}`),
        info: new TextEncoder().encode("livemira.web.v3"),
      },
      hkdfKey,
      512
    )
  );
  const kReq = await crypto.subtle.importKey("raw", okm.slice(0, 32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const kRes = await crypto.subtle.importKey("raw", okm.slice(32, 64), { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return { kReq, kRes };
}

async function signRequest(kReq, { kind, sid, ctr, ts, extra = "" }) {
  const msg = new TextEncoder().encode(`${kind}|${sid}|${ctr}|${ts}|${extra}`);
  const sig = await crypto.subtle.sign("HMAC", kReq, msg);
  return toB64Url(sig);
}

function makeIv(dir, counter) {
  const iv = new Uint8Array(12);
  iv[0] = dir;
  new DataView(iv.buffer).setBigUint64(4, BigInt(counter), false);
  return iv;
}

async function openPayload(kRes, sid, counter, wireBuf, dir = 1, raw = false) {
  const wire = new Uint8Array(wireBuf);
  const iv = makeIv(dir, counter);
  const aad = new TextEncoder().encode(`lm3|${sid}|${dir}|${counter}`);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: 128 }, kRes, wire)
  );
  const text = raw ? Buffer.from(plain).toString("utf8") : zlib.inflateRawSync(Buffer.from(plain)).toString("utf8");
  return JSON.parse(text);
}

export async function fetchDv321Rooms(overrideRows = null) {
  if (Array.isArray(overrideRows)) {
    return { ok: true, source: "dv321", rows: overrideRows };
  }

  const cookie = process.env.DV321_COOKIE || "";
  const csrf = process.env.DV321_CSRF || "";
  if (!cookie || !csrf) {
    return { ok: false, source: "dv321", error: "MISSING_DV321_AUTH", rows: [] };
  }

  const commonHeaders = {
    "User-Agent": UA,
    Referer: `${BASE}/`,
    Origin: "https://dichvumxh.net",
    Cookie: cookie,
  };

  try {
    const joinRes = await fetch(`${BASE}/session.php?step=join`, {
      method: "POST",
      headers: { ...commonHeaders, "Content-Type": "application/json", "X-Live-CSRF": csrf },
      body: JSON.stringify({ tab: `t_${Date.now().toString(36)}`, proto: 3 }),
    });
    const joinData = await joinRes.json().catch(() => ({}));
    if (!joinRes.ok || !joinData.permit) {
      return { ok: false, source: "dv321", error: `JOIN_${joinRes.status}`, rows: [] };
    }

    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const pubRaw = await crypto.subtle.exportKey("raw", kp.publicKey);
    const pubB64 = toB64Url(pubRaw);

    const sRes = await fetch(`${BASE}/api/s`, {
      method: "POST",
      headers: { ...commonHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        permit: joinData.permit,
        pub: pubB64,
        channel: "all",
        f: null,
        seconds: 70,
        cap: "d1",
        z: 1,
        bw: 1,
      }),
    });
    const sData = await sRes.json().catch(() => ({}));
    if (!sRes.ok || !sData.sid || !sData.serverPubB64) {
      return { ok: false, source: "dv321", error: `HANDSHAKE_${sRes.status}`, rows: [] };
    }

    const serverKey = await crypto.subtle.importKey(
      "raw",
      fromB64Url(sData.serverPubB64),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    );
    const shared = new Uint8Array(
      await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, kp.privateKey, 256)
    );
    const { kReq, kRes } = await deriveKeys(shared, sData.sid);

    let ctr = 1;
    const ts = Date.now();
    const sig = await signRequest(kReq, { kind: "p", sid: sData.sid, ctr, ts, extra: "" });

    const pRes = await fetch(`${BASE}/api/p`, {
      method: "POST",
      headers: {
        ...commonHeaders,
        "X-LM-S": sData.sid,
        "X-LM-C": String(ctr),
        "X-LM-T": String(ts),
        "X-LM-G": sig,
      },
    });
    if (pRes.status === 204) return { ok: true, source: "dv321", rows: [] };
    if (!pRes.ok) return { ok: false, source: "dv321", error: `POLL_${pRes.status}`, rows: [] };

    const wire = await pRes.arrayBuffer();
    const decoded = await openPayload(kRes, sData.sid, ctr, wire, 1, Boolean(sData.raw));
    const rows = Array.isArray(decoded?.rows) ? decoded.rows : [];
    return { ok: true, source: "dv321", rows };
  } catch (err) {
    return { ok: false, source: "dv321", error: err.message || "DV321_ERR", rows: [] };
  }
}
