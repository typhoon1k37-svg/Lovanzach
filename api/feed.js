const LOGIN_ATTEMPTS = new Map();
const MAX_LOGIN_FAIL = 10;
const LOCK_TIME_MS = 60 * 60 * 1000;
function getClientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
}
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

  if (!ts || !nonce || !sig || !deviceId) return false;
  if (Math.abs(Date.now() - ts) > 120000) return false;
  if (usedNonces.has(nonce)) return false;

  const raw = `${origin}|${ts}|${nonce}|${deviceId}|${fp}|${gpu}|${SECRET_KEY}`;
  const expected = crypto.createHash("sha256").update(raw).digest("hex");
  if (expected !== sig) return false;

  usedNonces.set(nonce, Date.now());
  for (const [k, t] of usedNonces) {
    if (Date.now() - t > 180000) usedNonces.delete(k);
  }
  return true;
}

function xorEncode(str, key) {
  const buf = Buffer.from(str, "utf8");
  const kbuf = Buffer.from(key || "lvz", "utf8");
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ kbuf[i % kbuf.length];
  return out.toString("base64");
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "https://lovanzach.vercel.app");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Origin, X-Timestamp, X-Nonce, Device-Id, Req-Fp, Req-Gpu, X-Signature");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method Not Allowed" });

  try {
    const bodyObj = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(bodyObj);

    const ref = String(req.headers["origin"] || req.headers["referer"] || "");
  const isMyWeb = ref.startsWith("https://lovanzach.vercel.app");
  const isReadNotice = bodyObj.action === "fb_proxy" && (!bodyObj.method || bodyObj.method === "GET") && String(bodyObj.path || "").includes("thongbao");
  const isAdminAction = bodyObj && (String(bodyObj.action || "").startsWith("admin_") || bodyObj.action === "admin_forgot_otp" || bodyObj.action === "admin_reset_pass");
  const isWebLogin = isMyWeb && bodyObj && bodyObj.action === "login";
  if (!(isReadNotice && isMyWeb) && !isWebLogin && !isAdminAction && !verifyClient(req, rawBody)) {
      return res.status(403).json({ ok: false, error: "Thiet bi hoac chu ky khong hop le" });
    }

    const deviceId = String(req.headers["device-id"] || "");
    const nonce = String(req.headers["x-nonce"] || "");
    const action = bodyObj.action || "drops";

    
    if (String(action || "").startsWith("admin_")) {
      const fbGet = async (path) => {
        const r = await fetch(`${FB_URL}/${path}.json?auth=${FB_AUTH}`);
        return r.ok ? r.json() : null;
      };
      const fbWrite = async (path, method, body) => {
        return fetch(`${FB_URL}/${path}.json?auth=${FB_AUTH}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
      };

      // --- QUÊN MẬT KHẨU: GỬI OTP 6 SỐ QUA TELEGRAM ---
      if (action === "admin_forgot_otp") {
        const botToken = process.env.ADMIN_BOT_TOKEN || "";
        const chatId = process.env.ADMIN_CHAT_ID || "";
        if (!botToken || !chatId) {
          return res.status(400).json({ ok: false, error: "Chua cai ADMIN_BOT_TOKEN hoac ADMIN_CHAT_ID tren Vercel!" });
        }
        const otp = String(Math.floor(100000 + Math.random() * 900000));
        await fbWrite("config/adminOtp", "PUT", { code: otp, exp: Date.now() + 5 * 60 * 1000 });
        const msg = `🔐 Mã OTP đặt lại mật khẩu Admin LOVANZACH của bạn là: ${otp}\n(Hết hạn sau 5 phút)`;
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text: msg })
        });
        return res.status(200).json({ ok: true, message: "Da gui ma OTP ve Telegram!" });
      }

      if (action === "admin_reset_pass") {
        const otpIn = String(bodyObj.otp || "").trim();
        const newPass = String(bodyObj.newPass || "").trim();
        if (!otpIn || newPass.length < 4) {
          return res.status(400).json({ ok: false, error: "Nhap du OTP va mat khau moi (>= 4 ky tu)!" });
        }
        const saved = await fbGet("config/adminOtp");
        if (!saved || String(saved.code) !== otpIn || Date.now() > Number(saved.exp || 0)) {
          return res.status(400).json({ ok: false, error: "OTP sai hoac da het han!" });
        }
        await fbWrite("config/adminPass", "PUT", newPass);
        await fetch(`${FB_URL}/config/adminOtp.json?auth=${FB_AUTH}`, { method: "DELETE" });
        return res.status(200).json({ ok: true });
      }

      // --- KIỂM TRA MẬT KHẨU ADMIN (ƯU TIÊN FIREBASE, KHÔNG CÓ THÌ DÙNG ADMIN_SECRET) ---
      const adminPass = String(req.headers["x-admin-pass"] || "");
      const fbPass = await fbGet("config/adminPass");
      const secret = (fbPass && typeof fbPass === "string") ? fbPass : (process.env.ADMIN_SECRET || "");
      if (!secret || adminPass !== secret) {
        return res.status(403).json({ ok: false, error: "Sai mat khau Admin!" });
      }

      if (action === "admin_change_pass") {
        const newPass = String(bodyObj.newPass || "").trim();
        if (newPass.length < 4) {
          return res.status(400).json({ ok: false, error: "Mat khau moi phai >= 4 ky tu!" });
        }
        await fbWrite("config/adminPass", "PUT", newPass);
        return res.status(200).json({ ok: true });
      }
      

      if (action === "admin_dashboard") {
        const [keys, notice, webCfg, stats, ipBans, devBans] = await Promise.all([
          fbGet("keys"),
          fbGet("thongbao"),
          fbGet("config/webOpen"),
          fbGet("stats"),
          fbGet("bans/ip"),
          fbGet("bans/device")
        ]);
        return res.status(200).json({
          ok: true,
          keys: keys || {},
          notice: notice || {},
          webOpen: webCfg !== false,
          stats: stats || {},
          ipBans: ipBans || {},
          devBans: devBans || {}
        });
      }

      if (action === "admin_set_notice") {
        await fbWrite("thongbao", "PUT", {
          text: String(bodyObj.text || ""),
          enabled: bodyObj.enabled !== false,
          updatedAt: Date.now()
        });
        return res.status(200).json({ ok: true });
      }

      if (action === "admin_set_web") {
        await fbWrite("config/webOpen", "PUT", bodyObj.open !== false);
        return res.status(200).json({ ok: true });
      }

      if (action === "admin_create_key") {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        const rand = (n) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
        const pfx = String(bodyObj.prefix || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
        const key = `${pfx || rand(4)}-${rand(4)}-${rand(4)}-${rand(4)}`;
        const minutes = Number(bodyObj.minutes || 0);
        const max = Math.max(1, Number(bodyObj.max || 1));
        const level = Number(bodyObj.level || 1) === 2 ? 2 : 1;
        await fbWrite(`keys/${key}`, "PUT", {
          active: true,
          level,
          max,
          duration: minutes > 0 ? minutes * 60000 : 0,
          expiresAt: 0,
          devices: [],
          createdBy: "ADMIN",
          createdAt: Date.now()
        });
        return res.status(200).json({ ok: true, key });
      }

      if (action === "admin_delete_key") {
        const k = String(bodyObj.key || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
        if (!k) return res.status(400).json({ ok: false, error: "Thieu key" });
        await fetch(`${FB_URL}/keys/${k}.json?auth=${FB_AUTH}`, { method: "DELETE" });
        return res.status(200).json({ ok: true });
      }

      if (action === "admin_unban_ip") {
        const ipKey = String(bodyObj.ipKey || "").replace(/[^0-9a-zA-Z_:-]/g, "");
        if (ipKey) {
          await fetch(`${FB_URL}/bans/ip/${ipKey}.json?auth=${FB_AUTH}`, { method: "DELETE" });
          const rawIp = ipKey.replace(/_/g, ".");
          LOGIN_ATTEMPTS.delete(rawIp);
          LOGIN_ATTEMPTS.delete(ipKey);
        }
        return res.status(200).json({ ok: true });
      }

      if (action === "admin_unban_devices") {
        const ids = Array.isArray(bodyObj.ids) ? bodyObj.ids : [];
        await Promise.all(ids.map(async (id) => {
          const cleanId = String(id || "").replace(/[^0-9a-zA-Z_:-]/g, "");
          if (!cleanId) return;
          const info = await fbGet(`bans/device/${cleanId}`);
          if (info && info.lastIp) LOGIN_ATTEMPTS.delete(String(info.lastIp));
          await fetch(`${FB_URL}/bans/device/${cleanId}.json?auth=${FB_AUTH}`, { method: "DELETE" });
        }));
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: "Action admin khong hop le" });
    }

    if (action === "push") { const d = bodyObj.drop; if (!d || typeof d !== "object") return res.status(400).json({ ok: false, error: "Du lieu khong hop le" }); const id = String(d.user || "room_" + Date.now()).replace(/[^a-zA-Z0-9_-]/g, "_"); await fetch(`${FB_URL}/kho_ruong_9941/drops/${id}.json?auth=${FB_AUTH}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) }); return res.status(200).json({ ok: true }); }

  if (action === "report_lock") {
      const devKey = String(req.headers["x-lz-did"] || deviceId || "unknown").replace(/[^0-9a-zA-Z_-]/g, "_");
      const nowMs = Date.now();
      const until = nowMs + 15 * 60 * 1000;
      await fetch(`${FB_URL}/bans/device/${devKey}.json?auth=${FB_AUTH}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lastIp: ip, opens: 5, lockCount: 1, type: "Tạm 15p (Web)", until })
      }).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    if (action === "login") {
      const isTele = String(bodyObj.source || '').toLowerCase() === 'tele' || String(req.headers['user-agent'] || '').toLowerCase().includes('python');
      const statTotalKey = isTele ? 'tele_total' : 'web_total';
      const statOkKey = isTele ? 'tele_ok' : 'web_ok';
      const incStat = async (field) => {
        try {
          const r = await fetch(`${FB_URL}/stats/${field}.json?auth=${FB_AUTH}`);
          const cur = r.ok ? Number((await r.json()) || 0) : 0;
          await fetch(`${FB_URL}/stats/${field}.json?auth=${FB_AUTH}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cur + 1)
          });
        } catch (e) {}
      };
      incStat(statTotalKey);
      const ip = getClientIp(req);
      const nowMs = Date.now();
      const rec = LOGIN_ATTEMPTS.get(ip) || { count: 0, lockUntil: 0 };
      if (rec.lockUntil > nowMs) {
        const left = Math.ceil((rec.lockUntil - nowMs) / 60000);
        return res.status(429).json({ ok: false, error: `IP bi khoa spam! Thu lai sau ${left} phut.` });
      }
      const markFail = (msg) => {
        rec.count += 1;
        if (rec.count >= MAX_LOGIN_FAIL) {
          rec.lockUntil = nowMs + LOCK_TIME_MS;
          rec.count = 0;
          LOGIN_ATTEMPTS.set(ip, rec);
          const ipKey = ip.replace(/[^0-9a-zA-Z_-]/g, '_');
          const devKey = String(deviceId || 'unknown').replace(/[^0-9a-zA-Z_-]/g, '_');
          fetch(`${FB_URL}/bans/ip/${ipKey}.json?auth=${FB_AUTH}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'Tự động', reason: 'Spam nhập key 10 lần', at: nowMs, until: rec.lockUntil })
          }).catch(() => {});
          fetch(`${FB_URL}/bans/device/${devKey}.json?auth=${FB_AUTH}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lastIp: ip, opens: 10, lockCount: 1, type: 'Tạm tự động', until: rec.lockUntil })
          }).catch(() => {});
          return res.status(429).json({ ok: false, error: "Spam qua 10 lan! IP bi khoa 1 gio." });
        }
        LOGIN_ATTEMPTS.set(ip, rec);
        return res.status(200).json({ ok: false, error: `${msg} (Lan ${rec.count}/10)` });
      };
      const k = String(bodyObj.key || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
      if (!k) return markFail("Nhap Key truoc da!");
      const kr = await fetch(`${FB_URL}/keys/${k}.json?auth=${FB_AUTH}`);
      const info = await kr.json();
      if (!info || info.error || info.active === false) {
        return markFail("Key sai hoac bi khoa!");
      }
      const now = Date.now();
      const maxDev = Number(info.max || 1);
      let exp = Number(info.expiresAt || 0);
      const dur = Number(info.duration || 0);
      if (exp === 0 && dur > 0) exp = now + dur;
      else if (exp === 0 && dur === 0) exp = 0;
      if (exp !== 0 && now >= exp) {
        return markFail("Key da het han su dung!");
      }
      let devs = Array.isArray(info.devices) ? [...info.devices] : (info.devices ? Object.values(info.devices) : []);
      if (!devs.includes(deviceId)) {
        if (devs.length >= maxDev) {
          return res.status(200).json({ ok: false, error: `Key dang dung o may khac (Toi da ${maxDev} may)! Hay bam Go Key o may cu truoc.` });
        }
        devs.push(deviceId);
        await fetch(`${FB_URL}/keys/${k}.json?auth=${FB_AUTH}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expiresAt: exp, duration: 0, frozen: false, devices: devs })
        });
      }
      const rawTier = String(info.type || info.tier || "").toLowerCase();
      const lv = (Number(info.vipLevel || info.level || 0) >= 2 || rawTier === "vip2" || info.vip2 === true) ? 2 : 1;
      incStat(statOkKey);
      return res.status(200).json({ ok: true, key: k, level: lv, exp: exp === 0 ? -1 : exp });
    }

    if (action === "unbind") {
      const k = String(bodyObj.key || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
      if (!k) return res.status(200).json({ ok: false, error: "Thieu ma Key" });
      const kr = await fetch(`${FB_URL}/keys/${k}.json?auth=${FB_AUTH}`);
      const info = await kr.json();
      if (info && !info.error) {
        let devs = Array.isArray(info.devices) ? [...info.devices] : (info.devices ? Object.values(info.devices) : []);
        devs = devs.filter(d => d !== deviceId);
        let curExp = Number(info.expiresAt || 0);
        let nextExp = curExp === 0 ? 0 : Math.max(Date.now(), curExp - 300000);
        await fetch(`${FB_URL}/keys/${k}.json?auth=${FB_AUTH}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expiresAt: nextExp, devices: devs })
        });
      }
      return res.status(200).json({ ok: true });
    }

    if (action === "ban_get") {
      const rawIp = req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown";
      const clientIp = String(rawIp).split(",")[0].trim().replace(/[.:]/g, "_");
      const br = await fetch(`${FB_URL}/bans/${encodeURIComponent(clientIp)}.json?auth=${FB_AUTH}`);
      const bd = await br.json();
      return res.status(200).json({ ok: true, ip: clientIp, ban: bd || { f: 0, s: 0, u: 0, b: false } });
    }

    if (action === "ban_save") {
      const rawIp = req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown";
      const clientIp = String(rawIp).split(",")[0].trim().replace(/[.:]/g, "_");
      const secData = bodyObj.sec || { f: 0, s: 0, u: 0, b: false };
      await fetch(`${FB_URL}/bans/${encodeURIComponent(clientIp)}.json?auth=${FB_AUTH}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(secData)
      });
      return res.status(200).json({ ok: true });
    }

    if (action === "fb_proxy") {
      const p = String(bodyObj.path || "");
      if (!p.startsWith("/bans/") && !p.startsWith("/thongbao") && !p.startsWith("/kho_ruong_9941/thongbao")) {
        return res.status(403).json({ ok: false, error: "Khong co quyen truy cap nhanh nay" });
      }
      const pr = await fetch(`${FB_URL}${p}?auth=${FB_AUTH}`, {
        method: bodyObj.method || "GET",
        headers: { "Content-Type": "application/json" },
        body: bodyObj.data ? JSON.stringify(bodyObj.data) : undefined
      });
      return res.status(200).json(await pr.json());
    }

    let vipLv = 0;
    // Kiểm tra Device ID được cấp quyền trực tiếp (không cần key)
    if (deviceId) {
      try {
        const didCheck = String(req.headers["x-lz-did"] || deviceId);
        const dvr = await fetch(`${FB_URL}/vip_devices/${encodeURIComponent(didCheck)}.json?auth=${FB_AUTH}`);
        const dvd = await dvr.json();
        if (dvd && (dvd === true || (dvd.vip && (!dvd.exp || Date.now() < Number(dvd.exp))))) vipLv = Number(dvd.level) || 2;
      } catch (e) {}
    }

    const rawKey = String(bodyObj.key || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
    if (rawKey) {
      const kr = await fetch(`${FB_URL}/keys/${rawKey}.json?auth=${FB_AUTH}`);
      const kd = await kr.json();
      const expAt = kd ? Number(kd.expiresAt) : NaN;
      const devs = kd && kd.devices ? (Array.isArray(kd.devices) ? kd.devices : Object.values(kd.devices)) : [];
      if (kd && kd.active !== false && (expAt === 0 || expAt > Date.now()) && devs.includes(deviceId)) {
        const rawTier = String(kd.type || kd.tier || "").toLowerCase();
        vipLv = (Number(kd.vipLevel || kd.level || 0) >= 2 || rawTier === "vip2" || kd.vip2 === true) ? 2 : 1;
      }
    }

    const r = await fetch(`${FB_URL}/kho_ruong_9941/drops.json?auth=${FB_AUTH}`);
    const raw = (await r.json()) || {};
  // --- GOP THEM NGUON DV321 ---
  try {
    const { fetchDv321Rooms } = await import("./dv321.js");
    const { normalizeRoom } = await import("./merge-feed.js");
    const dvRes = await fetchDv321Rooms(bodyObj && bodyObj.dv321Rows ? bodyObj.dv321Rows : null);
    if (dvRes && dvRes.ok && Array.isArray(dvRes.rows)) {
      const nowMs = Date.now();
      for (const item of dvRes.rows) {
        const norm = normalizeRoom(item, "dv321");
        const k = norm._id || ("dv321_" + Math.random().toString(36).slice(2, 8));
        if (!raw[k]) {
          raw[k] = {
            ...norm,
            unPackAtMs: Number(norm.unPackAtMs || norm.at || nowMs)
          };
        }
      }
    }
  } catch (dvErr) {
    // Bo qua loi DV321 de khong lam dut luong VHN hien tai
  }
  // --- HET PHAN GOP DV321 ---
    const now = Date.now(), clean = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!v || (v.unpackAtMs && (now - Number(v.unpackAtMs)) > 60000)) continue;
      const cn = Number(v.coins || v.coin || v.xu || 0);
      const rc = Number(v.recipients || v.maxUsers || v.users || v.slots || 0);
      let rt = Number(v.ratio || 1);
      if (cn > 0 && rc > 0) { const c = Math.round(cn / rc); rt = c >= 4 ? 4 : (c >= 2 ? 2 : 1); }
      const crw = String(v.category || v.kind || v.type || "").toLowerCase();
      const isSk = crw === "sk" || crw === "event";
      if (vipLv === 0 && (rt > 1 || isSk)) continue;
      if (vipLv === 1 && isSk) continue;
      clean[k] = v;
    }

    try {
    const { notifyTelegram } = await import("./tele-notify.js");
    await notifyTelegram(Object.values(clean));
  } catch (tgErr) {}

  const enc = xorEncode(JSON.stringify(clean), nonce);
    return res.status(200).json({ ok: true, enc, vipLv });
  } catch (e) {
    return res.status(500).json({ ok: false, error: "Loi may chu: " + (e && e.message ? e.message : String(e)) });
  }
};
