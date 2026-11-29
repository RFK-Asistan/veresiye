export const MAIN_OFFLINE_TITLE = "ANA MAKİNEYE BAĞLANTI YOK";
export const MAIN_OFFLINE_BODY = "Veresiye işlemleri şu anda yapılamıyor. Ana makinenin açılmasını bekleyin.";

export function connectionPlan({ sheet, modal }) {
  if (sheet || modal) return "keep-form";
  return "reload";
}

export function backTarget(view) {
  if (view === "ekstre") return "liste";
  return "";
}

export function formHasDraft(fields) {
  return (fields || []).some((field) => {
    if (!field || field.draft === "ignore") return false;
    if (field.kind === "check") return Boolean(field.checked) !== Boolean(field.defaultChecked);
    return String(field.value ?? "") !== String(field.defaultValue ?? "");
  });
}

export function enterAction({ modal, tag, enter, view, sheet, searchId }) {
  if (tag === "TEXTAREA") return "newline";
  if (modal === "customers") return "pick-customer";
  if (modal === "patient") return "save-patient";
  if (modal === "edit-patient") return "save-edit-patient";
  if (modal === "member") return "save-member";
  if (modal === "edit") return "continue-edit";
  if (modal === "templates" && searchId === "custom-title") return "use-custom-title";
  if (modal === "own-password") return "save-password";
  if (modal === "action-password") return "save-action-password";
  if (modal === "reset-password") return "save-reset";
  if (modal === "password" || modal === "reason") return "submit-gate";
  if (modal === "reminders" && searchId !== "vade-gizle") return "vade-goruldu";
  if (modal) return "none";
  if (searchId === "ledger-search" || searchId === "home-search" || searchId === "hasta-search" || searchId === "picker-q") return "search";
  if (enter === "save" && view === "ekstre" && sheet === "veresiye") return "save-veresiye";
  if (enter === "pay" && view === "ekstre" && sheet === "tahsilat") return "save-tahsilat";
  return "none";
}

export const REASONS = [
  { code: "yanlis_bilgi", label: "Yanlış bilgi girişi" },
  { code: "yanlis_hasta", label: "Yanlış hasta seçimi" },
  { code: "mukerrer", label: "Mükerrer kayıt" },
  { code: "tutar_hatasi", label: "Tutar hatası" },
  { code: "diger", label: "Diğer" },
];

export const RELATIONS = ["Eş", "Anne", "Baba", "Çocuk", "Diğer"];

export const VERESIYE_TITLES = [
  "Reçete katılımı",
  "Muayene ücreti",
  "İtriyat",
  "Gıda takviyesi",
  "OTC",
  "Dermokozmetik",
  "Diğer",
];

export function relationText(choice, custom = "") {
  const picked = RELATIONS.find((item) => fold(item) === fold(choice));
  if (picked && picked !== "Diğer") return picked;
  const text = patientNote(picked === "Diğer" ? custom : (custom || choice));
  if (!text || fold(text) === "diger") return "";
  return text;
}

export function veresiyeTitle(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (fold(text) === "otc") return "OTC";
  const preset = VERESIYE_TITLES.find((item) => item !== "Diğer" && item !== "OTC" && fold(item) === fold(text));
  if (preset) return preset;
  return patientNote(text);
}

const MAX_KURUS = 1_000_000_000 * 100;

export function reasonLabel(code) {
  return REASONS.find((item) => item.code === code)?.label || "";
}

export function personName(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLocaleLowerCase("tr-TR");
      return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
    })
    .join(" ");
}

export function patientIdentity(customer) {
  const storedGiven = String(customer?.givenName || "").trim();
  const storedSurname = String(customer?.surname || "").trim();
  if (storedGiven || storedSurname) return { givenName: storedGiven, surname: storedSurname };
  const parts = String(customer?.name || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (parts.length >= 2) return { givenName: parts.slice(0, -1).join(" "), surname: parts[parts.length - 1] };
  return { givenName: parts[0] || "", surname: "" };
}

export function patientNote(value) {
  const text = String(value || "").trim().toLocaleLowerCase("tr-TR");
  if (!text) return "";
  return text.charAt(0).toLocaleUpperCase("tr-TR") + text.slice(1);
}

export function relativeLabel(memberName, ownerName, relation) {
  const name = String(memberName || "").trim();
  const owner = String(ownerName || "").trim();
  const link = String(relation || "").trim();
  if (!owner) return name;
  if (!link) return `${name} (${owner})`;
  return `${name} (${owner} – ${link})`;
}

export function searchResultLines(customer, query) {
  const text = String(query || "").trim();
  const folded = fold(text);
  const family = customer?.family || [];
  const nameHit = Boolean(folded) && fold(customer?.name).includes(folded);
  const noteHit = Boolean(folded) && fold(customer?.note).includes(folded);
  const digits = text.replace(/\D/g, "");
  const phoneHit = Boolean(digits) && String(customer?.phone || "").includes(digits);
  const memberHits = folded ? family.filter((member) => fold(member.name).includes(folded)) : [];
  const lines = [];
  if (!text || nameHit || noteHit || phoneHit || memberHits.length === 0) {
    lines.push({ id: customer?.id, label: customer?.name || "", memberId: null });
  }
  for (const member of memberHits) {
    lines.push({
      id: customer?.id,
      memberId: member.id,
      label: relativeLabel(member.name, customer?.name, member.relation),
    });
  }
  return lines;
}

export function fold(value) {
  return String(value || "")
    .toLocaleLowerCase("tr-TR")
    .replaceAll("ı", "i")
    .replaceAll("ş", "s")
    .replaceAll("ğ", "g")
    .replaceAll("ü", "u")
    .replaceAll("ö", "o")
    .replaceAll("ç", "c")
    .trim();
}

export function parseMoney(value) {
  if (value == null) return null;
  let text = String(value).trim().replace(/\s/g, "").replace(/₺|TL|tl/g, "");
  if (!text) return null;
  if (text.includes(",")) text = text.replaceAll(".", "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replaceAll(".", "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const kurus = Math.round(Number(text) * 100);
  if (!Number.isFinite(kurus) || kurus < 0 || kurus > MAX_KURUS) return null;
  return kurus;
}

function liraGrup(rakam) {
  return rakam.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function imlecLira(grup, adet) {
  if (adet <= 0) return 0;
  let gorulen = 0;
  for (let i = 0; i < grup.length; i += 1) {
    if (grup[i] >= "0" && grup[i] <= "9") gorulen += 1;
    if (gorulen === adet) return i + 1;
  }
  return grup.length;
}

export function paraMaske(raw, caret) {
  const text = String(raw ?? "");
  const pos = Number.isInteger(caret) ? Math.max(0, Math.min(caret, text.length)) : text.length;
  const sol = text.slice(0, pos);
  const solVirgul = sol.indexOf(",");
  const kurusta = solVirgul !== -1;
  const liraSol = (solVirgul === -1 ? sol : sol.slice(0, solVirgul)).replace(/\D/g, "").length;
  const kurusSol = solVirgul === -1 ? 0 : sol.slice(solVirgul + 1).replace(/\D/g, "").length;
  const virgul = text.indexOf(",");
  let lira = (virgul === -1 ? text : text.slice(0, virgul)).replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const kurusHam = virgul === -1 ? "" : text.slice(virgul + 1).replace(/\D/g, "");
  if (!lira && !kurusta) return { text: "", caret: 0 };
  if (!lira) lira = "0";
  const tavan = String(Math.floor(MAX_KURUS / 100));
  while (lira.length > tavan.length || (lira.length === tavan.length && lira > tavan)) lira = lira.slice(0, -1);
  const kurus = kurusta ? (kurusHam + "00").slice(0, 2) : "00";
  const grup = liraGrup(lira);
  const goster = `${grup},${kurus}`;
  const imlec = kurusta
    ? Math.min(goster.length, grup.length + 1 + kurusSol)
    : imlecLira(grup, Math.min(liraSol, lira.length));
  return { text: goster, caret: imlec };
}

export function formatMoney(kurus) {
  const amount = Number(kurus || 0) / 100;
  return amount.toLocaleString("tr-TR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function phoneDigits(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.startsWith("90") && digits.length > 10) digits = digits.slice(2);
  return digits.slice(0, 10);
}

export function formatPhone(value) {
  const digits = phoneDigits(value);
  if (!digits) return "";
  const a = digits.slice(0, 3);
  const b = digits.slice(3, 6);
  const c = digits.slice(6, 8);
  const d = digits.slice(8, 10);
  let out = "(" + a;
  if (digits.length >= 3) out += ")";
  if (b) out += b;
  if (c) out += " " + c;
  if (d) out += " " + d;
  return out;
}

export function validPhone(value) {
  return phoneDigits(value).length === 10;
}

export function istanbulParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value || "";
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: Number(pick("hour")),
    minute: Number(pick("minute")),
  };
}

export function istanbulToday(date = new Date()) {
  const part = istanbulParts(date);
  return `${part.year}-${part.month}-${part.day}`;
}

export function isBackupTime(date = new Date()) {
  const part = istanbulParts(date);
  return part.hour > 18 || (part.hour === 18 && part.minute >= 15);
}

export function addDaysYmd(ymd, days) {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

export function backupSlotDay(date = new Date()) {
  const today = istanbulToday(date);
  if (isBackupTime(date)) return today;
  return addDaysYmd(today, -1);
}

export function dayBounds(fromYmd, toYmd) {
  if (!fromYmd || !toYmd) return [null, null];
  const start = istanbulMidnightUtc(fromYmd);
  const end = istanbulMidnightUtc(addDaysYmd(toYmd, 1));
  return [start, end];
}

export function istanbulMidnightUtc(ymd) {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, -3, 0, 0, 0)).toISOString();
}

export function daysBetween(fromYmd, toYmd) {
  const start = Date.parse(`${fromYmd}T00:00:00Z`);
  const end = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((end - start) / 86400000);
}

export function formatYmd(ymd) {
  if (!ymd) return "";
  const [year, month, day] = ymd.split("-");
  return `${day}.${month}.${year}`;
}

export function formatStamp(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function within24Hours(iso, now = Date.now()) {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return false;
  return now - then <= 24 * 60 * 60 * 1000;
}

export function monthStart(ymd) {
  return `${ymd.slice(0, 7)}-01`;
}

export function statementPreset(today) {
  return { from: monthStart(today), to: today };
}

export function freshLaunch(search) {
  return new URLSearchParams(String(search || "")).get("acilis") === "1";
}
