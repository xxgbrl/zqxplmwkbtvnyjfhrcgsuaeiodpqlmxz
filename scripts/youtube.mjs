import fs from "node:fs";

const channels = {
  "JITV Pemda DIY": ["@JITVPemdaDIY"],
  "Kota Yogyakarta": ["@CCTVPemkotYogyakarta"],
  "Kabupaten Bantul": ["@cctvpemkabbantul", "@cctvpemkabbantul2", "@cctvpemkabbantul3"],
  "Kabupaten Gunungkidul": ["@KominfoGunungkidul", "@TPRKominfoGunungkidul", "@WisataKominfoGunungkidul"],
  "Gunung Merapi": ["@IndukFrekom86", "Janur"]
};

async function api(path, params) {
  const q = new URLSearchParams({ ...params, key: process.env.YT_KEY });
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${q}`);
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

async function liveDari(handle) {
  const ch = await api("channels", { part: "contentDetails", forHandle: handle });
  if (!ch.items?.length) throw new Error("channel tidak ditemukan");
  const playlistId = ch.items[0].contentDetails.relatedPlaylists.uploads;
  const hasil = [];
  let pageToken = "";
  do {
    const list = await api("playlistItems", { part: "contentDetails", playlistId, maxResults: 50, pageToken });
    const id = list.items.map(i => i.contentDetails.videoId).join(",");
    if (id) {
      const videos = await api("videos", { part: "snippet,status", id });
      for (const v of videos.items)
        if (v.snippet.liveBroadcastContent === "live")
          hasil.push({ name: v.snippet.title, src: v.id, embed: v.status.embeddable });
    }
    pageToken = list.nextPageToken ?? "";
  } while (pageToken);
  return hasil;
}

const cams = [];
for (const [wilayah, handles] of Object.entries(channels)) {
  for (const handle of handles) {
    try {
      const live = await liveDari(handle);
      console.log(`${handle}: ${live.length} live, ${live.filter(c => c.embed).length} bisa embed`);
      cams.push(...live.map(c => ({ wilayah, ...c })));
    } catch (e) {
      console.error(`${handle}: ${e.message}`);
    }
  }
}

if (!cams.length) throw new Error("Tidak ada data, youtube.json lama dipertahankan");
cams.sort((a, b) => a.name.localeCompare(b.name));
fs.writeFileSync("youtube.json", JSON.stringify({ updated: new Date().toISOString(), cams }));
