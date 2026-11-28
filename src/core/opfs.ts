/** OPFS: /recordings/{id}/video.webm */

async function recordingDir(id: string, create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const recs = await root.getDirectoryHandle('recordings', { create });
  return recs.getDirectoryHandle(id, { create });
}

export async function openVideoWriter(id: string): Promise<FileSystemWritableFileStream> {
  const dir = await recordingDir(id, true);
  const file = await dir.getFileHandle('video.webm', { create: true });
  return file.createWritable();
}

export async function readVideo(id: string): Promise<File> {
  const dir = await recordingDir(id, false);
  const file = await dir.getFileHandle('video.webm');
  return file.getFile();
}

export async function replaceVideo(id: string, blob: Blob): Promise<void> {
  const dir = await recordingDir(id, true);
  const file = await dir.getFileHandle('video.webm', { create: true });
  const w = await file.createWritable();
  await w.write(blob);
  await w.close();
}

export async function deleteVideo(id: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  try {
    const recs = await root.getDirectoryHandle('recordings');
    await recs.removeEntry(id, { recursive: true });
  } catch {
    // 이미 없음
  }
}
