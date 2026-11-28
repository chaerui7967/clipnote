# Clipnote Host 설치 (현재 사용자만, 관리자 권한 필요 없음)
#   powershell -ExecutionPolicy Bypass -File host\install.ps1 -ExtensionId <확장 ID> [-Gpu]
# 확장 ID는 확장 설정 화면의 'Clipnote Host' 칸이나 chrome://extensions 에서 볼 수 있다.
param(
  [Parameter(Mandatory = $true)][string]$ExtensionId,
  [switch]$Gpu,
  [string]$Python = "python"
)
$ErrorActionPreference = "Stop"
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Join-Path $env:LOCALAPPDATA "Clipnote\host"
$app = Join-Path $root "app"
$venv = Join-Path $root "venv"
$name = "com.clipnote.host"

Write-Host "1/4 파일 복사: $app"
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item (Join-Path $src "*.py") $app -Force
Copy-Item (Join-Path $src "requirements.txt") $app -Force

Write-Host "2/4 Python 가상환경과 faster-whisper 설치 (처음엔 몇 분 걸립니다)"
if (-not (Test-Path (Join-Path $venv "Scripts\python.exe"))) { & $Python -m venv $venv }
$py = Join-Path $venv "Scripts\python.exe"
& $py -m pip install --upgrade pip --quiet
& $py -m pip install -r (Join-Path $app "requirements.txt") --quiet
if ($Gpu) {
  Write-Host "   그래픽카드(CUDA 12) 라이브러리 설치"
  & $py -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*" --quiet
}

Write-Host "3/4 실행 파일과 등록 정보 만들기"
$bat = Join-Path $root "clipnote-host.bat"
Set-Content -Path $bat -Encoding ascii -Value "@echo off`r`n`"%~dp0venv\Scripts\python.exe`" -u `"%~dp0app\clipnote_host.py`" %*"
$manifest = [ordered]@{
  name            = $name
  description     = "Clipnote local host (Whisper, CLI summaries)"
  path            = $bat
  type            = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifestPath = Join-Path $root "$name.json"
$json = $manifest | ConvertTo-Json
[System.IO.File]::WriteAllText($manifestPath, $json, (New-Object System.Text.UTF8Encoding $false))

Write-Host "4/4 크롬에 등록 (HKCU)"
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name "(Default)" -Value $manifestPath

Write-Host ""
Write-Host "설치 완료. 크롬 확장 설정에서 'Host 다시 연결'을 누르세요." -ForegroundColor Green
Write-Host "로그: $(Join-Path $root 'host.log')"
