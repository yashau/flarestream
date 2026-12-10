/**
 * Self-contained install page for an addon recipient (GET /u/:token).
 * Inline CSS + one tiny inline script; no SPA assets (those sit behind Cloudflare Access).
 */

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface InstallPageInput {
  addonName: string;
  recipient: string;
  manifestUrl: string;
  stremioUrl: string;
  logoUrl: string;
}

export function stremioWebUrl(manifestUrl: string): string {
  return `https://web.stremio.com/#/addons?addon=${encodeURIComponent(manifestUrl)}`;
}

const CSS = `
:root{color-scheme:light dark;--bg:#0f1115;--card:#181b22;--fg:#e8eaf0;--muted:#9aa3b2;--accent:#f97316;--border:#2a2f3a}
@media (prefers-color-scheme:light){:root{--bg:#f5f6f8;--card:#fff;--fg:#14161b;--muted:#5b6474;--border:#dfe3ea}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:max(16px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
main{width:100%;max-width:520px;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:20px}
@media (min-width:480px){body{padding:24px}main{padding:28px}}
header{display:flex;gap:14px;align-items:center;margin-bottom:8px}header img{width:48px;height:48px;flex:none}header div{min-width:0}h1{overflow-wrap:anywhere}
h1{font-size:1.4rem;margin:0}p{margin:.4rem 0;color:var(--muted)}h2{font-size:1rem;margin:1.6rem 0 .4rem}
.btn{display:flex;align-items:center;justify-content:center;min-height:48px;text-align:center;text-decoration:none;font:inherit;font-weight:600;border-radius:12px;padding:12px 16px;margin:10px 0;border:1px solid var(--border);color:var(--fg);background:transparent;width:100%;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.btn:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.btn:active{transform:scale(.99)}
.primary{background:var(--accent);border-color:var(--accent);color:#fff}
code{display:block;word-break:break-all;background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px;font-size:.85rem}
ol{padding-left:1.2rem;color:var(--muted)}small{color:var(--muted)}
`;

const SCRIPT = `document.getElementById("copy").addEventListener("click",function(){var b=this,u=document.getElementById("url").textContent;navigator.clipboard.writeText(u).then(function(){b.textContent="Copied!";setTimeout(function(){b.textContent="Copy manifest URL"},2000)},function(){b.textContent="Copy failed - select the URL above"})});`;

export function renderInstallPage(p: InstallPageInput): string {
  const name = escapeHtml(p.addonName);
  const recipient = escapeHtml(p.recipient);
  const manifest = escapeHtml(p.manifestUrl);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#f5f6f8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0f1115" media="(prefers-color-scheme: dark)">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>${name} - install</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header><img src="${escapeHtml(p.logoUrl)}" alt=""><div><h1>${name}</h1><p>Private streaming addon for ${recipient}</p></div></header>
<p>Keep this link to yourself: anyone with it can use your addon.</p>
<h2>Stremio</h2>
<a class="btn primary" href="${escapeHtml(p.stremioUrl)}">Install in Stremio</a>
<a class="btn" href="${escapeHtml(stremioWebUrl(p.manifestUrl))}" target="_blank" rel="noopener noreferrer">Open in Stremio Web</a>
<h2>Manifest URL</h2>
<code id="url">${manifest}</code>
<button class="btn" id="copy" type="button">Copy manifest URL</button>
<h2>Nuvio</h2>
<ol>
<li>Copy the manifest URL above.</li>
<li>In Nuvio open <b>Settings &rarr; Addons</b>.</li>
<li>Choose <b>Add addon</b>, paste the URL and confirm.</li>
</ol>
<small>Streams appear on movie and episode pages once installed.</small>
</main>
<script>${SCRIPT}</script>
</body>
</html>`;
}
