# 자동 백업용 대시보드 로그인 정보를 이 PC에 저장 (처음 한 번, 비밀번호를 바꿨을 때 다시)
#   창이 뜨면 대시보드 로그인 이메일·비밀번호를 넣고 확인 → 문서\자동정리\백업로그인.xml
#   윈도우가 암호화해서 이 PC·이 윈도우 계정에서만 풀림 (파일을 다른 데 복사해도 못 씀)
$cfg = Join-Path ([Environment]::GetFolderPath('MyDocuments')) '자동정리'
New-Item -ItemType Directory -Force $cfg | Out-Null
$cred = Get-Credential -Message '대시보드 로그인 이메일과 비밀번호를 넣어 주세요 (자동 백업용)'
if (-not $cred) { Write-Host '취소했어요.'; exit 1 }
$cred | Export-Clixml (Join-Path $cfg '백업로그인.xml')
Write-Host '✅ 저장했어요. 이 창은 닫아도 돼요.'
