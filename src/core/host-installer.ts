/**
 * Host 설치 파일(.bat) 만들기.
 * 크롬 확장은 PC에 프로그램을 직접 설치할 수 없어서, 사용자가 한 번 더블클릭할 설치 파일을 만들어 준다.
 * 이 확장의 ID를 넣어 두므로 사용자가 ID를 입력할 필요가 없다.
 * 실제 설치 내용은 GitHub 저장소의 host/install.ps1 이다 (누구나 열어 볼 수 있음).
 */
export const HOST_REPO = 'chaerui7967/clipnote';
/** 설치 스크립트를 받을 브랜치/태그 */
export const HOST_REF = 'master';

export function hostInstallerBat(extensionId: string): string {
  const url = `https://raw.githubusercontent.com/${HOST_REPO}/${HOST_REF}/host/install.ps1`;
  const ps = [
    "$ErrorActionPreference='Stop'",
    "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12",
    `$s=(Invoke-WebRequest -UseBasicParsing '${url}').Content`,
    '$s=$s.TrimStart([char]0xFEFF)',
    `& ([scriptblock]::Create($s)) -ExtensionId '${extensionId}' -Ref '${HOST_REF}'`,
  ].join('; ');
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title Clipnote Host 설치',
    'echo Clipnote Host 설치를 시작합니다. (관리자 권한 필요 없음)',
    `echo 설치 내용: https://github.com/${HOST_REPO}/blob/${HOST_REF}/host/install.ps1`,
    'echo.',
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "${ps.replace(/"/g, '\\"')}"`,
    'echo.',
    'pause',
    '',
  ].join('\r\n');
}

export function hostUninstallerBat(): string {
  return [
    '@echo off',
    'chcp 65001 >nul',
    'echo Clipnote Host와 받은 모델을 지웁니다.',
    'reg delete "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.clipnote.host" /f >nul 2>&1',
    'rmdir /s /q "%LOCALAPPDATA%\\Clipnote\\host"',
    'echo 완료. (다른 폴더로 옮긴 모델은 그 폴더를 직접 지워 주세요)',
    'pause',
    '',
  ].join('\r\n');
}

/** .bat 파일을 다운로드 폴더에 저장한다 */
export async function downloadBat(content: string, filename: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
  try {
    await chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'overwrite' });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** 파일 없이 설치: PowerShell(Windows 터미널)에 붙여 넣는 한 줄 명령 */
export function hostInstallCommand(extensionId: string): string {
  const url = `https://raw.githubusercontent.com/${HOST_REPO}/${HOST_REF}/host/install.ps1`;
  return `powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm '${url}').TrimStart([char]0xFEFF))) -ExtensionId '${extensionId}' -Ref '${HOST_REF}'"`;
}
