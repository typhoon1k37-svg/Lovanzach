const crypto = require("crypto");

const FB_URL = "https://lovanzach-default-rtdb.firebaseio.com";
const FB_AUTH = "2uojOxeIwzyc0rcfG6dz6PBqm7h5D9Y1kq4s2BEe";
const SECRET_KEY = "khoa_bi_mat_lovanzach_net";
const usedNonces = new Map();

function verifySig(req, rawBody) {
  const origin = req.headers["x-origin"] || "";
  const ts = Number(req.headers["x-timestamp"] || 0);
  const nonce = String(req.headers["x-nonce"] || "");
  const sig = String(req.headers["x-signature"] || "");

  if (!ts || !nonce || !sig) return false;
  if (Math.abs(Date.now() - ts) > 60000) return false;
  if (usedNonces.has(nonce)) return false;

  const raw = `${origin}|${ts}|${nonce}|${rawBody}|${SECRET_KEY}`;
  const expected = crypto.createHash("sha256").update(raw).digest("hex");
  if (expected !== sig) return false;

  usedNonces.set(nonce, Date.now());
  for (const [k, t] of usedNonces) {
    if (Date.now() - t > 120000) usedNonces.delete(k);
  }
  return true;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Origin, X-Timestamp, X-Nonce, X-Signature");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method Not Allowed" });

  const bodyObj = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(bodyObj);

  if (!verifySig(req, rawBody)) {
    return res.status(401).json({ ok: false, error: "Chu ky khong hop le hoac da dung" });
  }

  try {
    // Chế độ đẩy rương mới (từ bot thật hoặc lệnh ruonggia)
    if (bodyObj.action === "push" && bodyObj.drop && bodyObj.drop.user) {
      const key = String(bodyObj.key || bodyObj.drop.user).replace(/[^a-zA-Z0-9_.-]/g, "_");
      const r = await fetch(`${FB_URL}/kho_ruong_9941/drops/${key}.json?auth=${FB_AUTH}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyObj.drop)
      });
      const saved = await r.json();
      return res.status(200).json({ ok: true, key, saved });
    }

    // Chế độ mặc định: trả danh sách phòng cho web
    const r = await fetch(`${FB_URL}/kho_ruong_9941/drops.json?auth=${FB_AUTH}`);
    const drops = (await r.json()) || {};
    return res.status(200).json({ ok: true, serverTime: Date.now(), drops });
  } catch (e) {
    return res.status(500).json({ ok: false, error: "Loi ket noi du lieu" });
  }
};
