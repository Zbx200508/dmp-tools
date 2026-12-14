const PROMO_PATTERNS = [
  /【[^】]*】/g,
  /立即付定丨/gi,
  /618抢购/gi,
  /现货/gi,
  /官方旗舰店/gi,
  /官方/gi,
  /旗舰店/gi,
];

function normalizeTitle(title) {
  let value = String(title || "").trim();
  for (const pattern of PROMO_PATTERNS) {
    value = value.replace(pattern, "");
  }
  return value.replace(/[|丨]/g, " ").replace(/\s+/g, " ").trim();
}

function detectBrand(value) {
  const lower = value.toLowerCase();
  if (lower.includes("swisse") || value.includes("斯维诗")) return "Swisse";
  if (value.includes("金凯撒")) return "金凯撒";
  if (lower.includes("ubras")) return "ubras";
  if (value.includes("蕉下")) return "蕉下";
  if (lower.includes("nike") || value.includes("耐克")) return "Nike";
  return "";
}

function detectCoreProduct(value) {
  if (value.includes("鱼油") && value.includes("胶囊")) return "鱼油胶囊";
  if (value.includes("深海鱼油")) return "深海鱼油";
  if (value.includes("鱼油")) return "鱼油";
  if (value.includes("防晒") && value.includes("衣")) return "防晒衣";
  if (value.includes("短裤")) return "短裤";
  if (value.includes("文胸")) return "文胸";
  return "";
}

export function sanitizeName(value) {
  return String(value || "")
    .replace(/\s+/g, "_")
    .replace(/[^0-9A-Za-z\u4e00-\u9fa5_()]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function shortenProductName(productName, itemId) {
  const normalized = normalizeTitle(productName);
  const brand = detectBrand(normalized);
  const core = detectCoreProduct(normalized);

  let candidate = "";
  if (brand && core) {
    candidate = `${brand}_${core}`;
  } else if (core) {
    candidate = core;
  } else if (brand) {
    candidate = brand;
  } else {
    candidate = sanitizeName(normalized).slice(0, 24);
  }

  const cleaned = sanitizeName(candidate);
  return cleaned || String(itemId || "").trim();
}
