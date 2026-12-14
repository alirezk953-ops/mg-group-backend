/** ضغط بسيط للصور قبل دخولها طابور المزامنة أو الإرسال للسيرفر. */
export async function imageFileToCompressedDataUrl(
  file: File,
  maxDimension = 1280,
  quality = 0.72
): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("الملف المختار ليس صورة");
  if (file.size > 5 * 1024 * 1024) throw new Error("الصورة أكبر من 5MB");

  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
    reader.readAsDataURL(file);
  });

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("تعذّر فتح الصورة"));
    el.src = raw;
  });

  const longest = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height);
  if (longest <= maxDimension && raw.length <= 900_000) return raw;

  const scale = longest > maxDimension ? maxDimension / longest : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return raw;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}
