# Clipnote Host 제거. 받아 둔 Whisper 모델도 같이 지운다.
$ErrorActionPreference = "SilentlyContinue"
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.clipnote.host"
Remove-Item -Path $key -Recurse -Force
$root = Join-Path $env:LOCALAPPDATA "Clipnote\host"
Remove-Item -Path $root -Recurse -Force
Write-Host "Clipnote Host를 제거했습니다."
