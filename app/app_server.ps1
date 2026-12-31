# =========================================================
#  앱 화면 서버 (PowerShell 버전) — 앱 파일(HTML/CSS/JS)만 내려줍니다.
#  학습 데이터는 따로 실행되는 데이터 서버(server 폴더)에서 받아 옵니다.
# =========================================================
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.png' = 'image/png'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'; '.mp3' = 'audio/mpeg'; '.wav' = 'audio/wav'
  '.mjs' = 'text/javascript; charset=utf-8'; '.wasm' = 'application/wasm'; '.zip' = 'application/zip'; '.py' = 'text/plain; charset=utf-8'
}
$listener = $null; $port = 0
foreach ($p in 8000..8019) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $port = $p; break } catch { $l.Close() }
}
if ($null -eq $listener) { Write-Host '8000~8019 포트가 모두 사용 중이에요.'; exit 1 }

$url = "http://localhost:$port/index.html"
Write-Host '===================================================='
Write-Host '  학습 앱 실행 중 (PowerShell)'
Write-Host "  앱 주소: $url"
Write-Host '  끝내려면 이 창을 닫으세요. (데이터 서버 창도 함께 닫으세요)'
Write-Host '===================================================='
if (-not $NoBrowser) { Start-Process $url }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext(); $req = $ctx.Request; $res = $ctx.Response
    try {
      $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
      if ($rel -eq '') { $rel = 'index.html' }
      $path = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $rel))
      if ((-not $path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) -or (-not [IO.File]::Exists($path))) {
        $res.StatusCode = 404; $bytes = [Text.Encoding]::UTF8.GetBytes('Not found'); $res.ContentType = 'text/plain; charset=utf-8'
      } else {
        $ext = [IO.Path]::GetExtension($path).ToLower()
        if ($mime.ContainsKey($ext)) { $res.ContentType = $mime[$ext] } else { $res.ContentType = 'application/octet-stream' }
        $bytes = [IO.File]::ReadAllBytes($path)
      }
      $res.Headers.Add('Cache-Control', 'no-store')
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } catch { try { $res.StatusCode = 500 } catch {} } finally { try { $res.OutputStream.Close() } catch {} }
  }
} finally { $listener.Stop(); $listener.Close() }
