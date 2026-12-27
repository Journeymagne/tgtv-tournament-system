const { decodeDataUrl } = require("./data-url");
const { ValidationError } = require("../http/io");

// Browser canvas exports baseline JPEG. Check the frame and size before storing
// it, and serve only this fixed media type on the authenticated route.
function isScreenshot(bytes) {
  if (!bytes || bytes.length < 32 || bytes.length > 240 * 1024 ||
      bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i] !== 0xff) return false;
    const marker = bytes[i + 1], length = bytes.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > bytes.length - 2) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || length < 11 || bytes[i + 4] !== 8) return false;
      const height = bytes.readUInt16BE(i + 5), width = bytes.readUInt16BE(i + 7);
      if (!width || !height || Math.max(width, height) > 1920) return false;
      frame = true;
    }
    if (marker === 0xda) return frame && length >= 8 && i + 2 + length < bytes.length - 2;
    i += 2 + length;
  }
  return false;
}

function screenshots(values = []) {
  if (!Array.isArray(values) || values.length > 3) throw new ValidationError("Attach up to three screenshots");
  return values.map(value => {
    const file = typeof value === "string" && decodeDataUrl(value);
    if (file?.contentType !== "image/jpeg" || !isScreenshot(file.bytes)) {
      throw new ValidationError("Invalid screenshot. Attach a JPEG up to 1920 pixels and 240 KiB");
    }
    return file.bytes;
  });
}

module.exports = { screenshots };
