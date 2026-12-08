/**
 * LRC 歌词解析
 * 支持 [mm:ss.xx] / [mm:ss:xx] / 一行多标签
 */

const TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrc(text) {
  if (!text || typeof text !== 'string') return [];
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    TAG_RE.lastIndex = 0;
    const tags = [...raw.matchAll(TAG_RE)];
    if (!tags.length) continue;
    const content = raw.replace(TAG_RE, '').trim();
    if (!content) continue;
    for (const tag of tags) {
      const m = parseInt(tag[1], 10);
      const s = parseInt(tag[2], 10);
      const frac = tag[3] ? parseInt(tag[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      out.push({ t: m * 60 + s + frac / 1000, text: content });
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** 返回当前时间对应的歌词下标，找不到返回 -1 */
export function activeIndex(lines, time) {
  if (!lines || !lines.length) return -1;
  if (time < lines[0].t) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= time) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
