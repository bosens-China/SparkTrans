function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderCallbackPage(options: { ok: boolean; title: string; detail: string }): string {
  const accent = options.ok ? '#16a34a' : '#dc2626';
  const badge = options.ok ? '已完成授权' : '授权未完成';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(options.title)} - SparkTrans</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: grid; place-items: center; min-height: 100vh;
      background: #f4f4f5; color: #18181b; padding: 24px;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #09090b; color: #f4f4f5; }
      .card { background: #18181b; border-color: #27272a; }
    }
    .card {
      max-width: 440px; width: 100%; background: #ffffff; border: 1px solid #e4e4e7;
      border-radius: 16px; padding: 28px; box-shadow: 0 8px 30px rgba(0,0,0,0.06);
    }
    .badge {
      display: inline-block; font-size: 12px; font-weight: 600; color: ${accent};
      background: color-mix(in srgb, ${accent} 12%, transparent);
      padding: 4px 10px; border-radius: 999px; margin-bottom: 12px;
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; font-size: 14px; line-height: 1.6; opacity: 0.85; }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">${escapeHtml(badge)}</div>
    <h1>${escapeHtml(options.title)}</h1>
    <p>${escapeHtml(options.detail)}</p>
  </main>
</body>
</html>`;
}
