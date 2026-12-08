# =========================================================
#  학습 데이터 서버 (PowerShell 버전) — 파이썬 없이 실행
#  앱과 분리된 '데이터 전용' 서버입니다.
#
#  API
#    GET /api/v1/health
#    GET /api/v1/catalog
#    GET /api/v1/courses/<과목id>
#    GET /api/v1/courses/<과목id>/units/<유닛id>
#    GET /api/v1/voices                 음성 배역 목록
#    GET /api/v1/audio/manifest         준비된 음성 파일 목록
#    GET /api/v1/audio/<배역>/<파일>     음성 파일 (mp3 · wav · ogg · m4a)
#
#  실행: powershell -ExecutionPolicy Bypass -File data_server.ps1 [-Port 8100]
# =========================================================
param([int]$Port = 8100)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$data = Join-Path $root 'data'
$api = '/api/v1'

$audio = Join-Path $data 'audio'
$appTypes = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon' }
$audioTypes = @{ '.mp3' = 'audio/mpeg'; '.wav' = 'audio/wav'; '.ogg' = 'audio/ogg'; '.m4a' = 'audio/mp4' }

function AudioManifest {
  $parts = New-Object System.Collections.Generic.List[string]
  if ([IO.Directory]::Exists($audio)) {
    foreach ($vdir in [IO.Directory]::GetDirectories($audio)) {
      $voice = [IO.Path]::GetFileName($vdir)
      foreach ($f in [IO.Directory]::GetFiles($vdir)) {
        $name = [IO.Path]::GetFileName($f)
        $ext = [IO.Path]::GetExtension($f).ToLower()
        $stem = [IO.Path]::GetFileNameWithoutExtension($f)
        if ($audioTypes.ContainsKey($ext) -and $stem -cmatch '^[0-9a-f]{16}$') { $parts.Add('"' + $stem + '":"' + $voice + '/' + $name + '"') }
      }
    }
  }
  return '{"count":' + $parts.Count + ',"clips":{' + ($parts -join ',') + '}}'
}

function Send($res, [int]$status, [byte[]]$bytes, [string]$ctype = 'application/json; charset=utf-8') {
  $res.StatusCode = $status
  $res.ContentType = $ctype
  $res.Headers.Add('Access-Control-Allow-Origin', '*')
  $res.Headers.Add('Cache-Control', 'no-cache')
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}
function SendText($res, [int]$status, [string]$text) {
  Send $res $status ([Text.Encoding]::UTF8.GetBytes($text))
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  Write-Host "[!] $Port 번 포트를 쓸 수 없어요. 이미 데이터 서버가 켜져 있는지 확인하세요."
  exit 1
}

Write-Host '===================================================='
Write-Host '  학습 데이터 서버 실행 중 (PowerShell)'
Write-Host "  API 주소: http://localhost:$Port$api/catalog"
Write-Host "  앱 미리보기: http://localhost:$Port/app/"
Write-Host '  끝내려면 이 창을 닫으세요.'
Write-Host '===================================================='

$id = '[a-z0-9-]+'
try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      if ($req.HttpMethod -eq 'OPTIONS') {
        $res.StatusCode = 204
        $res.Headers.Add('Access-Control-Allow-Origin', '*')
        $res.Headers.Add('Access-Control-Allow-Methods', 'GET, OPTIONS')
        $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type')
        continue
      }
      $path = $req.Url.AbsolutePath.TrimEnd('/')
      Write-Host "  GET $path"
      $file = $null
      # 앱 미리보기: 데이터 서버 주소로 앱 화면도 열 수 있게 (http://localhost:8100/app/)
      #  - 브라우저가 다른 포트로의 요청을 막는 환경(일부 내장 브라우저)에서 테스트할 때 사용
      if ($path -eq '/app' -or $path -like '/app/*') {
        $rel = $path.Substring(4).TrimStart('/'); if (-not $rel) { $rel = 'index.html' }
        $appDir = [IO.Path]::GetFullPath([IO.Path]::Combine($root, '..', 'app'))
        $af = [IO.Path]::GetFullPath([IO.Path]::Combine($appDir, $rel))
        if ($af.StartsWith($appDir) -and [IO.File]::Exists($af) -and $appTypes.ContainsKey([IO.Path]::GetExtension($af).ToLower())) {
          Send $res 200 ([IO.File]::ReadAllBytes($af)) $appTypes[[IO.Path]::GetExtension($af).ToLower()]
        } else { SendText $res 404 ('{"error":"not_found","path":"' + $path + '"}') }
        continue
      }
      if ($path -eq "$api/health") { SendText $res 200 '{"ok":true,"server":"StudyDataServer/0.2.3 (PowerShell)"}'; continue }
      elseif ($path -eq "$api/audio/manifest") { SendText $res 200 (AudioManifest); continue }
      elseif ($path -cmatch "^$api/audio/([a-z0-9_]+)/([0-9a-f]{16}\.(mp3|wav|ogg|m4a))$") {
        $af = [IO.Path]::Combine($audio, $Matches[1], $Matches[2])
        if ([IO.File]::Exists($af)) { Send $res 200 ([IO.File]::ReadAllBytes($af)) $audioTypes[[IO.Path]::GetExtension($af).ToLower()] }
        else { SendText $res 404 ('{"error":"not_found","path":"' + $path + '"}') }
        continue
      }
      elseif ($path -match "^$api/voices$") { $file = Join-Path $data 'voices.json' }
      elseif ($path -match "^$api/catalog$") { $file = Join-Path $data 'catalog.json' }
      elseif ($path -match "^$api/courses/($id)$") { $file = [IO.Path]::Combine($data, 'courses', $Matches[1], 'course.json') }
      elseif ($path -match "^$api/courses/($id)/units/($id)$") { $file = [IO.Path]::Combine($data, 'courses', $Matches[1], 'units', $Matches[2] + '.json') }

      if ($file -and [IO.File]::Exists($file)) {
        Send $res 200 ([IO.File]::ReadAllBytes($file))
      } else {
        SendText $res 404 ('{"error":"not_found","path":"' + $path + '"}')
      }
    } catch {
      Write-Host "  [!] 오류: $($_.Exception.Message)"
      try { $res.StatusCode = 500 } catch {}
    } finally {
      try { $res.OutputStream.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
