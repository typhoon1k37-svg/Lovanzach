const crypto = require("crypto");

const FB_URL = "https://lovanzach-default-rtdb.firebaseio.com";
const FB_AUTH = "2uojOxeIwzyc0rcfG6dz6PBqm7h5D9Y1kq4s2BEe";
const SECRET_KEY = "khoa_bi_mat_lovanzach_net";
const usedNonces = new Map();

function verifyClient(req, rawBody) {
  const origin = String(req.headers["x-origin"] || "");
  const ts = Number(req.headers["x-timestamp"] || 0);
  const nonce = String(req.headers["x-nonce"] || "");
  const deviceId = String(req.headers["device-id"] || "");
  const fp = String(req.headers["req-fp"] || "");
  const gpu = String(req.headers["req-gpu"] || "");
  const sig = String(req.headers["x-signature"] || "");

  if (!ts || !nonce || !sig || !deviceId.startsWith("device_") || fp.length < 32 || !gpu) return false;
  if (Math.abs(Date.now() - ts) > 60000) return false;
  if (usedNonces.has(nonce)) return false;

  const raw = `${origin}|${ts}|${nonce}|${deviceId}|${fp}|${gpu}|${rawBody}|${SECRET_KEY}`;
  const expected = crypto.createHash("sha256").update(raw).digest("hex");
  if (expected !== sig) return false;

  usedNonces.set(nonce, Date.now());
  for (const [k, t] of usedNonces) {
    if (Date.now() - t > 120000) usedNonces.delete(k);
  }
  return true;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "https://lovanzach.vercel.app");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Origin, X-Timestamp, X-Nonce, Device-Id, Req-Fp, Req-Gpu, X-Signature");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method Not Allowed" });

  const bodyObj = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(bodyObj);

  if (!verifyClient(req, rawBody)) {
    return res.status(401).json({ ok: false, error: "Thiet bi hoac chu ky khong hop le" });
  }

  try {
    const action = bodyObj.action || "drops";

    // 1. Cầu nối ẩn Firebase cho toàn bộ index.html (thongbao, drops, keys, bans...)
    if (action === "fb_proxy" && bodyObj.path) {
      const cleanPath = String(bodyObj.path).replace(/[^a-zA-Z0-9_./-]/g, "");
      const method = ["GET", "PUT", "PATCH", "POST", "DELETE"].includes(bodyObj.method) ? bodyObj.method : "GET";
      const targetUrl = `${FB_URL}${cleanPath.startsWith("/") ? "" : "/"}${cleanPath}?auth=${FB_AUTH}`;

      // Khóa cứng key VIP theo Device-Id giống VHN
      if (cleanPath.startsWith("/keys/") && method === "GET") {
        const r = await fetch(targetUrl);
        const keyData = await r.json();
        if (keyData && keyData.deviceId && keyData.deviceId !== req.headers["device-id"]) {
          return res.status(200).json({ error: "Key da gan cho thiet bi khac!" });
        }
        if (keyData && !keyData.deviceId) {
          const devUrl = targetUrl.replace(".json?", "/deviceId.json?");
          await fetch(devUrl, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(req.headers["device-id"])
          });
        }
        return res.status(200).json(keyData);
      }

      const opts = { method };
      if (method !== "GET" && method !== "DELETE" && bodyObj.data !== undefined) {
        opts.headers = { "Content-Type": "application/json" };
        opts.body = JSON.stringify(bodyObj.data);
      }
      const r = await fetch(targetUrl, opts);
      return res.status(200).json(await r.json());
    }

    // 2. Bot đẩy rương lên
    if (action === "push" && bodyObj.drop && bodyObj.drop.user) {
      const key = String(bodyObj.key || bodyObj.drop.user).replace(/[^a-zA-Z0-9_.-]/g, "_");
      const r = await fetch(`${FB_URL}/kho_ruong_9941/drops/${key}.json?auth=${FB_AUTH}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyObj.drop)
      });
      return res.status(200).json({ ok: true, key, saved: await r.json() });
    }

    // 3. Mặc định: trả danh sách phòng
    const r = await fetch(`${FB_URL}/kho_ruong_9941/drops.json?auth=${FB_AUTH}`);
    return res.status(200).json((await r.json()) || {});
  } catch (e) {
    return res.status(500).json({ ok: false, error: "Loi may chu" });
  }
};

