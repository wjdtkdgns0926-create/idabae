# =========================================================
#  음성 파일 만들기 (Azure 음성 서비스 · 공식 REST API)
#  대사목록.json 의 대사를 배역별 음성으로 읽어
#  ..\data\audio\<배역>\<파일>.mp3 로 저장합니다.
#  이미 있는 파일은 건너뛰므로, 대사를 고치거나 추가한 뒤 다시 실행하면 바뀐 것만 만듭니다.
#
#  실행:  음성파일_만들기.bat            (처음 한 번은 지역·키를 물어봄)
#         음성파일_만들기.bat -Force     (전부 다시 만들기)
#         음성파일_만들기.bat -Role child -Force   (한 배역만 다시)
#         목소리_미리듣기.bat           (쓸 수 있는 한국어 음성을 모두 샘플로 만들기)
# =========================================================
param(
  [switch]$Force,
  [string]$Role = '',
  [switch]$Preview,
  [switch]$ResetKey,
  [string]$Endpoint = ''      # 테스트용: 기본은 https://<지역>.tts.speech.microsoft.com
)
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)
function ReadJson($p) { [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8) | ConvertFrom-Json }
function Say($t) { Write-Host $t }

Say '===================================================='
Say '  음성 파일 만들기 (Azure 한국어 신경망 음성)'
Say '===================================================='

# ── 1) 지역·키 ─────────────────────────────────────
$keyFile = Join-Path $here '음성키.txt'
$region = $env:AZURE_SPEECH_REGION; $key = $env:AZURE_SPEECH_KEY
if ($ResetKey -and (Test-Path $keyFile)) { Remove-Item $keyFile }
if ((-not $key) -and (Test-Path $keyFile)) {
  $kv = [IO.File]::ReadAllLines($keyFile, [Text.Encoding]::UTF8) | Where-Object { $_ -and -not $_.StartsWith('#') }
  if ($kv.Count -ge 2) { $region = $kv[0].Trim(); $key = $kv[1].Trim() }
}
if (-not $key) {
  Say ''
  Say 'Azure Portal > 음성 서비스(Speech) 리소스 > [키 및 엔드포인트] 에 있는 값을 넣어 주세요.'
  $region = (Read-Host '  지역(Location/Region, 예: koreacentral)').Trim()
  $key = (Read-Host '  키(KEY 1)').Trim()
  if (-not $region -or -not $key) { Say '[!] 지역과 키가 필요해요.'; exit 1 }
  [IO.File]::WriteAllText($keyFile, "# Azure 음성 키 — 다른 사람에게 보내거나 인터넷에 올리지 마세요.`r`n$region`r`n$key`r`n", $utf8)
  Say "  → 이 PC의 음성키.txt 에 저장했어요. (다음부터는 묻지 않음, 바꾸려면 -ResetKey)"
}
if (-not $Endpoint) { $Endpoint = "https://$region.tts.speech.microsoft.com" }
$hdr = @{ 'Ocp-Apim-Subscription-Key' = $key }

# ── 2) 이 지역에서 쓸 수 있는 한국어 음성 확인 ──────────
try {
  $list = Invoke-RestMethod -Uri "$Endpoint/cognitiveservices/voices/list" -Headers $hdr -UseBasicParsing
} catch {
  $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
  if ($code -eq 401) { Say '[!] 키나 지역이 맞지 않아요 (401). 음성파일_만들기.bat -ResetKey 로 다시 넣어 주세요.' }
  else { Say "[!] Azure 음성 서비스에 연결하지 못했어요. 인터넷 연결을 확인해 주세요. ($($_.Exception.Message))" }
  exit 1
}
$korean = @($list | Where-Object { $_.Locale -eq 'ko-KR' })
$available = @{}; foreach ($v in $korean) { $available[$v.ShortName] = $v }
Say "  이 지역의 한국어 음성: $($korean.Count)개"
if ($korean.Count -eq 0) { Say '[!] 이 지역에는 한국어 음성이 없어요. koreacentral 이나 eastus 같은 다른 지역을 써 주세요.'; exit 1 }

$cfg = ReadJson (Join-Path $here '음성설정.json')
$fmt = $cfg.outputFormat

function Esc([string]$t) { [Security.SecurityElement]::Escape($t) }
function Synth([string]$voice, [string]$text, [string]$rate, [string]$pitch, [string]$out) {
  if (-not $rate) { $rate = '+0%' }; if (-not $pitch) { $pitch = '+0%' }
  $ssml = "<speak version=`"1.0`" xmlns=`"http://www.w3.org/2001/10/synthesis`" xml:lang=`"ko-KR`"><voice name=`"$voice`"><prosody rate=`"$rate`" pitch=`"$pitch`">$(Esc $text)</prosody></voice></speak>"
  $body = [Text.Encoding]::UTF8.GetBytes($ssml)
  $h = @{ 'Ocp-Apim-Subscription-Key' = $key; 'X-Microsoft-OutputFormat' = $fmt }
  $tmp = "$out.part"
  for ($try = 1; $try -le 6; $try++) {
    try {
      Invoke-WebRequest -Uri "$Endpoint/cognitiveservices/v1" -Method Post -Headers $h -ContentType 'application/ssml+xml' `
        -UserAgent 'StudyApp-VoiceMaker' -Body $body -OutFile $tmp -UseBasicParsing | Out-Null
      if ((Get-Item $tmp).Length -lt 500) { throw '음성 데이터가 너무 작아요' }
      Move-Item -Force $tmp $out
      return $true
    } catch {
      $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
      if (Test-Path $tmp) { Remove-Item $tmp -ErrorAction SilentlyContinue }
      if ($code -eq 429 -or $code -ge 500 -or $code -eq 0) { Start-Sleep -Seconds ([Math]::Min(30, 3 * $try)); continue }
      Say "      [!] 실패 ($code): $($_.Exception.Message)"
      return $false
    }
  }
  return $false
}

# ── 미리 듣기 모드 ───────────────────────────────────
if ($Preview) {
  $pdir = Join-Path $here '미리듣기'
  New-Item -ItemType Directory -Force -Path $pdir | Out-Null
  $sample = '안녕하세요. 오늘은 비밀번호를 안전하게 관리하는 방법을 함께 알아볼게요.'
  foreach ($v in $korean) {
    $name = $v.ShortName
    $g = if ($v.Gender -eq 'Female') { '여' } else { '남' }
    $file = Join-Path $pdir "$name ($g).mp3"
    Say "  ▶ $name ($g)"
    Synth $name $sample '+0%' '+0%' $file | Out-Null
    Start-Sleep -Milliseconds 300
  }
  Say ''
  Say "끝! server\voice\미리듣기 폴더에서 들어 보고, 마음에 드는 음성을 음성설정.json 에 적으세요."
  try { Start-Process explorer.exe $pdir } catch {}
  exit 0
}

# ── 3) 배역 → 음성 정하기 (가능하면 배역마다 다른 음성) ───
$assigned = @{}; $taken = @{}
foreach ($p in $cfg.roles.PSObject.Properties) {
  $r = $p.Value
  $cands = @($r.voice) + @($r.fallback) | Where-Object { $_ -and $available.ContainsKey($_) }
  $pick = $cands | Where-Object { -not $taken.ContainsKey($_) } | Select-Object -First 1
  if (-not $pick) { $pick = $cands | Select-Object -First 1 }
  if (-not $pick) { $pick = $korean[0].ShortName }
  $taken[$pick] = $true
  $assigned[$p.Name] = @{ voice = $pick; rate = $r.rate; pitch = $r.pitch }
  $mark = if ($pick -ne $r.voice) { "  (원래 $($r.voice) → 대신 사용)" } else { '' }
  Say ("  {0,-9} → {1}{2}" -f $p.Name, $pick, $mark)
}

# ── 4) 대사 만들기 ──────────────────────────────────
$dlg = ReadJson (Join-Path $here '대사목록.json')
$audioRoot = Join-Path (Split-Path -Parent $here) 'data\audio'
$made = 0; $skipped = 0; $failed = 0; $chars = 0
$lines = @($dlg.lines)
if ($Role) { $lines = @($lines | Where-Object { $_.voice -eq $Role }) }
Say ''
Say "대사 $($lines.Count)줄을 확인합니다…"
$n = 0
foreach ($ln in $lines) {
  $n++
  $dir = Join-Path $audioRoot $ln.voice
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $out = Join-Path $dir "$($ln.clip).mp3"
  if ((Test-Path $out) -and -not $Force) { $skipped++; continue }
  $a = $assigned[$ln.voice]
  if (-not $a) { Say "  [!] 음성설정.json 에 '$($ln.voice)' 배역이 없어요. 건너뜀"; $failed++; continue }
  $short = if ($ln.text.Length -gt 28) { $ln.text.Substring(0, 28) + '…' } else { $ln.text }
  Say ("  [{0}/{1}] {2}: {3}" -f $n, $lines.Count, $ln.voice, $short)
  if (Synth $a.voice $ln.text $a.rate $a.pitch $out) { $made++; $chars += $ln.text.Length } else { $failed++ }
  Start-Sleep -Milliseconds 250
}
Say ''
Say '===================================================='
Say "  새로 만듦 $made · 이미 있어서 건너뜀 $skipped · 실패 $failed"
Say "  이번에 쓴 글자 수: 약 $chars 자 (무료 등급은 한 달 50만 자)"
Say '  앱에서 쉬어 가는 레슨을 다시 열면 바로 적용돼요.'
Say '===================================================='
if ($failed -gt 0) { exit 2 }
