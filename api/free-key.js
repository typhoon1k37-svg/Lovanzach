import crypto from "crypto";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const DB = "https://lovanzach-default-rtdb.firebaseio.com";
  const AUTH = process.env.FB_AUTH || "2uojOxeIwzyc0rcfG6dz6PBqm7h5D9Y1kq4s2BEe";
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const rawIp = (req.headers["x-forwarded-for"] || "UNKNOWN").split(",")[0].trim();
  const clientIp = rawIp.replace(/[:.]/g, "_");
  const KEY_DURATION_MS = 30 * 60 * 1000;
  const MAX_FAIL = 5;
  const LOCK_MS = 3600000; // 1 giờ

  async function fb(path, method = "GET", body = null) {
    const r = await fetch(`${DB}${path}.json?auth=${AUTH}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return r.json();
  }

  function makeCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let rand = "";
    for (let i = 0; i < 6; i++) rand += chars[crypto.randomInt(0, chars.length)];
    return "LZ-" + rand;
  }

  try {
    const claimed = await fb(`/free_claims/${today}/${clientIp}`);
    const pool = (await fb(`/free_pool/${today}`)) || {};
    const avail = Object.entries(pool).filter(([_, v]) => v && v.used === false);

    // 1. Tạo mã riêng cho IP hiện tại (dùng cho trang sau Link4m)
    if (req.method === "GET" && req.query && req.query.action === "gen") {
      if (claimed && claimed.key) {
        return res.status(200).json({ today, alreadyClaimed: true, key: claimed.key });
      }
      const existing = await fb(`/free_codes/${today}/${clientIp}`);
      if (existing && existing.code && !existing.used) {
        return res.status(200).json({ today, code: existing.code });
      }
      const newCode = makeCode();
      await fb(`/free_codes/${today}/${clientIp}`, "PUT", {
        code: newCode,
        used: false,
        at: Date.now(),
      });
      return res.status(200).json({ today, code: newCode });
    }

    // 2. Lấy trạng thái trang Nhận Key Free
    if (req.method === "GET") {
      const fail = (await fb(`/free_fail/${today}/${clientIp}`)) || { f: 0, u: 0 };
      if (fail.u && fail.u > Date.now()) {
        return res.status(200).json({ today, locked: true, unlockAt: fail.u, remain: avail.length });
      }
      if (claimed && claimed.key) {
        return res.status(200).json({ today, claimedKey: claimed.key, remain: avail.length });
      }
      return res.status(200).json({ today, claimedKey: null, remain: avail.length });
    }

    // 3. Kiểm tra mã riêng của IP và phát Key
    if (req.method === "POST") {
      const fail = (await fb(`/free_fail/${today}/${clientIp}`)) || { f: 0, u: 0 };
      if (fail.u && fail.u > Date.now()) {
        return res.status(200).json({ today, error: "LOCKED", unlockAt: fail.u, remain: avail.length });
      }
      if (claimed && claimed.key) {
        return res.status(200).json({ today, key: claimed.key, remain: avail.length, already: true });
      }

      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const inputCode = String(body.code || "").trim().toUpperCase();
      const myCodeObj = await fb(`/free_codes/${today}/${clientIp}`);

      if (!myCodeObj || myCodeObj.used || !myCodeObj.code || inputCode !== myCodeObj.code.toUpperCase()) {
        const newF = (fail.f || 0) + 1;
        const isLock = newF >= MAX_FAIL;
        const unlockAt = isLock ? Date.now() + LOCK_MS : 0;
        await fb(`/free_fail/${today}/${clientIp}`, "PUT", { f: newF, u: unlockAt });
        return res.status(200).json({
          today,
          error: isLock ? "LOCKED" : "WRONG_CODE",
          fails: newF,
          maxFails: MAX_FAIL,
          unlockAt,
          remain: avail.length,
        });
      }

      // Đúng mã -> đánh dấu đã dùng mã & reset lỗi
      await fb(`/free_codes/${today}/${clientIp}`, "PATCH", { used: true });
      await fb(`/free_fail/${today}/${clientIp}`, "PUT", { f: 0, u: 0 });

      if (avail.length === 0) {
        return res.status(200).json({ today, error: "EMPTY", remain: 0 });
      }

      const [pickedKey] = avail[0];
      const now = Date.now();
      await fb(`/free_pool/${today}/${pickedKey}`, "PATCH", { used: true, by: clientIp, at: now });
      await fb(`/keys/${pickedKey}`, "PUT", {
        active: true,
        vip: false,
        type: "normal",
        max: 1,
        duration: KEY_DURATION_MS,
        expiresAt: 0,
        createdBy: "FREE_LINK4M",
        createdAt: now,
      });
      await fb(`/free_claims/${today}/${clientIp}`, "PUT", { key: pickedKey, at: now });

      return res.status(200).json({ today, key: pickedKey, remain: avail.length - 1 });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
