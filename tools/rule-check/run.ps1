# 규칙 검사 실행 (2026-12-23) — 집계 규칙이 나도 모르게 바뀌지 않았는지, 가짜 값으로 지금 src 코드를 확인
#   실행 한 줄 (저장소 폴더에서):  powershell -ExecutionPolicy Bypass -File tools\rule-check\run.ps1
#   하는 일: 이 PC에서만 보이는 임시 주소로 저장소를 잠깐 띄움 → 브라우저에 검사 페이지를 엶 → 결과를 받아 여기에 통과/실패를 찍고 끝남
#   -Headless = 브라우저 창을 띄우지 않고(엣지 숨김 실행) 결과만 받기 · 끝 코드 0 = 통과, 1 = 실패, 2 = 검사를 못 돌림
#   진짜 DB에는 가지 않음 (가짜 Supabase) · 인터넷은 필요 (앱과 같은 React·Babel·xlsx를 CDN에서 읽음)
param([switch]$Headless, [int]$Port = 8790, [int]$TimeoutSec = 120)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path.TrimEnd('\')

$listener = $null
foreach ($p in $Port..($Port + 9)) {
  try { $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://localhost:$p/"); $l.Start(); $listener = $l; $Port = $p; break } catch { }
}
if (-not $listener) { Write-Host "[실행 실패] $Port~$($Port + 9) 포트를 열 수 없어요." -ForegroundColor Red; exit 2 }
$url = "http://localhost:$Port/tools/rule-check/"

$browser = $null; $profileDir = $null
if ($Headless) {
  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $edge) { Write-Host '[실행 실패] 엣지·크롬을 찾지 못했어요. -Headless 없이 실행해 주세요.' -ForegroundColor Red; $listener.Stop(); exit 2 }
  $profileDir = Join-Path $env:TEMP "rule-check-$PID"
  $browser = Start-Process -FilePath $edge -ArgumentList '--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=`"$profileDir`"", $url -PassThru
} else {
  Start-Process $url
}
Write-Host "규칙 검사 중... ($url)"

$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'application/javascript; charset=utf-8'; '.jsx' = 'text/plain; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8' }
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$result = $null
try {
  while (-not $result) {
    $task = $listener.GetContextAsync()
    while (-not $task.Wait(500)) { if ((Get-Date) -ge $deadline) { break } }
    if (-not $task.IsCompleted) { break }
    $c = $task.Result
    try {
      $path = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath)
      if ($c.Request.HttpMethod -eq 'POST' -and $path -eq '/__result') {
        $reader = New-Object System.IO.StreamReader($c.Request.InputStream, [System.Text.Encoding]::UTF8)
        $result = $reader.ReadToEnd() | ConvertFrom-Json
        $c.Response.StatusCode = 204
      } else {
        if ($path.EndsWith('/')) { $path += 'index.html' }
        $file = [System.IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
        # 저장소 폴더 안의 파일만 · .git·.claude 같은 숨김 폴더는 안 줌
        if ($file.StartsWith($root + '\') -and $file -notmatch '\\\.[^\\]+(\\|$)' -and (Test-Path $file -PathType Leaf)) {
          $bytes = [System.IO.File]::ReadAllBytes($file)
          $ct = $types[[System.IO.Path]::GetExtension($file).ToLower()]
          if ($ct) { $c.Response.ContentType = $ct }
          $c.Response.Headers.Add('Cache-Control', 'no-store')
          $c.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else { $c.Response.StatusCode = 404 }
      }
    } finally { $c.Response.Close() }
  }
} finally {
  $listener.Stop()
  if ($browser) { try { Stop-Process -Id $browser.Id -Force -ErrorAction Stop } catch { } }
  if ($profileDir -and (Test-Path $profileDir)) { Start-Sleep -Milliseconds 800; try { Remove-Item $profileDir -Recurse -Force -ErrorAction Stop } catch { } }
}

if (-not $result) { Write-Host "[실행 실패] $TimeoutSec초 안에 결과를 받지 못했어요 (브라우저가 안 열렸거나 인터넷이 끊겼을 수 있어요)." -ForegroundColor Red; exit 2 }
Write-Host ''
foreach ($f in $result.fail) {
  Write-Host "[실패] $($f.group)" -ForegroundColor Red
  Write-Host "       $($f.name)"
  Write-Host "       넣은 값: $($f.input)"
  Write-Host "       기대: $($f.expected)"
  Write-Host "       실제: $($f.actual)"
}
foreach ($k in $result.known) { Write-Host "[알려진 문제 · 아직 안 고침] $($k.name)" -ForegroundColor Yellow }
if ($result.tz -ne 9) { Write-Host "[주의] 이 PC 시간대가 한국 시간이 아니에요 (UTC+$($result.tz)). 날짜 규칙은 한국 시간 PC에서 확인해 주세요." -ForegroundColor Yellow }
Write-Host ''
if ($result.ok) { Write-Host "[통과] 규칙 검사 $($result.pass)개 모두 통과 (규칙 묶음 $($result.groups)개 · src 파일 $($result.files)개)" -ForegroundColor Green; exit 0 }
Write-Host "[실패] 규칙 검사 $(@($result.fail).Count)개 실패 · 통과 $($result.pass)개 → 일부러 바꾼 규칙이면 숫자 규칙 매뉴얼부터, 그다음 tools\rule-check\checks.js 기대 값" -ForegroundColor Red
exit 1
