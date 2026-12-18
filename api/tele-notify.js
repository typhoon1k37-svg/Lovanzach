const sentIds = new Map();

function cleanupOld(now) {
  for (const [k, t] of sentIds.entries()) {
    if (now - t > 10 * 60 * 1000) sentIds.delete(k);
  }
}

export async function notifyTelegram(items = []) {
  const token = process.env.TG_TOKEN || "";
  const chatId = process.env.TG_CHAT_ID || "";
  if (!token || !chatId || !Array.isArray(items) || items.length === 0) return;

  const now = Date.now();
  cleanupOld(now);

  // Chi gui toi da 5 phong moi moi lan poll de tranh rate-limit Telegram
  const fresh = [];
  for (const v of items) {
    const id = String(v._id || v.room_id || v.roomId || v.event_id || v.uniqueId || "");
    if (!id || sentIds.has(id)) continue;
    sentIds.set(id, now);
    fresh.push(v);
    if (fresh.length >= 5) break;
  }
  if (fresh.length === 0) return;

  const lines = fresh.map((v) => {
    const src = String(v._source || "vhn").toUpperCase();
    const uid = v.uniqueId || v.unique_id || v.username || "unknown";
    const coins = v.coins || v.coin || v.xu || 0;
    const slots = v.recipients || v.maxUsers || v.users || v.slots || 0;
    const ratio = coins > 0 && slots > 0 ? (coins / slots).toFixed(1) : (v.ratio || "?");
    return `• [${src}] @${uid}\n  💰 ${coins} xu | 👥 ${slots} suất | ⚡ Ratio: ${ratio}\n  🔗 https://www.tiktok.com/@${uid}/live`;
  });

  const text = `🎁 <b>PHÒNG MỚI (LOVANZACH)</b>\n\n${lines.join("\n\n")}`;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
  } catch (e) {
    // Bo qua loi Tele de khong anh huong API chinh
  }
}
