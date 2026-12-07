# CX 대시보드 자동 백업 (2026-12-07) — 작업 스케줄러 'CX 대시보드 자동 백업'이 매주 수요일 12:40 실행 (PC가 꺼져 있었으면 켜질 때)
#   1) backup.mjs로 임시 폴더에 DB 원본 CSV + 사진 받기  2) zip으로 묶어 구글 드라이브 '내 드라이브\CX대시보드 백업'에 저장
#   3) 최근 6개만 남기고 옛 zip은 지움(드라이브 휴지통으로)  4) 대시보드 '마지막 백업' 날짜를 오늘로
# 로그인 정보 = 문서\자동정리\백업로그인.xml (save-login.ps1로 만든 것, 이 PC·이 윈도우 계정에서만 풀림)
# 기록 = 문서\자동정리\백업기록.txt
$ErrorActionPreference = 'Stop'
$home_ = [Environment]::GetFolderPath('MyDocuments')
$cfg   = Join-Path $home_ '자동정리'
$log   = Join-Path $cfg '백업기록.txt'
$dest  = 'G:\내 드라이브\CX대시보드 백업'
$keep  = 6
$stamp = Get-Date -Format 'yyyy-MM-dd'
$work  = Join-Path $env:TEMP "cx_backup_$stamp"
$zipTmp = Join-Path $env:TEMP "CX자동백업_$stamp.zip"
function Write-Log($s) { Add-Content -Path $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $s) -Encoding UTF8 }

try {
  New-Item -ItemType Directory -Force $cfg | Out-Null
  Write-Log '── 자동 백업 시작'
  # 구글 드라이브가 아직 안 붙었으면 최대 5분 기다림 (PC 켜자마자 실행될 때)
  for ($i = 0; -not (Test-Path 'G:\내 드라이브') -and $i -lt 30; $i++) { Start-Sleep -Seconds 10 }
  if (-not (Test-Path 'G:\내 드라이브')) { throw '구글 드라이브(G:)가 없어요 — Google Drive 로그인 확인' }

  $cred = Import-Clixml (Join-Path $cfg '백업로그인.xml')
  $env:SB_EMAIL = $cred.UserName
  $env:SB_PASSWORD = $cred.GetNetworkCredential().Password
  $env:CX_LOG = $log

  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  & node (Join-Path $PSScriptRoot 'backup.mjs') $work | Out-Null
  if ($LASTEXITCODE -ne 0) { throw '받기 실패 (위 줄 참고)' }

  Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
  if (Test-Path $zipTmp) { Remove-Item $zipTmp -Force }
  # 사진은 이미 압축된 파일이라 빠르게(Fastest), 한글 파일 이름이 안 깨지게 UTF-8
  # 폴더 구분은 '/'로 (PowerShell 5.1 CreateFromDirectory는 '\'로 넣어서 다른 프로그램에서 폴더가 깨짐)
  $zs = [IO.File]::Open($zipTmp, 'CreateNew')
  $za = New-Object IO.Compression.ZipArchive($zs, [IO.Compression.ZipArchiveMode]::Create, $false, [Text.Encoding]::UTF8)
  try {
    Get-ChildItem $work -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($work.Length + 1).Replace('\', '/')
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($za, $_.FullName, $rel, [IO.Compression.CompressionLevel]::Fastest)
    }
  } finally { $za.Dispose(); $zs.Dispose() }
  New-Item -ItemType Directory -Force $dest | Out-Null
  Copy-Item $zipTmp (Join-Path $dest (Split-Path $zipTmp -Leaf)) -Force
  Write-Log ("저장: {0}\{1} ({2:N1}MB)" -f $dest, (Split-Path $zipTmp -Leaf), ((Get-Item $zipTmp).Length / 1MB))

  Get-ChildItem $dest -Filter 'CX자동백업_*.zip' | Sort-Object Name -Descending | Select-Object -Skip $keep | ForEach-Object {
    Remove-Item $_.FullName -Force; Write-Log "옛 백업 지움: $($_.Name)"
  }

  & node (Join-Path $PSScriptRoot 'backup.mjs') mark | Out-Null
  if ($LASTEXITCODE -ne 0) { throw '마지막 백업 날짜 기록 실패' }
  Write-Log '✅ 자동 백업 끝'
} catch {
  Write-Log "❌ 실패: $($_.Exception.Message)"
  exit 1
} finally {
  $env:SB_PASSWORD = $null
  if (Test-Path $work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
  if (Test-Path $zipTmp) { Remove-Item $zipTmp -Force -ErrorAction SilentlyContinue }
}
