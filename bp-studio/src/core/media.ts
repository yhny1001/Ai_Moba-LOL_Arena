// Site assets keep their public URLs. A local file is streamed by the loopback service.
export function mediaUrl(src: string) {
  if (!src || /^https?:\/\//i.test(src) || /^\/(?:assets|cdragon|media)\//.test(src)) return src;
  return '/api/local-media?path=' + encodeURIComponent(src);
}
