// A static installation can run without the optional loopback service.
self.onmessage = async ({ data: base }: MessageEvent<string>) => {
  let available = false;
  try {
    const response = await fetch(base + '/api/health', { signal: AbortSignal.timeout(1800) });
    available = response.ok && (await response.json()).service === '@arena/server';
  } catch { /* The bundled replay is available offline. */ }
  self.postMessage(available);
};
