export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const DB = "https://lovanzach-default-rtdb.firebaseio.com";
  const AUTH = process.env.FB_AUTH || "2uojOxeIwzyc0rcfG6dz6PBqm7h5D9Y1kq4s2BEe";
  if (!AUTH) return res.status(500).json({ error: "Chưa cấu hình FB_AUTH trên Vercel" });

  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const rawIp = (req.headers["x-forwarded-for"] || "UNKNOWN").split(",")[0].trim();
  const clientIp = rawIp.replace(/[.:]/g, "_");
  const KEY_DURATION_MS = 30 * 60 * 1000;

  async function fb(path, method = "GET", body = null) {
    const r = await fetch(`${DB}${path}.json?auth=${AUTH}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return r.json();
  }

  try {
    // 1. Kiểm tra IP đã nhận hôm nay chưa
    const claimed = await fb(`/free_claims/${today}/${clientIp}`);
    const pool = (await fb(`/free_pool/${today}`)) || {};
    const avail = Object.entries(pool).filter(([_, v]) => v && v.used === false);

    if (req.method === "GET") {
      if (claimed && claimed.key) {
        return res.status(200).json({ today, claimedKey: claimed.key, remain: avail.length });
      }
      return res.status(200).json({ today, claimedKey: null, remain: avail.length });
    }

    if (req.method === "POST") {
      if (claimed && claimed.key) {
        return res.status(200).json({ today, key: claimed.key, remain: avail.length, already: true });
      }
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
