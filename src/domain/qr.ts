import QRCode from "qrcode";

/**
 * CHK-7: a QR code made on the server, as one SVG path of its dark
 * modules on a grid of `size`, with the standard quiet zone of 4.
 */
export function qrPath(text: string): { size: number; path: string } {
  const code = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = code.modules.size;
  let path = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.modules.data[y * n + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { size: n + 8, path };
}
