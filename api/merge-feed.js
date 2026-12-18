export function normalizeRoom(item, source) {
  const id = String(
    item?.room_id ??
      item?.roomId ??
      item?.reward_event_id ??
      item?.event_id ??
      item?.id ??
      item?.uniqueId ??
      item?.unique_id ??
      ""
  ).trim();
  return { ...item, _id: id, _source: source };
}

export function mergeAndDedupe(vhnList = [], dv321List = []) {
  const map = new Map();

  for (const raw of Array.isArray(vhnList) ? vhnList : []) {
    const r = normalizeRoom(raw, "vhn");
    const key = r._id || JSON.stringify(raw).slice(0, 80);
    map.set(key, r);
  }

  for (const raw of Array.isArray(dv321List) ? dv321List : []) {
    const r = normalizeRoom(raw, "dv321");
    const key = r._id || JSON.stringify(raw).slice(0, 80);
    if (map.has(key)) {
      const old = map.get(key);
      map.set(key, { ...old, ...r, _sources: ["vhn", "dv321"] });
    } else {
      map.set(key, r);
    }
  }

  return Array.from(map.values());
}
