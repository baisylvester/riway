export async function limitedBytes(source: Request | Response, limit: number) {
  if (Number(source.headers.get("content-length") || 0) > limit)
    throw new Error("Payload too large");
  const reader = source.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Payload too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function limitedText(request: Request, limit: number) {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    await limitedBytes(request, limit),
  );
}
