# Clipnote Host 설치 (현재 사용자만, 관리자 권한 필요 없음)
#
# 보통은 확장 설정의 'Host 설치 파일 받기'로 받은 .bat 을 더블클릭하면 이 스크립트가 실행된다.
# 개발자: powershell -ExecutionPolicy Bypass -File host\install.ps1 -ExtensionId <확장 ID>
#
# - Python이 없어도 된다: uv(파이썬 관리 도구)로 전용 Python을 받아 쓴다.
# - NVIDIA 그래픽카드가 있으면 CUDA 라이브러리를 자동으로 설치한다 (-NoGpu 로 끄기).
# - 확장 ID는 여러 번 설치하면 누적된다 (개발용 + 스토어용을 같이 허용).
param(
  [string]$ExtensionId = "",
  [string]$Ref = "master",
  [switch]$Gpu,
  [switch]$NoGpu,
  [switch]$Repair  # 이미 설치돼 있어도 Python 라이브러리를 다시 설치
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = "chaerui7967/clipnote"
$Name = "com.clipnote.host"
$Files = @("clipnote_host.py", "whisper_engine.py", "cli_runner.py", "updater.py", "requirements.txt")
$Root = Join-Path $env:LOCALAPPDATA "Clipnote\host"
$App = Join-Path $Root "app"
$Venv = Join-Path $Root "venv"
$Py = Join-Path $Venv "Scripts\python.exe"

function Step($n, $msg) { Write-Host "[$n/5] $msg" -ForegroundColor Cyan }

try {
  $ids = @($ExtensionId -split "[,\s]+" | Where-Object { $_ -match "^[a-p]{32}$" })
  $manifestPath = Join-Path $Root "$Name.json"
  $origins = @()
  if (Test-Path $manifestPath) {
    $origins = @((Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).allowed_origins)
  }
  foreach ($id in $ids) { $origins += "chrome-extension://$id/" }
  $origins = @($origins | Where-Object { $_ } | Select-Object -Unique)
  if ($origins.Count -eq 0) { throw "확장 ID가 없습니다. 확장 설정 화면의 'Host 설치 파일 받기'로 받은 파일을 실행해 주세요." }

  # 1) 파일
  New-Item -ItemType Directory -Force $App | Out-Null
  $local = if ($PSScriptRoot) { $PSScriptRoot } else { "" }
  if ($local -and (Test-Path (Join-Path $local "clipnote_host.py"))) {
    Step 1 "Host 파일 복사: $App"
    foreach ($f in $Files) { Copy-Item (Join-Path $local $f) $App -Force }
  } else {
    Step 1 "Host 파일 내려받기 ($Repo@$Ref)"
    foreach ($f in $Files) {
      Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$Repo/$Ref/host/$f" -OutFile (Join-Path $App $f)
    }
  }

  # 이미 설치된 PC: Python·라이브러리는 그대로 두고 파일 갱신과 확장 등록만 한다 (몇 초)
  $installed = $false
  if ((Test-Path $Py) -and -not $Repair) {
    & $Py -c "import faster_whisper" 2>$null
    $installed = ($LASTEXITCODE -eq 0)
  }

  if ($installed) {
    Step 2 "Python 환경: 이미 설치됨, 건너뜀 (다시 설치하려면 -Repair)"
    Step 3 "그래픽카드 라이브러리: 이미 설치됨, 건너뜀"
  } else {
  # 2) Python 환경 (uv 사용, 없으면 설치)
  Step 2 "Python 환경 준비 (처음엔 몇 분 걸립니다)"
  $uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
  if (-not $uv) { $uv = Join-Path $env:USERPROFILE ".local\bin\uv.exe" }
  if (-not (Test-Path $uv)) {
    Write-Host "    uv 설치 (https://astral.sh/uv)"
    $env:UV_NO_MODIFY_PATH = "1"
    Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
    $uv = Join-Path $env:USERPROFILE ".local\bin\uv.exe"
  }
  if (-not (Test-Path $Py)) { & $uv venv --python 3.12 $Venv; if ($LASTEXITCODE) { throw "Python 환경을 만들지 못했습니다." } }
  & $uv pip install --python $Py -r (Join-Path $App "requirements.txt")
  if ($LASTEXITCODE) { throw "faster-whisper 설치에 실패했습니다." }

  # 3) 그래픽카드
  $hasNvidia = (Get-Command nvidia-smi -ErrorAction SilentlyContinue) -or (Test-Path "$env:WINDIR\System32\nvidia-smi.exe")
  if (($hasNvidia -or $Gpu) -and -not $NoGpu) {
    Step 3 "NVIDIA 그래픽카드 발견: CUDA 라이브러리 설치 (약 1GB)"
    & $uv pip install --python $Py nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
    if ($LASTEXITCODE) { Write-Warning "CUDA 라이브러리 설치 실패. CPU로 동작합니다." }
  } else {
    Step 3 "NVIDIA 그래픽카드 없음: CPU로 받아쓰기 (small 모델 추천)"
  }
  }

  # 4) 실행 파일과 등록 정보
  Step 4 "실행 파일과 등록 정보 만들기"
  $bat = Join-Path $Root "clipnote-host.bat"
  Set-Content -Path $bat -Encoding ascii -Value "@echo off`r`n`"%~dp0venv\Scripts\python.exe`" -u `"%~dp0app\clipnote_host.py`" %*"
  $manifest = [ordered]@{
    name            = $Name
    description     = "Clipnote local host (Whisper, CLI summaries)"
    path            = $bat
    type            = "stdio"
    allowed_origins = $origins
  }
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))

  # 5) 크롬에 등록
  Step 5 "크롬에 등록"
  $key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$Name"
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name "(Default)" -Value $manifestPath

  Write-Host ""
  Write-Host "설치 완료! 크롬 확장 설정의 Clipnote Host 칸에서 '다시 연결'을 누르세요." -ForegroundColor Green
  Write-Host "허용된 확장: $($origins -join ', ')"
  Write-Host "설치 위치: $Root  (제거: 같은 폴더의 uninstall 안내 참고)"
} catch {
  Write-Host ""
  Write-Host "설치 실패: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "인터넷 연결을 확인하고 다시 실행해 주세요. 계속 안 되면 이 창 내용을 캡처해 문의해 주세요."
  exit 1
}
