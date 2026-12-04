// Netlify Function: gọi API hộ trình duyệt để tránh chặn CORS.
// Endpoint sau khi deploy: /.netlify/functions/proxy
//
// BẢO MẬT: mặc định chỉ cho gọi các host liệt kê trong ALLOW_HOSTS.
// Muốn mở thêm, thêm tên miền vào mảng bên dưới, hoặc đặt biến môi trường
// PROXY_ALLOW_HOSTS trên Netlify (các host cách nhau bởi dấu phẩy).
// Để trống hoàn toàn = cho gọi mọi nơi -> người khác có thể lợi dụng, KHÔNG nên.

const ALLOW_HOSTS = [
  'fc-data.ssi.com.vn',
  'fc-tradeapi.ssi.com.vn',
  'jsonplaceholder.typicode.com',
  'api.github.com',
];

// Header của client không được chuyển tiếp (trình duyệt/Netlify tự quản lý)
const SKIP = new Set([
  'host', 'connection', 'content-length', 'accept-encoding',
  'origin', 'referer', 'cookie', 'user-agent',
]);

function allowedHosts() {
  const env = (process.env.PROXY_ALLOW_HOSTS || '').trim();
  if (env) return env.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return ALLOW_HOSTS.map(s => s.toLowerCase());
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Cache-Control': 'no-store',
    },
  });

export default async (req) => {
  if (req.method === 'OPTIONS') return json({ ok: true });
  if (req.method !== 'POST') return json({ error: 'Chỉ chấp nhận POST' }, 405);

  let payload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Body gửi lên không phải JSON hợp lệ' }, 400);
  }

  const { url, method = 'GET', headers = {}, body = null } = payload || {};
  if (!url) return json({ error: 'Thiếu trường "url"' }, 400);

  let target;
  try {
    target = new URL(url);
  } catch {
    return json({ error: 'URL không hợp lệ: ' + url }, 400);
  }
  if (!/^https?:$/.test(target.protocol)) {
    return json({ error: 'Chỉ hỗ trợ http và https' }, 400);
  }

  const allow = allowedHosts();
  const host = target.hostname.toLowerCase();
  const ok = allow.length === 0 || allow.some(h => host === h || host.endsWith('.' + h));
  if (!ok) {
    return json({
      error: `Host "${host}" chưa được cho phép. Thêm vào ALLOW_HOSTS trong netlify/functions/proxy.mjs `
           + `hoặc vào biến môi trường PROXY_ALLOW_HOSTS trên Netlify.`,
    }, 403);
  }

  // Lọc header trước khi chuyển tiếp
  const fwd = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!SKIP.has(String(k).toLowerCase())) fwd[k] = v;
  }

  const noBody = ['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase());

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  const t0 = Date.now();

  try {
    const res = await fetch(target.toString(), {
      method: String(method).toUpperCase(),
      headers: fwd,
      body: noBody ? undefined : (body ?? undefined),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    clearTimeout(timer);

    const text = await res.text();
    const outHeaders = [];
    res.headers.forEach((v, k) => outHeaders.push([k, v]));

    return json({
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders,
      body: text,
      ms: Date.now() - t0,
    });
  } catch (err) {
    clearTimeout(timer);
    const aborted = err.name === 'AbortError';
    return json({
      error: aborted
        ? 'Máy chủ đích không phản hồi trong 25 giây'
        : 'Proxy không gọi được máy chủ đích: ' + err.message,
    }, 502);
  }
};