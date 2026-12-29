import { zipSync, type Zippable } from 'fflate';

// The buffers belong to this one export. Hand the final archive back without
// leaving an extra copy in either thread.
self.onmessage = ({ data }: MessageEvent<{ files: Record<string, Uint8Array>; limit: number }>) => {
  // JPEG, WebP and PNG are already compressed. Avoid recompressing every
  // photo unless doing so could bring a large archive under the import limit.
  const entries: Zippable = {};
  for (const [name, bytes] of Object.entries(data.files)) {
    entries[name] = name === 'manifest.json' ? bytes : [bytes, { level: 0 }];
  }
  let bytes = zipSync(entries, { level: 6 });
  if (bytes.byteLength > data.limit) bytes = zipSync(data.files, { level: 6 });
  self.postMessage(bytes, { transfer: [bytes.buffer] });
};
