import {
  backTarget,
  connectionPlan,
  MAIN_OFFLINE_TITLE,
  MAIN_OFFLINE_BODY,
  enterAction,
  formHasDraft,
  searchResultLines,
  REASONS,
  RELATIONS,
  VERESIYE_TITLES,
  relationText,
  veresiyeTitle,
  addDaysYmd,
  daysBetween,
  formatMoney,
  formatPhone,
  formatStamp,
  formatYmd,
  fold,
  istanbulToday,
  monthStart,
  freshLaunch,
  statementPreset,
  paraMaske,
  parseMoney,
  patientIdentity,
  validPhone,
} from "/format.js";

const state = {
  me: null,
  view: "home",
  card: null,
  entry: { memberId: null, content: "", icerikNotu: "", autoRound: true, tutar: "", yuvarlanmis: "", remindDays: "30", veresiyeTarihi: "", tahsilat: "", writeoff: "", tahsilatTarihi: "" },
  payMode: "",
  sadecePasif: false,
  modal: null,
  gate: null,
  listIndex: 0,
  rows: [],
  scope: "today",
  ledgerKind: "",
  islemBolum: "",
  gunsonuBolum: "",
  ayarBolum: "",
  yedekBolum: "",
  dirty: false,
  appVersion: "",
  query: "",
  ledger: [],
  page: 1,
  sheet: "",
  analiz: { from: "2000-01-01", to: "", grup: "ay" },
  puanFiltre: "",
  yildizDonem: "",
  payChannel: "nakit",
  taskEdit: null,
  afterModal: null,
  auditUser: "",
  auditMachine: "",
  machines: [],
  online: true,
};

const $ = (sel) => document.querySelector(sel);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[ch]));
const money = (kurus) => formatMoney(kurus);

async function api(path, options = {}) {
  const method = options.method || "GET";
  if (!state.online && method !== "GET") {
    throw new Error(`${MAIN_OFFLINE_TITLE}. İşlem kaydedilmedi.`);
  }
  let response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      method,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    setLink(false);
    throw new Error(`${MAIN_OFFLINE_TITLE}. İşlem kaydedilmedi.`);
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !path.startsWith("/api/login") && !path.startsWith("/api/me") && !path.startsWith("/api/logout")) {
    renderLogin();
  }
  if (!response.ok) throw new Error(data.error || "İşlem yapılamadı.");
  return data;
}

function toast(message, bad = false) {
  const box = $("#toast");
  box.textContent = message;
  box.className = bad ? "show bad" : "show";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.className = ""; }, 3200);
}

function setHint(items) {
  $("#hintbar").innerHTML = items.map(([key, label]) => `<span><kbd>${esc(key)}</kbd> ${esc(label)}</span>`).join("");
}

function defaultHint() {
  if (state.view === "ekstre") {
    setHint([
      ["F2", "Yeni satır"],
      ["F8", "İçerik"],
      ["F12", "Yakın"],
      ["Enter", "Kaydet"],
      ["Esc", "Vazgeç"],
    ]);
    return;
  }
  setHint([
    ["Yazın", "Hasta ara"],
    ["Çift tık", "Ekstre"],
    ["Hasta Ekle", "Yeni kart"],
    ["Enter", "İlk sonucu aç"],
    ["Esc", "Vazgeç"],
  ]);
}

function customerName() {
  return state.card?.customer?.name || "";
}

function yildizHtml(kademe, baslik) {
  if (kademe == null || kademe === "") return "";
  const adim = Math.max(0, Math.min(25, Number(kademe) || 0));
  const yildizlar = [0, 1, 2, 3, 4].map((index) => {
    const dolu = Math.max(0, Math.min(5, adim - index * 5));
    return `<i class="yildiz" style="--dolu:${dolu}"></i>`;
  }).join("");
  return `<span class="yildizlar" title="${esc(baslik || `${adim} / 25`)}">${yildizlar}</span>`;
}

function yildizAciklama(kademe, aralik) {
  if (kademe == null || kademe === "") return "";
  return `${kademe} / 25. ${aralik}. Ortalama vade uzadıkça ve tutar büyüdükçe yıldız düşer.`;
}

const YILDIZ_DONEMLERI = [
  ["1", "1 ay"],
  ["3", "3 ay"],
  ["6", "6 ay"],
  ["12", "1 yıl"],
  ["", "Tümü"],
];

function ayEkle(ymd, ay) {
  const [year, month, day] = ymd.split("-").map(Number);
  const hedef = new Date(Date.UTC(year, month - 1 + ay, 1));
  const son = new Date(Date.UTC(hedef.getUTCFullYear(), hedef.getUTCMonth() + 1, 0)).getUTCDate();
  hedef.setUTCDate(Math.min(day, son));
  return hedef.toISOString().slice(0, 10);
}

function yildizPenceresi() {
  const secim = YILDIZ_DONEMLERI.find(([id]) => id === state.yildizDonem) || YILDIZ_DONEMLERI[4];
  if (!secim[0]) return { from: "", to: "", ad: "Tüm zamanlar" };
  const bugun = istanbulToday();
  return { from: ayEkle(bugun, -Number(secim[0])), to: bugun, ad: `Son ${secim[1]}` };
}

function listeYildizAraligi() {
  return yildizPenceresi().ad;
}

function musteriSorgusu(q) {
  const params = new URLSearchParams();
  const pencere = yildizPenceresi();
  if (q) params.set("q", q);
  if (pencere.from) params.set("from", pencere.from);
  if (pencere.to) params.set("to", pencere.to);
  const text = params.toString();
  return text ? `/api/customers?${text}` : "/api/customers";
}

function puanHtml(puan) {
  if (puan == null || puan === "") return "";
  const deger = Math.max(0, Math.min(10, Math.round(Number(puan))));
  return `<span class="puan-rozet" title="On üzerinden ${deger}. Ödenmemiş tutar tam puan sayılmaz.">10/${deger}</span>`;
}

function yakinYazisi(row) {
  const customer = state.card?.customer;
  const ad = String(row.memberName || "").trim();
  if (!customer || !ad || fold(ad) === fold(customer.name)) return "Kendisi";
  const uye = (customer.family || []).find((member) => fold(member.name) === fold(ad));
  return uye ? `${uye.relation}: ${uye.name}` : ad;
}

function yakinMenusu(customer) {
  const family = customer?.family || [];
  if (!family.length) return "";
  return `<div class="yakin-liste">
    <button type="button" data-act="pick-member" data-id="">Kendisi</button>
    ${family.map((member) => `<button type="button" data-act="pick-member" data-id="${member.id}">${esc(member.relation)}: ${esc(member.name)}</button>`).join("")}
  </div>`;
}

function selectedMemberName() {
  if (!state.card) return "Önce hasta seçin";
  if (!state.entry.memberId) return customerName();
  const member = state.card.customer.family.find((item) => item.id === state.entry.memberId);
  return member ? member.name : customerName();
}

async function terminalParmakAl() {
  const mevcut = String(sessionStorage.getItem("terminalParmak") || "").trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(mevcut)) return mevcut;
  const tp = String(new URLSearchParams(location.search).get("tp") || "").trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(tp)) {
    sessionStorage.setItem("terminalParmak", tp);
    return tp;
  }
  if (!window.chrome?.webview?.postMessage) return "";
  return new Promise((resolve) => {
    const bitir = (iz) => {
      clearTimeout(zaman);
      window.chrome.webview.removeEventListener("message", dinle);
      const temiz = String(iz || "").trim().toLowerCase();
      if (/^[a-f0-9]{64}$/.test(temiz)) {
        sessionStorage.setItem("terminalParmak", temiz);
        resolve(temiz);
        return;
      }
      resolve("");
    };
    const zaman = setTimeout(() => bitir(""), 1500);
    function dinle(ev) {
      const metin = String(ev.data || "");
      if (!metin.startsWith("parmak\n")) return;
      bitir(metin.slice(7));
    }
    window.chrome.webview.addEventListener("message", dinle);
    try {
      window.chrome.webview.postMessage("parmak-iste");
    } catch {
      bitir("");
    }
  });
}

async function boot() {
  const fresh = freshLaunch(location.search);
  if (fresh) {
    const url = new URL(location.href);
    url.searchParams.delete("acilis");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  let status;
  try {
    if (fresh) await api("/api/logout", { method: "POST" });
    status = await api("/api/status");
  } catch (error) {
    document.body.className = "auth";
    setLink(false, { hemen: true });
    $("#app").innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>${linkBar()}<p>${esc(error.message)}</p><button class="btn primary" type="button" id="retry-boot">Yeniden dene</button></div></div>`;
    $("#retry-boot").onclick = () => boot();
    return;
  }
  state.machines = status.machines || [];
  state.terminalHak = status.terminalHak || null;
  await terminalParmakAl();
  state.appVersion = String(status.appVersion || "");
  state.lisans = status.lisans || null;
  state.kurulumYedekleri = status.kurulumYedekleri || [];
  state.kurulumYedekten = Boolean(status.kurulumYedekten);
  state.kurulumGeri = Boolean(status.kurulumGeri);
  state.girisYenilendi = status.girisYenilendi || "";
  if (status.transferChoice && !status.transferLocal) return renderTransferWait();
  if (status.transferChoice) return renderTransferChoice();
  if (status.kurulumSecimi) return renderKurulumVeri();
  if (status.needsSetup) return renderSetup();
  const erteleme = sessionStorage.getItem("lisans-ertele") === "1" && state.lisans?.belgeVar;
  if (lisansKapisiGerekli() && !erteleme) return renderAktivasyon();
  if (fresh) return renderLogin();
  const me = await api("/api/me");
  if (!me.user) return renderLogin();
  state.me = me.user;
  if (me.tcGerekli) return renderTc();
  const saved = sessionStorage.getItem("customerId");
  if (saved) state.card = await api(`/api/customers/${saved}`).catch(() => null);
  renderShell();
  await showView("liste");
  connectSse();
  startTaskWatch();
  const reminders = await api("/api/reminders");
  const tasks = await api("/api/task-reminders/pending");
  const showTasks = () => openTaskMorning(tasks.today);
  if (!reminders.hidden && reminders.rows.length) {
    state.afterModal = showTasks;
    openReminders(reminders);
  } else showTasks();
}

function renderTransferChoice() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><div class="auth-card">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">Bir önceki veresiye kayıtlarınızı bu sürüme aktarmak istiyor musunuz?</p>
      <p class="muted">Kurulumdan önce sabit diske yedek alındı. Evet derseniz önceki kayıtlar açılır. Hayır derseniz program boş açılır. İstediğiniz tarihli yedek daha sonra Ayarlar içinden geri yüklenebilir.</p>
      <div class="choice-actions">
        <button class="btn primary wide" type="button" id="transfer-yes">Evet</button>
        <button class="btn ghost wide" type="button" id="transfer-no">Hayır</button>
        ${state.kurulumYedekleri.length ? `<button class="btn wide" type="button" id="transfer-dosya">Dosya seç</button>` : ""}
      </div>
      <div id="yedek-liste"></div>
      <p class="error" id="form-error"></p>
    </div></div>`;
  setHint([["Evet", "Kayıtları aç"], ["Hayır", "Boş aç"]]);
  $("#transfer-yes").onclick = () => sendTransferChoice(true);
  $("#transfer-no").onclick = () => renderTransferDecline();
  const dosya = $("#transfer-dosya");
  if (dosya) dosya.onclick = () => yedekListesiniGoster("#yedek-liste");
}

function yedekTarihi(kayit) {
  return [kayit.tarih, kayit.saat].filter(Boolean).join(" ");
}

function yedekListesiniGoster(hedef) {
  const kutu = $(hedef);
  if (!kutu) return;
  const kayitlar = state.kurulumYedekleri || [];
  kutu.innerHTML = kayitlar.length
    ? `<div class="choice-actions">${kayitlar.map((kayit, sira) => `<button class="btn wide" type="button" data-yedek="${sira}">${esc(kayit.name || `${kayit.tur} · ${yedekTarihi(kayit)}`)}</button>`).join("")}</div><p class="error" id="yedek-hata"></p>`
    : `<p class="muted">Seçilecek yedek yok.</p>`;
  kutu.querySelectorAll("[data-yedek]").forEach((dugme) => {
    dugme.onclick = () => yedektenAc(kayitlar[Number(dugme.dataset.yedek)]);
  });
}

async function kurulumSecimineDon() {
  const hata = $("#form-error");
  try {
    await api("/api/kurulum-veri", { method: "POST", body: { secim: "geri" } });
    sessionStorage.removeItem("basvuru");
    await boot();
  } catch (error) {
    if (hata) hata.textContent = error.message;
  }
}

async function yedektenAc(kayit) {
  const hata = $("#yedek-hata") || $("#form-error");
  try {
    await api("/api/kurulum-veri", { method: "POST", body: { secim: "yedek", category: kayit.category, name: kayit.name } });
    await boot();
  } catch (error) {
    if (hata) hata.textContent = error.message;
  }
}

function renderKurulumVeri() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><div class="auth-card">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">Kurulum nasıl açılsın?</p>
      <p class="muted">Boş veri yeni bir defter açar. Dosya seç, tarihli yedeklerden birini açar. Kayıtlar silinmez.</p>
      <div class="choice-actions">
        <button class="btn primary wide" type="button" id="kurulum-bos">Boş veri ile aç</button>
        <button class="btn wide" type="button" id="kurulum-dosya">Dosya seç</button>
      </div>
      <div id="yedek-liste"></div>
      <p class="error" id="form-error"></p>
    </div></div>`;
  setHint([["Boş veri", "Yeni defter"], ["Dosya seç", "Yedek listesi"]]);
  $("#kurulum-bos").onclick = async () => {
    try {
      await api("/api/kurulum-veri", { method: "POST", body: { secim: "bos" } });
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
  $("#kurulum-dosya").onclick = () => yedekListesiniGoster("#yedek-liste");
}

function renderTransferDecline() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><div class="auth-card">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">Program boş açılsın mı?</p>
      <p class="muted">Önceki kayıtlar silinmez. Sabit diskteki yedekten en son yedeği veya istediğiniz tarihli yedeği bu sürüme aktarabilirsiniz.</p>
      <div class="choice-actions">
        <button class="btn danger wide" type="button" id="transfer-empty">Boş aç</button>
        <button class="btn ghost wide" type="button" id="transfer-back">Vazgeç</button>
      </div>
      <p class="error" id="form-error"></p>
    </div></div>`;
  setHint([["Vazgeç", "Soruya dön"]]);
  $("#transfer-empty").onclick = () => sendTransferChoice(false);
  $("#transfer-back").onclick = () => renderTransferChoice();
}

function renderTransferWait() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><div class="auth-card">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">Kayıt aktarımı ana makinada seçilecek.</p>
      <button class="btn primary wide" type="button" id="transfer-retry">Yenile</button>
    </div></div>`;
  setHint([]);
  $("#transfer-retry").onclick = () => boot();
}

async function sendTransferChoice(accept) {
  try {
    await api("/api/transfer-choice", { method: "POST", body: { accept } });
    await boot();
  } catch (error) {
    const slot = $("#form-error");
    if (slot) slot.textContent = error.message;
  }
}

function renderSetup() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><form class="auth-card" id="setup-form">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">İlk kurulum. Giriş bilgileri yalnız bu bilgisayarda kalır. Firma adı, yetkili, e-posta ve cep telefonu lisans başvurusuna gider.</p>
      <label><span>Firma adı</span><input name="firmaAdi" required autofocus autocomplete="organization"></label>
      <label><span>Yetkili adı soyadı</span><input name="displayName" required autocomplete="name"></label>
      <label><span>Kullanıcı adı</span><input name="username" required autocomplete="username"></label>
      <label><span>Giriş şifresi</span><input name="password" type="password" required></label>
      <label><span>Yetkili şifresi</span><input name="actionPassword" type="password" required></label>
      <label><span>E-posta</span><input name="email" type="email" required autocomplete="email" placeholder="ornek@gmail.com"></label>
      <label><span>Cep telefonu</span><input name="telefon" type="tel" required autocomplete="tel" placeholder="05xx xxx xx xx"></label>
      <label><span>Adres</span><input name="adres" required autocomplete="street-address"></label>
      <label><span>Ana makina TC numarası</span><input name="tc" inputmode="numeric" required autocomplete="off" minlength="11" maxlength="11" placeholder="11 hane"></label>
      <label><span>E-posta gönderim şifresi (isteğe bağlı)</span><input name="mailPassword" type="password"></label>
      <p class="muted">Şifreler lisans başvurusuna gitmez. Gönderim şifresi boş bırakılabilir. Yetkili şifre değişiminde doğrulama kodu e-posta adresine gider.</p>
      <p class="error" id="form-error"></p>
      <button class="btn primary wide" type="submit">Kurulumu bitir (Enter)</button>
      ${state.kurulumGeri ? `<button class="btn ghost wide" type="button" id="kurulum-geri">Seçime dön</button><p class="muted">Yedekten açmak için ilk seçime döner.</p>` : ""}
    </form></div>`;
  setHint([["Enter", "Kurulumu bitir"]]);
  const kurulumGeri = $("#kurulum-geri");
  if (kurulumGeri) kurulumGeri.onclick = () => kurulumSecimineDon();
  $("#setup-form").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    try {
      const sonuc = await api("/api/setup", { method: "POST", body });
      if (sonuc.basvuru?.gonderildi) sessionStorage.setItem("basvuru", "iletildi");
      else if (sonuc.basvuru?.bekliyor) sessionStorage.setItem("basvuru", "bekliyor");
      else sessionStorage.removeItem("basvuru");
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
}

function renderTc() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><form class="auth-card" id="tc-form">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${versionLine()}
      <p class="sub">Ana makina sahibi için TC numarası bir kez kaydedilir. Giriş kullanıcı adı değişmez.</p>
      <label><span>TC numarası</span><input name="tc" inputmode="numeric" required autofocus autocomplete="off" minlength="11" maxlength="11"></label>
      <p class="error" id="form-error"></p>
      <button class="btn primary wide" type="submit">Kaydet</button>
    </form></div>`;
  $("#tc-form").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    try {
      await api("/api/sahip-tc", { method: "POST", body });
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
}

function renderLogin() {
  state.me = null;
  document.body.className = "auth";
  const machines = state.machines.length ? state.machines : ["Ana makina"];
  const machine = machines.includes(localStorage.getItem("machine")) ? localStorage.getItem("machine") : machines[0];
  $("#app").innerHTML = `
    <div class="auth-wrap"><form class="auth-card" id="login-form">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>
      ${linkBar()}
      <p class="sub">Veresiye Defteri</p>
      ${versionLine()}
      ${lisansSeridi()}
      ${state.girisYenilendi ? `<p class="sub">Giriş yenilendi. Yeni kullanıcı adı: ${esc(state.girisYenilendi)}</p>` : ""}
      <label><span>Kullanıcı adı</span><input name="username" required autofocus autocomplete="username" value="${esc(state.girisYenilendi || localStorage.getItem("username") || "")}"></label>
      <label><span>Şifre</span><input name="password" type="password" required></label>
      <div class="lbl">Bilgisayar</div>
      <div class="machines">
        ${machines.map((item) => `<button type="button" class="machine ${item === machine ? "active" : ""}" data-act="machine" data-machine="${esc(item)}">${esc(item)}</button>`).join("")}
      </div>
      <input type="hidden" name="machine" value="${esc(machine)}">
      <p class="error" id="form-error"></p>
      <button class="btn primary wide" type="submit">Giriş (Enter)</button>
      <p class="legal">© 2026 Veresiye. Tüm hakları saklıdır.</p>
    </form></div>`;
  setHint([["Enter", "Giriş"]]);
  $("#login-form").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    try {
      body.terminalParmak = await terminalParmakAl();
      await api("/api/login", { method: "POST", body });
      localStorage.setItem("username", body.username);
      localStorage.setItem("machine", body.machine);
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
}

function renderShell() {
  document.body.className = "";
  const owner = state.me.role === "owner";
  $("#app").innerHTML = `
    <div class="shell">
      <aside>
        <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><div><div class="logo">Veresiye</div><div class="logo-sub">Veresiye Defteri</div>${versionLine()}</div></div>
        ${lisansSayaci()}
        <hr class="rule">
        ${nav("liste", "📋", "Veresiyeler")}
        ${nav("gunsonu", "📊", "Günsonu")}
        <div class="grow"></div>
        ${nav("hatirlatma", "🔔", "Hatırlatmalar")}
        <hr class="rule">
        ${owner ? nav("onay", "✓", "Onaylar", true) : ""}
        ${owner ? nav("islem", "📋", "İşlemler", "geriye-badge") : ""}
        ${state.me.ownerDesk ? nav("ayar", "⚙️", "Ayarlar") : ""}
        <div class="who"><strong>${esc(state.me.displayName)}</strong>${esc(state.me.machine)}</div>
        <button class="navbtn tiny" data-act="change-password" type="button">Şifre değiştir</button>
        <button class="navbtn" data-act="logout" type="button"><span class="nav-label">↩ Çıkış</span></button>
        <p class="legal">© 2026 Veresiye. Tüm hakları saklıdır.</p>
      </aside>
      <main>${linkBar()}${lisansSeridi()}<div id="view"></div></main>
    </div>
    <div id="alarm-overlay" class="alarm-overlay" hidden></div>
    <div id="modal-root"></div>`;
}

function versionLine() {
  return state.appVersion ? `<div class="logo-sub">Sürüm ${esc(state.appVersion)}</div>` : "";
}

function lisansKapisiGerekli() {
  const lisans = state.lisans;
  return Boolean(lisans && lisans.zorunlu && !lisans.kullanilabilir);
}

function utf8Kodla(metin) {
  const bayt = new TextEncoder().encode(String(metin || ""));
  let ikili = "";
  bayt.forEach((deger) => { ikili += String.fromCharCode(deger); });
  return btoa(ikili);
}

function utf8Coz(kod) {
  try {
    const ikili = atob(String(kod || ""));
    const bayt = Uint8Array.from(ikili, (harf) => harf.charCodeAt(0));
    return new TextDecoder().decode(bayt);
  } catch {
    return "";
  }
}

function bulutGetAdresi(adres, govde) {
  const veri = JSON.parse(govde);
  const url = new URL(adres);
  url.searchParams.set("numara", veri.numara || "");
  url.searchParams.set("parmakIzi", veri.parmakIzi || "");
  if (veri.firma) url.searchParams.set("firma", veri.firma);
  return url.href;
}

function pencereBulutu(adres, govde) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.chrome.webview.removeEventListener("message", dinle);
      resolve({ bulutHata: "Lisans penceresi buluta ulaşamadı.", bulutKod: "EDGE" });
    }, 15000);
    function dinle(event) {
      const metin = String(event.data || "");
      const bas = `lisans-yanit\n${id}\n`;
      if (!metin.startsWith(bas)) return;
      clearTimeout(timer);
      window.chrome.webview.removeEventListener("message", dinle);
      const parca = metin.split("\n");
      const hata = utf8Coz(parca[4] || "");
      const govdeMetin = utf8Coz(parca.slice(5).join("\n"));
      if (hata) resolve({ bulutHata: hata, bulutKod: parca[3] || "EDGE" });
      else resolve({ bulutDurum: Number(parca[2]), bulutMetin: govdeMetin });
    }
    window.chrome.webview.addEventListener("message", dinle);
    window.chrome.webview.postMessage(["lisans-bulut", id, adres, utf8Kodla(govde), bulutGetAdresi(adres, govde)].join("\n"));
  });
}

async function lisansNumarasiniGonder(numara) {
  const once = await api("/api/lisans/aktive", { method: "POST", body: { numara, yeniOnce: true } });
  if (once.ok) return once;
  if (window.chrome?.webview?.postMessage) {
    const hazir = await api("/api/lisans/bulut-hazirla", { method: "POST", body: { numara } });
    const bulut = await pencereBulutu(hazir.adres, hazir.govde);
    return api("/api/lisans/aktive", { method: "POST", body: { numara, ...bulut } });
  }
  return api("/api/lisans/aktive", { method: "POST", body: { numara } });
}

function renderAktivasyon() {
  document.body.className = "auth";
  $("#app").innerHTML = `
    <div class="auth-wrap"><form class="auth-card" id="lisans-form">
      <div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Lisans Aktivasyonu</h1></div>
      ${versionLine()}
      <p class="sub">${basvuruMetni()}</p>
      <label><span>Lisans numarası</span><input name="numara" required autofocus autocomplete="off" spellcheck="false" placeholder="AB2K-7MNP-QRST-UV34"></label>
      <p class="error" id="form-error"></p>
      <button class="btn primary wide" type="submit">Aktive Et</button>
      <button class="btn wide" type="button" id="prova-aktive">Prova lisansı etkinleştir</button>
      ${state.kurulumGeri ? `<button class="btn ghost wide" type="button" id="kurulum-geri">Seçime dön</button><p class="muted">Yedekten açmak için ilk seçime döner. Bu boş kurulumdaki giriş bilgileri silinir.</p>` : ""}
      ${state.kurulumYedekten ? `<button class="btn wide" type="button" id="kurulum-bos-don">Boş veri ile aç</button><p class="muted">Seçilen yedek dosyası durur. Program boş defterle açılır.</p>` : ""}
      ${state.lisans?.belgeVar ? `<button class="btn wide" type="button" id="lisans-devam">Kayıtları görüntüle</button>` : ""}
    </form></div>`;
  $("#prova-aktive").onclick = async () => {
    const numara = String(new FormData($("#lisans-form")).get("numara") || "");
    const hata = $("#form-error");
    hata.textContent = "Prova lisansı kontrol ediliyor...";
    try {
      await api("/api/lisans/prova-aktive", { method: "POST", body: { numara } });
      sessionStorage.removeItem("lisans-ertele");
      await boot();
    } catch (error) {
      hata.textContent = error.message;
    }
  };
  $("#lisans-form").onsubmit = async (event) => {
    event.preventDefault();
    const numara = String(new FormData(event.target).get("numara") || "");
    const hata = $("#form-error");
    const dugme = event.target.querySelector("button[type=submit]");
    hata.textContent = "Lisans buluttan kontrol ediliyor...";
    if (dugme) dugme.disabled = true;
    try {
      await lisansNumarasiniGonder(numara);
      sessionStorage.removeItem("lisans-ertele");
      await boot();
    } catch (error) {
      hata.textContent = error.message;
      if (dugme) dugme.disabled = false;
    }
  };
  const kurulumGeri = $("#kurulum-geri");
  if (kurulumGeri) kurulumGeri.onclick = () => kurulumSecimineDon();
  const bosDon = $("#kurulum-bos-don");
  if (bosDon) bosDon.onclick = async () => {
    try {
      await api("/api/kurulum-veri", { method: "POST", body: { secim: "bos" } });
      sessionStorage.removeItem("basvuru");
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
  const devam = $("#lisans-devam");
  if (devam) devam.onclick = () => {
    sessionStorage.setItem("lisans-ertele", "1");
    boot();
  };
}

function basvuruMetni() {
  const durum = sessionStorage.getItem("basvuru");
  if (durum === "iletildi") return "Başvurunuz iletildi. Lisans numaranız hazır olunca bu alana yazın. Numara yalnız bu bilgisayara bağlanır.";
  if (durum === "bekliyor") return "Başvuru şu an iletilemedi. Numaranızı aldığınızda bu alana yazın. Numara yalnız bu bilgisayara bağlanır.";
  return "Lisans numaranızı yazın. Numara bulutta kontrol edilir ve yalnız bu bilgisayara bağlanır.";
}

function lisansSayaci() {
  const lisans = state.lisans;
  if (!lisans?.kullanilabilir || !lisans.sayac) return "";
  const az = lisans.kalanGun != null && lisans.kalanGun <= 7;
  return `<div class="lisans-sayac${az ? " az" : ""}">${esc(lisans.sayac)}</div>`;
}

function lisansSeridi() {
  const lisans = state.lisans;
  if (!lisans || !lisans.uyari) return "";
  const sinif = lisans.kullanilabilir ? "bilgi" : "uyari";
  return `<p class="lisans-serit ${sinif}" role="status">${esc(lisans.uyari)}</p>`;
}

function nav(view, icon, label, badge = false) {
  const id = badge === true ? "pending-badge" : badge;
  return `<button class="navbtn" type="button" data-act="nav" data-view="${view}"><span class="nav-ikon">${icon}</span><span class="nav-label">${label}</span>${id ? `<span class="badge" id="${id}" hidden>0</span>` : ""}</button>`;
}

function markNav() {
  document.querySelectorAll(".navbtn").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });
}

let viewSirasi = 0;

async function showView(view) {
  if (!state.me) return;
  if (view === "home") view = "liste";
  if (view === "hasta" || view === "veresiye" || view === "tahsilat") view = "ekstre";
  if (view === "ayar" && !state.me.ownerDesk) view = "liste";
  const sira = ++viewSirasi;
  state.view = view;
  state.dirty = false;
  closeModal();
  markNav();
  defaultHint();
  const viewRoot = $("#view");
  viewRoot.innerHTML = "<p class='muted'>Yükleniyor…</p>";
  try {
    if (view === "ekstre" && state.card) {
      state.card = await api(`/api/customers/${state.card.customer.id}`);
      if (sira !== viewSirasi) return;
    }
    let html = "";
    if (view === "liste" || view === "home") html = await listeView();
    else if (view === "ekstre" || view === "hasta" || view === "veresiye" || view === "tahsilat") html = ekstreView();
    else if (view === "gunsonu") html = await reportView(false);
    else if (view === "islem") html = await reportView(true);
    else if (view === "onay") html = await onayView();
    else if (view === "ayar") html = await ayarView();
    else if (view === "hatirlatma") html = await taskView();
    else return;
    if (sira !== viewSirasi) return;
    viewRoot.innerHTML = html;
    if (state.view === "liste") paintLedger();
    if (state.view === "ekstre") {
      syncMoney();
      syncPay();
      if (state.sheet === "analiz") await cizAnaliz();
    }
    if (sira !== viewSirasi) return;
    syncDayPrint();
  } catch (error) {
    if (sira !== viewSirasi) return;
    viewRoot.innerHTML = `<p class="error">${esc(error.message)}</p>`;
    syncDayPrint();
  }
}

function syncDayPrint() {
  const sheet = state.view === "gunsonu"
    ? document.querySelector("#view .day-sheet")
    : state.view === "islem"
      ? document.querySelector("#view .ledger-sheet")
      : null;
  let host = document.getElementById("print-host");
  if (!sheet) {
    host?.remove();
    return;
  }
  if (!host) {
    host = document.createElement("div");
    host.id = "print-host";
    document.getElementById("app").appendChild(host);
  }
  host.innerHTML = sheet.outerHTML;
}

const PAGE_SIZE = 15;

async function listeView() {
  const [list, home] = await Promise.all([api(musteriSorgusu(state.query)), api("/api/home")]);
  state.ledger = list.customers;
  const badge = $("#pending-badge");
  if (badge) {
    badge.hidden = home.pendingCount < 1;
    badge.textContent = String(home.pendingCount);
  }
  uyariRozeti(home);
  return `
    <div class="page-head"><h2>Veresiyeler</h2></div>
    <div class="search-line">
      <input id="ledger-search" placeholder="Hasta, telefon, TC veya not ara" value="${esc(state.query)}" autofocus>
      <div class="yildiz-secim" role="group" aria-label="Yıldız aralığı" title="Yıldızlar seçilen süreye göre hesaplanır">
        ${YILDIZ_DONEMLERI.map(([id, ad]) => `<button type="button" class="yildiz-sec${state.yildizDonem === id ? " on" : ""}" data-act="yildiz-donem" data-donem="${id}">${ad}</button>`).join("")}
      </div>
      <label class="puan-filtre"><span>Puan</span>
        <select id="puan-filtre">
          <option value="" ${state.puanFiltre === "" ? "selected" : ""}>Tümü</option>
          ${[10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((puan) => `<option value="${puan}" ${state.puanFiltre === String(puan) ? "selected" : ""}>10/${puan}</option>`).join("")}
        </select>
      </label>
      <button class="btn slim collect" type="button" data-act="new-patient">+ Hasta Ekle</button>
    </div>
    <p class="muted" id="ledger-empty" hidden>Bu isim kayıtlı değil. Hasta Ekle ile kart açın.</p>
    <table class="ledger">
      <thead><tr><th>Hasta</th><th>Telefon</th><th>TCNO</th><th>Not</th><th>Kalan</th><th>Yıldız</th><th><button class="audit-name${state.sadecePasif ? " on" : ""}" type="button" data-act="pasif-filtre">Pasif tarihi</button></th></tr></thead>
      <tbody id="ledger-body"></tbody>
    </table>`;
}

function filteredLedger() {
  const query = state.query.trim().toLocaleLowerCase("tr-TR");
  const digits = state.query.replace(/\D/g, "");
  return state.ledger.filter((row) => {
    if (state.sadecePasif && !row.pasif) return false;
    if (state.puanFiltre !== "" && String(row.onlukPuan ?? "") !== state.puanFiltre) return false;
    if (!query) return true;
    const name = row.name.toLocaleLowerCase("tr-TR");
    const note = (row.note || "").toLocaleLowerCase("tr-TR");
    const address = (row.address || "").toLocaleLowerCase("tr-TR");
    const family = (row.family || []).some((member) => member.name.toLocaleLowerCase("tr-TR").includes(query));
    const tc = String(row.tc || "");
    const yakinTc = (row.family || []).some((member) => digits && String(member.tc || "").includes(digits));
    return name.includes(query) || note.includes(query) || address.includes(query) || family || yakinTc || (digits && (row.phone.includes(digits) || tc.includes(digits)));
  });
}

function paintLedger() {
  const body = $("#ledger-body");
  if (!body) return;
  const rows = filteredLedger().flatMap((row) => searchResultLines(row, state.query).map((line) => ({ ...line, row })));
  const empty = $("#ledger-empty");
  if (empty) empty.hidden = rows.length > 0 || !state.query.trim();
  body.innerHTML = rows.map((line) => `
    <tr class="ledger-row${line.row.pasif ? " pasif" : ""}" data-open="${line.id}">
      <td>${esc(line.label)}</td>
      <td>${esc(line.row.phoneDisplay)}</td>
      <td class="tcno">${esc(line.row.tc || "")}</td>
      <td>${esc(line.row.note || "")}</td>
      <td>${money(line.row.balance)} TL</td>
      <td class="puan-hucre">${yildizHtml(line.row.yildizKademe, yildizAciklama(line.row.yildizKademe, listeYildizAraligi()))}${puanHtml(line.row.onlukPuan)}</td>
      <td>${line.row.pasif ? esc(formatStamp(line.row.pasifAt)) : ""}</td>
    </tr>`).join("");
  if (!rows.length) {
    const mesaj = state.puanFiltre !== ""
      ? `10/${esc(state.puanFiltre)} puanlı müşteri yok.`
      : (state.query.trim() ? "Bu süzmeye uyan müşteri yok." : (state.sadecePasif ? "Pasif kart yok." : "Henüz hasta yok. Hasta Ekle ile kart açın."));
    body.innerHTML = `<tr><td colspan="7">${mesaj}</td></tr>`;
  }
}

function ekstreView() {
  if (!state.card) return `<p class="muted">Listeden bir hastaya çift tıklayın.</p>`;
  const customer = state.card.customer;
  const rows = sheetRows(state.card.movements || []);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(Math.max(1, state.page), pages);
  const slice = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  const remindGun = state.entry.remindDays || "30";
  const remind = addDaysYmd(istanbulToday(), Number(remindGun) || 30);
  const note = customer.note ? `Hasta Hatırlama Notu: ${customer.note}` : "";
  const phoneOk = validPhone(customer.phone);
  const phoneText = phoneOk ? customer.phoneDisplay : "Telefon yok";
  return `
    <div class="name-line">
      <button class="btn slim" type="button" data-act="back">Geri</button>
      <div class="name-cell" title="${esc(note)}">
        <div class="name-hover"${(customer.family || []).length ? " tabindex=\"0\"" : ""}>
          <strong>${esc(customer.name)}</strong>
          ${yakinMenusu(customer)}
        </div>
        <span class="phone-inline">${esc(phoneText)}</span>
        <button class="plus" type="button" data-act="add-member-form" title="Yakın ekle">+</button>
      </div>
      <div class="balance ${customer.balance === 0 ? "zero" : ""}" data-balance>${money(customer.balance)} TL</div>
      <button class="btn slim" type="button" data-act="edit-patient">Hasta Düzelt</button>
      <button class="btn slim debt ${state.sheet === "veresiye" ? "on" : ""}" type="button" data-act="sheet" data-sheet="veresiye">Yeni veresiye</button>
      <button class="btn slim collect ${state.sheet === "tahsilat" ? "on" : ""}" type="button" data-act="sheet" data-sheet="tahsilat">Tahsilat yap</button>
      <button class="btn slim sheet ${state.sheet === "analiz" ? "on" : ""}" type="button" data-act="musteri-analiz">Müşteri analiz</button>
      <button class="btn slim sheet" type="button" data-act="print-statement">Ekstre Yazdır</button>
      ${yildizHtml(customer.yildizKademe, yildizAciklama(customer.yildizKademe, "Tüm zamanlar"))}
      ${puanHtml(customer.onlukPuan)}
    </div>
    ${phoneOk ? "" : `<p class="muted phone-hint">Telefon kayıtlı değil. İşleme devam edebilirsiniz; isterseniz Hasta Düzelt ile ekleyin.</p>`}
    ${patientFacts(customer, true)}
    <div class="chips">
      ${yakinCipsleri(customer)}
    </div>
    ${state.sheet === "analiz" ? analizPaneli() : `
    <div class="toolbar">
      <button class="btn slim" type="button" data-act="ekstre-birlestir">Ekstre birleştir</button>
      <button class="btn slim" type="button" data-act="satir-aktar">Seçilenleri aktar</button>
    </div>
    <div id="sheet-table">${movementTable(slice, customer.balance)}</div>
    <div class="pager">
      <button class="btn slim" type="button" data-act="page" data-dir="-1" ${state.page <= 1 ? "disabled" : ""}>Önceki</button>
      <span>${state.page} / ${pages}</span>
      <button class="btn slim" type="button" data-act="page" data-dir="1" ${state.page >= pages ? "disabled" : ""}>Sonraki</button>
    </div>`}
    ${state.sheet === "veresiye" ? `
    <div class="entry-grid">
      <div class="cell" data-act="open-member-picker"><span class="lbl">Yakını <kbd>F12</kbd></span><strong>${esc(selectedMemberName())}</strong></div>
      <div class="cell" data-act="open-template-picker">
        <span class="lbl">İçerik <kbd>F8</kbd></span>
        <strong>${esc(state.entry.content || "Seçin")}</strong>
        <button class="plus" type="button" data-act="add-template-form" title="Yeni kalıp">+</button>
      </div>
      <label class="cell"><span class="lbl">Tutar</span><input id="tutar" data-money data-enter="save" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(state.entry.tutar || "")}"></label>
      <label class="cell"><span class="lbl">Yuvarlanmış</span><input id="yuvarlanmis" data-money data-round data-enter="save" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(state.entry.yuvarlanmis || "")}"></label>
      <div class="cell"><span class="lbl">Yuvarlanan</span><strong id="yuvarlanan">0,00</strong></div>
    </div>
    <div class="toolbar">
      <label><span>Veresiye tarihi</span><input id="olay-tarihi" type="date" value="${esc(state.entry.veresiyeTarihi || istanbulToday())}" data-enter="save"></label>
      <label><span>Hatırlatma (gün)</span><input id="remind" value="${esc(remindGun)}" data-enter="save"></label>
      <p class="muted" id="remind-date">Hatırlatma: ${esc(formatYmd(remind))}</p>
      <button class="btn slim primary" type="button" data-act="save-veresiye">Kaydet (Enter)</button>
    </div>` : ""}
    ${state.sheet === "tahsilat" ? `
    <div class="panel">
      <div class="choices">
        ${channelChoice("nakit", "Nakit")}
        ${channelChoice("kredi", "Kredi")}
        ${channelChoice("eft", "EFT / Havale")}
        ${channelChoice("iade", "İade")}
      </div>
      <label><span>Tahsilat tarihi</span><input id="olay-tarihi" type="date" value="${esc(state.entry.tahsilatTarihi || istanbulToday())}" data-enter="pay"></label>
      <label><span>${state.payChannel === "iade" ? "İade tutarı" : "Alınan tutar"}</span><input id="tahsilat" data-money data-enter="pay" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(state.entry.tahsilat || "")}"></label>
      ${state.payChannel === "iade" ? "" : `<div class="choices">
        ${choice("", "Kalan dursun")}
        ${choice("yuvarlama", "Yuvarlama ile kapat")}
        ${choice("iskonto", "İskonto ile kapat")}
      </div>
      <label><span>Yuvarlama / iskonto</span><input id="writeoff" data-money data-enter="pay" value="${esc(state.entry.writeoff || "0,00")}"></label>`}
      <p id="pay-after">İşlem sonrası kalan: ${money(customer.balance)} TL</p>
      <button class="btn slim primary" type="button" data-act="save-tahsilat">Kaydet</button>
    </div>` : ""}
    <p class="error" id="form-error"></p>`;
}

function analizPaneli() {
  const bugun = istanbulToday();
  if (!state.analiz.to) state.analiz.to = bugun;
  const gruplar = [
    ["gun", "Gün gün"],
    ["hafta", "Haftalık"],
    ["ay", "Aylık"],
    ["yil", "Yıllık"],
  ];
  return `
    <section class="analiz" id="analiz-panel">
      <div class="analiz-arac">
        <label><span>Başlangıç</span><input id="analiz-from" type="date" value="${esc(state.analiz.from)}"></label>
        <label><span>Bitiş</span><input id="analiz-to" type="date" value="${esc(state.analiz.to)}"></label>
        <button class="btn slim" type="button" data-act="analiz-goster">Göster</button>
        <button class="btn slim" type="button" data-act="analiz-tum">Tüm zamanlar</button>
        <div class="analiz-grup">
          ${gruplar.map(([id, ad]) => `<button class="btn slim ${state.analiz.grup === id ? "on" : ""}" type="button" data-act="analiz-grup" data-grup="${id}">${ad}</button>`).join("")}
        </div>
      </div>
      <div id="analiz-sonuc"><p class="muted">Hesaplanıyor…</p></div>
    </section>`;
}

function eksenYazisi(item) {
  const key = String(item.key || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return { ust: `${key.slice(8, 10)}.${key.slice(5, 7)}`, alt: key.slice(0, 4) };
  return { ust: item.label || key, alt: "" };
}

function cubukGrafik(cubuklar) {
  const liste = cubuklar.length ? cubuklar : [{ key: "", label: "", veresiye: 0, tahsilat: 0, iskonto: 0 }];
  const max = Math.max(1, ...liste.flatMap((item) => [item.veresiye, item.tahsilat, item.iskonto]));
  const count = liste.length;
  const gunluk = liste.some((item) => /^\d{4}-\d{2}-\d{2}$/.test(String(item.key || "")));
  const left = 112;
  const top = 18;
  const bottom = gunluk ? 52 : 40;
  const plotH = 220;
  const slot = gunluk ? 58 : (count > 12 ? 72 : 86);
  const width = left + count * slot + 20;
  const height = top + plotH + bottom;
  const barW = Math.max(4, Math.min(16, (slot - 16) / 3));
  const y = (value) => top + plotH - (value / max) * plotH;
  const bars = [];
  const labels = [];
  liste.forEach((item, index) => {
    const x0 = left + index * slot + (slot - barW * 3 - 4) / 2;
    const yazi = eksenYazisi(item);
    [["veresiye", item.veresiye, "#e24b4b"], ["tahsilat", item.tahsilat, "#2ea043"], ["iskonto", item.iskonto, "#f5c518"]].forEach((series, seriesIndex) => {
      const boy = (series[1] / max) * plotH;
      const x = x0 + seriesIndex * (barW + 2);
      bars.push(`<rect x="${x.toFixed(1)}" y="${(top + plotH - boy).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, boy).toFixed(1)}" fill="${series[2]}"><title>${esc(yazi.alt ? `${yazi.ust}.${yazi.alt}` : yazi.ust)} ${esc(money(series[1]))} TL</title></rect>`);
    });
    const lx = (left + index * slot + slot / 2).toFixed(1);
    const taban = top + plotH + 16;
    labels.push(`<text x="${lx}" y="${taban}" text-anchor="middle" fill="#f0f3f6" font-size="12" font-family="Segoe UI, sans-serif">${esc(yazi.ust)}${yazi.alt ? `<tspan x="${lx}" dy="15" fill="#f5c518" font-size="11">${esc(yazi.alt)}</tspan>` : ""}</text>`);
  });
  const axis = [0, 0.5, 1].map((part) => {
    const value = Math.round(max * part);
    const yy = y(value).toFixed(1);
    return `<line x1="${left}" y1="${yy}" x2="${width - 12}" y2="${yy}" stroke="#3d4654"/><text x="${left - 10}" y="${yy}" text-anchor="end" dominant-baseline="middle" fill="#f0f3f6" font-size="13" font-family="Segoe UI, sans-serif">${esc(money(value))}</text>`;
  }).join("");
  return `<svg class="analiz-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">${axis}${bars.join("")}${labels.join("")}</svg>`;
}

function odemeSeridi(from, to, gunler) {
  if (!from || !to || from > to) return "";
  const span = Math.max(1, daysBetween(from, to));
  const width = 420;
  const dots = (gunler || []).slice(0, 80).map((gun) => {
    const x = 8 + (daysBetween(from, gun) / span) * (width - 16);
    return `<circle cx="${x.toFixed(1)}" cy="18" r="4" fill="#2ea043"><title>${esc(formatYmd(gun))}</title></circle>`;
  }).join("");
  return `<svg class="analiz-serit" viewBox="0 0 ${width} 36" width="100%" height="36" role="img"><line x1="8" y1="18" x2="${width - 8}" y2="18" stroke="#2d3544"/>${dots}</svg>`;
}

function analizRaporu(data) {
  const ozet = data.ozet || {};
  const geri = ozet.ortGeriGun == null
    ? "Bu aralıkta ölçülecek veresiye yok."
    : `Veresiyeler ortalama ${ozet.ortGeriGun} günde kapanıyor. Ödenmeyen kısım aralığın sonuna kadar bekliyor sayılır.`;
  const odeme = ozet.odemeGunSayisi
    ? `Ödemeler ${esc(formatYmd(ozet.odemeIlk))} ile ${esc(formatYmd(ozet.odemeSon))} arasında, ${ozet.odemeGunSayisi} ayrı günde yapılmış.`
    : "Bu aralıkta tahsilat yok.";
  const not = data.kisit ? `<p class="muted">Gün gün grafik son 366 günü çizer. Başlangıç: ${esc(formatYmd(data.cizimBaslangic))}.</p>` : "";
  return `
    <div class="analiz-sag">
      <h3>Analiz raporu</h3>
      <p>${yildizHtml(ozet.kademe, yildizAciklama(ozet.kademe, "Seçilen aralık"))} ${puanHtml(ozet.onluk)} ${ozet.kademe == null ? "Bu aralıkta veresiye olmadığı için yıldız yok." : `<span class="muted">${ozet.kademe} / 25 kademe. Ortalama vade ve tutar birlikte, bu aralıktaki diğer müşterilere göre.</span>`}</p>
      <p>Veresiye ${esc(money(ozet.veresiye))} TL · Tahsilat ${esc(money(ozet.tahsilat))} TL · İskonto ${esc(money(ozet.iskonto))} TL</p>
      <p>Günlük ortalama veresiye ${esc(money(ozet.ortGun))} TL</p>
      <p>Aylık ortalama veresiye ${esc(money(ozet.ortAy))} TL</p>
      <p>Yıllık ortalama veresiye ${esc(money(ozet.ortYil))} TL</p>
      <p>${geri}</p>
      <p>${odeme}</p>
      ${odemeSeridi(data.from, data.to, ozet.odemeGunleri)}
      <p class="muted">Yeşil noktalar tahsilat günleridir. Adın sağındaki yıldız tüm zamanlara göredir.</p>
      ${not}
    </div>`;
}

async function cizAnaliz() {
  const hedef = $("#analiz-sonuc");
  if (!hedef || !state.card) return;
  const from = $("#analiz-from")?.value || state.analiz.from;
  const to = $("#analiz-to")?.value || state.analiz.to || istanbulToday();
  state.analiz.from = from;
  state.analiz.to = to;
  if (!from || !to || from > to) {
    hedef.innerHTML = `<p class="error">Başlangıç tarihi bitişten sonra olamaz.</p>`;
    return;
  }
  try {
    const data = await api(`/api/customers/${state.card.customer.id}/analiz?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&grup=${encodeURIComponent(state.analiz.grup)}`);
    const bos = !(data.cubuklar || []).some((item) => item.veresiye || item.tahsilat || item.iskonto);
    const cubuk = cubukGrafik(data.cubuklar || []);
    hedef.innerHTML = `<div class="analiz-yan"><div class="analiz-sol"><div class="analiz-lejant"><span class="lej veresiye">Veresiye</span><span class="lej tahsilat">Tahsilat</span><span class="lej iskonto">İskonto</span></div><div class="analiz-kaydir">${cubuk}</div>${bos ? `<p class="muted">Bu aralıkta veresiye, tahsilat veya iskonto yok.</p>` : ""}</div>${analizRaporu(data)}</div>`;
  } catch (error) {
    hedef.innerHTML = `<p class="error">${esc(error.message)}</p>`;
  }
}

function taslakDomdan() {
  const tutar = $("#tutar");
  const yuvarlanmis = $("#yuvarlanmis");
  const remind = $("#remind");
  const tahsilat = $("#tahsilat");
  const writeoff = $("#writeoff");
  const olay = $("#olay-tarihi");
  if (tutar) state.entry.tutar = tutar.value;
  if (yuvarlanmis) state.entry.yuvarlanmis = yuvarlanmis.value;
  if (remind) state.entry.remindDays = remind.value;
  if (tutar && olay) state.entry.veresiyeTarihi = olay.value;
  if (tahsilat) state.entry.tahsilat = tahsilat.value;
  if (writeoff) state.entry.writeoff = writeoff.value;
  if (tahsilat && olay) state.entry.tahsilatTarihi = olay.value;
}

function ekstreCiz() {
  const view = $("#view");
  if (!view) return;
  taslakDomdan();
  view.innerHTML = ekstreView();
  syncMoney();
  syncPay();
}

function tutarOdak(id) {
  const alan = document.getElementById(id);
  if (!alan) return;
  alan.focus();
  const virgul = alan.value.indexOf(",");
  const yer = virgul === -1 ? alan.value.length : virgul;
  alan.setSelectionRange(yer, yer);
}

function veresiyeTaslagiSil() {
  state.entry.tutar = "";
  state.entry.yuvarlanmis = "";
  state.entry.remindDays = "30";
  state.entry.veresiyeTarihi = "";
  state.entry.autoRound = true;
}

function tahsilatTaslagiSil() {
  state.entry.tahsilat = "";
  state.entry.writeoff = "";
  state.entry.tahsilatTarihi = "";
}

function tutarTaslagiSil() {
  veresiyeTaslagiSil();
  tahsilatTaslagiSil();
}

function channelChoice(channel, label) {
  return `<button type="button" class="choice ${state.payChannel === channel ? "active" : ""}" data-act="pay-channel" data-channel="${channel}">${label}</button>`;
}

async function homeView() {
  const home = await api("/api/home");
  const badge = $("#pending-badge");
  if (badge) {
    badge.hidden = home.pendingCount < 1;
    badge.textContent = String(home.pendingCount);
  }
  uyariRozeti(home);
  const backup = home.backup.lastSlot ? formatYmd(home.backup.lastSlot) : "henüz yok";
  return `
    <section class="home">
      <div class="hero">
        <h1>Veresiye</h1>
        <p>Hasta, telefon veya not yazın. Enter ile karta geçilir.</p>
        <input id="home-search" placeholder="Hasta, telefon veya not ara" autofocus>
        <div id="home-results" class="results"></div>
        <p class="muted">Son akşam yedeği: ${esc(backup)} · Kayıtlı yedek ${home.backup.count} / 30</p>
      </div>
      <div class="cards">
        ${dash("Bugünün veresiyesi", money(home.totals.veresiye) + " TL", "#58a6ff", "gunsonu")}
        ${dash("Bugünün tahsilatı", money(home.totals.tahsilat) + " TL", "#2ea043", "gunsonu")}
        ${dash("Yuvarlama", money(home.totals.yuvarlama) + " TL", "#d29922", "gunsonu")}
        ${dash("Vadesi gelen", String(home.dueCount), "#f97316", "reminders")}
      </div>
    </section>`;
}

function dash(title, value, color, act) {
  return `<button class="dcard" type="button" data-act="${act}" style="border-left-color:${color}"><div class="k">${esc(title)}</div><div class="v" style="color:${color}">${esc(value)}</div></button>`;
}

async function hastaView() {
  const data = await api("/api/customers");
  return `
    <div class="page-head"><h2>Hasta kartı</h2><button class="btn primary" type="button" data-act="new-patient">Yeni hasta</button></div>
    <div class="split">
      <div class="panel">
        <input id="hasta-search" placeholder="Ad, telefon, not">
        <div id="hasta-list">${customerButtons(data.customers)}</div>
      </div>
      <div id="hasta-detail">${state.card ? cardHtml(state.card) : '<div class="panel muted">Soldan hasta seçin veya yeni hasta açın.</div>'}</div>
    </div>`;
}

function customerButtons(customers, query = "") {
  const lines = customers.flatMap((item) => searchResultLines(item, query).map((line) => ({ ...line, item })));
  if (!lines.length) return `<p class="muted">Kayıt yok.</p>`;
  return lines.map((line) => `
    <button class="list-item" type="button" data-act="open-customer" data-id="${line.id}">
      <strong>${esc(line.label)}</strong><br>
      <small>${esc(line.item.phoneDisplay)} · Kalan ${money(line.item.balance)} TL</small>
      ${line.item.note ? `<br><small>${esc(line.item.note)}</small>` : ""}
    </button>`).join("");
}

function cardHtml(data) {
  const customer = data.customer;
  const balance = customer.balance;
  const phoneOk = validPhone(customer.phone);
  const phoneText = phoneOk ? customer.phoneDisplay : "Telefon yok";
  return `
    <div class="panel">
      <div class="page-head">
        <div><h2>${esc(customer.name)}</h2><div>${esc(phoneText)}</div></div>
        <div class="balance ${balance === 0 ? "zero" : ""}">${money(balance)} TL</div>
      </div>
      ${phoneOk ? "" : `<p class="muted phone-hint">Telefon kayıtlı değil. İsterseniz Hasta Düzelt ile ekleyebilirsiniz.</p>`}
      ${patientFacts(customer, false)}
      <div class="toolbar">
        <button class="btn" type="button" data-act="edit-patient">Hasta Düzelt</button>
      </div>
      <label><span>Hasta Hatırlama Notu</span>
        <input id="note" value="${esc(customer.note)}" placeholder="örnek: mahalle bakkalı">
      </label>
      <button class="btn" type="button" data-act="save-note">Hatırlama notunu kaydet</button>
      <div class="chips">
        <span class="chip">Kart sahibi</span>
        ${yakinCipsleri(customer)}
        <button class="btn" type="button" data-act="add-member-form">+ Yakın</button>
      </div>
      ${customer.byPerson?.length ? `<p>${customer.byPerson.map((person) => `${esc(person.name)}: ${money(person.veresiye)} TL`).join(" · ")}</p>` : ""}
      <div class="toolbar">
        <label><span>Başlangıç</span><input id="from" type="date"></label>
        <label><span>Bitiş</span><input id="to" type="date"></label>
        <button class="btn" type="button" data-act="filter-card">Göster</button>
        <button class="btn primary" type="button" data-act="nav" data-view="veresiye">Veresiye yaz (F2)</button>
        <button class="btn" type="button" data-act="nav" data-view="tahsilat">Tahsilat al</button>
      </div>
      ${movementTable(data.movements)}
    </div>`;
}

function sheetRows(rows) {
  const list = rows || [];
  const hosts = new Map();
  for (const row of list) {
    if (row.type === "iskonto") continue;
    const bucket = hosts.get(row.createdAt) || [];
    bucket.push(row);
    hosts.set(row.createdAt, bucket);
  }
  const hidden = new Set();
  const extras = new Map();
  for (const row of list) {
    if (row.type !== "iskonto") continue;
    const bucket = hosts.get(row.createdAt) || [];
    const host = bucket.find((item) => item.type === "tahsilat") || bucket[0];
    if (!host) continue;
    hidden.add(row.id);
    const bag = extras.get(host.id) || { iskontoKurus: 0, pending: false };
    bag.iskontoKurus += Number(row.amountKurus || 0);
    bag.pending = bag.pending || Boolean(row.pending);
    extras.set(host.id, bag);
  }
  return list.filter((row) => !hidden.has(row.id)).map((row) => {
    const extra = extras.get(row.id);
    const iskontoKurus = extra
      ? extra.iskontoKurus
      : (row.type === "iskonto" ? Number(row.amountKurus || 0) : Number(row.iskontoKurus || 0));
    return { ...row, iskontoKurus, pending: Boolean(row.pending || extra?.pending) };
  });
}

function toneOf(type) {
  if (type === "veresiye" || type === "iade") return "out";
  if (type === "tahsilat") return "in";
  if (type === "yuvarlama" || type === "iskonto") return "adj";
  return "";
}

function moneyCell(text, tone) {
  if (text == null) return `<td class="muted">—</td>`;
  return `<td class="${tone ? `money-${tone}` : ""}">${text}</td>`;
}

function yakinCipsleri(customer) {
  return (customer.family || []).map((member) => `<span class="chip">${esc(member.relation)}: ${esc(member.name)}<button class="chip-x" type="button" data-act="sil-yakin" data-id="${member.id}" data-name="${esc(member.name)}" title="Yakını sil">×</button></span>`).join("");
}

function sheetTotalRow(balance) {
  const owe = balance > 0;
  return `<tfoot><tr class="sheet-total"><td colspan="6">${owe ? "Kalan borç" : "Borç yok"}</td><td colspan="6" class="total-amount ${owe ? "money-out" : "money-in"}">${money(balance)} TL</td></tr></tfoot>`;
}

function movementTable(rows, balance) {
  const list = sheetRows(rows);
  const foot = Number.isFinite(balance) ? sheetTotalRow(balance) : "";
  if (!list.length && !foot) return `<p class="muted">Bu aralıkta hareket yok.</p>`;
  const pasif = Boolean(state.card?.customer?.pasif);
  return `<table class="sheet"><thead><tr><th></th><th>İşlem tarihi</th><th>Veresiye / tahsilat tarihi</th><th>Yakın</th><th>İşlem</th><th>İçerik</th><th>Veresiye</th><th>Tahsilat</th><th>Yuvarlanmış</th><th>Yuvarlanan</th><th>İskonto</th><th></th></tr></thead><tbody>
    ${list.map((row) => `<tr class="${pasif ? "pasif" : ""}">
      <td><input class="aktar-kutu" type="checkbox" data-id="${row.id}" aria-label="Aktarmak için seç"></td>
      <td>${esc(formatStamp(row.createdAt))}${row.pending ? ' <span class="tag">onay</span>' : ""}</td>
      <td>${esc(formatYmd(row.olayTarihi || ""))}</td>
      <td>${esc(yakinYazisi(row))}</td>
      <td class="money-${toneOf(row.type)}">${esc(row.typeLabel)}</td>
      <td>${esc(row.content)}${row.icerikNotu ? `<span class="icerik-notu">${esc(row.icerikNotu)}</span>` : ""}</td>
      ${moneyCell(row.type === "veresiye" ? money(row.amountKurus) : null, "out")}
      ${moneyCell(row.type === "tahsilat" || row.type === "iade" ? money(row.amountKurus) : null, row.type === "iade" ? "out" : "in")}
      ${moneyCell(row.type === "veresiye" ? money(row.roundedKurus) : null, "out")}
      ${moneyCell(row.type === "veresiye" ? money(row.roundingKurus) : (row.type === "yuvarlama" ? money(row.amountKurus) : null), "adj")}
      ${moneyCell(row.iskontoKurus ? money(row.iskontoKurus) : null, "adj")}
      <td class="row-actions">
        <button class="btn slim" type="button" data-act="edit-movement" data-id="${row.id}">Düzelt</button>
        <button class="btn slim danger" type="button" data-act="delete-movement" data-id="${row.id}">Sil</button>
      </td>
    </tr>`).join("") || `<tr><td colspan="12" class="muted">Bu aralıkta hareket yok.</td></tr>`}
  </tbody>${foot}</table>`;
}

function veresiyeView() {
  const ready = Boolean(state.card);
  const remind = addDaysYmd(istanbulToday(), 30);
  return `
    <div class="page-head"><h2>Veresiye</h2><button class="btn" type="button" data-act="open-customer-picker">Hasta değiştir (F9)</button></div>
    <div class="entry-grid">
      <div class="cell" data-act="open-customer-picker">
        <span class="lbl">Kart sahibi <kbd>F9</kbd></span>
        <strong>${esc(ready ? customerName() : "Hasta seçin")}</strong>
        <button class="plus" type="button" data-act="add-member-form" title="Yakın ekle">+</button>
      </div>
      <div class="cell" data-act="open-member-picker">
        <span class="lbl">Yakını <kbd>F12</kbd></span>
        <strong>${esc(selectedMemberName())}</strong>
      </div>
      <div class="cell" data-act="open-template-picker">
        <span class="lbl">Veresiye içeriği <kbd>F8</kbd></span>
        <strong>${esc(state.entry.content || "Seçin")}</strong>
        <button class="plus" type="button" data-act="add-template-form" title="Yeni kalıp">+</button>
      </div>
      <label class="cell"><span class="lbl">Tutar</span><input id="tutar" data-money data-enter="save" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
      <label class="cell"><span class="lbl">Yuvarlanmış tutar</span><input id="yuvarlanmis" data-money data-round data-enter="save" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
      <div class="cell"><span class="lbl">Yuvarlanan miktar</span><strong id="yuvarlanan">0,00</strong></div>
    </div>
    <div class="toolbar">
      <label><span>Hatırlatma (gün)</span><input id="remind" value="30" data-enter="save"></label>
      <p class="muted" id="remind-date">Hatırlatma: ${esc(formatYmd(remind))}</p>
      <button class="btn primary" type="button" data-act="save-veresiye">Kaydet (Enter)</button>
    </div>
    <p class="error" id="form-error"></p>
    <div id="veresiye-history">${ready ? movementTable(state.card.movements) : ""}</div>`;
}

function tahsilatView() {
  const balance = state.card?.customer.balance || 0;
  return `
    <div class="page-head"><h2>Tahsilat</h2><button class="btn" type="button" data-act="open-customer-picker">Hasta seç (F9)</button></div>
    <div class="panel">
      <h2>${esc(customerName() || "Hasta seçilmedi")}</h2>
      <div class="balance ${balance === 0 ? "zero" : ""}" id="pay-balance">${money(balance)} TL</div>
      <label><span>Alınan tutar</span><input id="tahsilat" data-money data-enter="save" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
      <div class="choices">
        ${choice("", "Sadece tahsilat")}
        ${choice("yuvarlama", "Yuvarlama ile kapat")}
        ${choice("iskonto", "İskonto ile kapat")}
      </div>
      <label><span>Yuvarlama / iskonto tutarı</span><input id="writeoff" data-money value="0,00"></label>
      <p id="pay-after">İşlem sonrası kalan: ${money(balance)} TL</p>
      <button class="btn primary" type="button" data-act="save-tahsilat">Tahsilatı kaydet (Enter)</button>
      <p class="error" id="form-error"></p>
    </div>`;
}

function choice(mode, label) {
  return `<button type="button" class="choice ${state.payMode === mode ? "active" : ""}" data-act="pay-mode" data-mode="${mode}">${label}</button>`;
}

function raporKapsami(auditOnly) {
  return auditOnly ? (state.islemScope || "all") : state.scope;
}

function raporTarihleri(auditOnly) {
  return auditOnly
    ? [state.islemFrom || "", state.islemTo || ""]
    : [state.from || "", state.to || ""];
}

async function reportView(auditOnly) {
  if (auditOnly && !state.islemBolum) return islemPadleri();
  if (!auditOnly && !state.gunsonuBolum) return gunsonuPadleri();
  const bugun = istanbulToday();
  const scope = raporKapsami(auditOnly);
  const [from, to] = raporTarihleri(auditOnly);
  const tarihliBolum = !auditOnly || ["islem", "ozet", "hatirlatma", "denetim"].includes(state.islemBolum);
  const tarihHatasi = tarihliBolum && scope === "custom" && from && to && from > to;
  const tarihEksik = tarihliBolum && scope === "custom" && (!from || !to);
  let data = { movements: [], customers: [], pasifler: [], geriye: [], hatirlatmalar: [], totals: {} };
  let auditRows = auditOnly ? [] : null;
  let yuklemeHatasi = "";
  if (!tarihHatasi && !tarihEksik) {
    try {
      const params = new URLSearchParams({ scope });
      if (scope === "custom") {
        params.set("from", from);
        params.set("to", to);
      }
      const path = auditOnly ? `/api/ledger?${params}` : `/api/report?${params}`;
      data = await api(path);
      if (auditOnly && (state.islemBolum === "denetim" || state.islemBolum === "islem")) auditRows = (await api(`/api/audit?${params}`)).rows;
    } catch (error) {
      yuklemeHatasi = error.message;
    }
  }
  const scopes = auditOnly
    ? [["all", "Tüm zamanlar"], ["today", "Bugün"], ["custom", "Tarih aralığı"]]
    : [["today", "Bugün"], ["month", "Bu ay"], ["all", "Tüm zamanlar"], ["custom", "Tarih aralığı"]];
  const uyari = tarihHatasi
    ? "Başlangıç tarihi bitişten sonra olamaz. Tarihleri düzeltip yeniden gösterin."
    : (yuklemeHatasi || (tarihEksik ? "Başlangıç ve bitiş tarihini seçin." : ""));
  const tarihCubugu = `
    <div class="choices">${scopes.map(([id, label]) => `<button type="button" class="choice ${scope === id ? "active" : ""}" data-act="scope" data-scope="${id}">${label}</button>`).join("")}</div>
    ${scope === "custom" ? `<div class="toolbar"><label><span>Başlangıç</span><input id="from" type="date" value="${esc(from || bugun)}"></label><label><span>Bitiş</span><input id="to" type="date" value="${esc(to || bugun)}"></label><button class="btn" type="button" data-act="apply-scope">Göster</button><button class="btn" type="button" data-act="scope" data-scope="today">Geri</button></div>` : ""}
    ${uyari ? `<p class="error">${esc(uyari)}</p>` : ""}`;
  if (!auditOnly) return gunsonuBolumSayfasi(data, uyari, tarihCubugu);
  return islemBolumSayfasi(data, auditRows, uyari, tarihCubugu);
}

const REPORT_KINDS = [
  ["veresiye", "Veresiye", "#58a6ff"],
  ["tahsilat", "Tahsilat", "#2ea043"],
  ["iade", "İade", "#f85149"],
  ["iskonto", "İskonto", "#a371f7"],
  ["yuvarlama", "Yuvarlama", "#d29922"],
];

function reportRangeLabel() {
  const today = istanbulToday();
  const auditOnly = state.view === "islem";
  const scope = raporKapsami(auditOnly);
  const [from, to] = raporTarihleri(auditOnly);
  if (scope === "all") return "Tüm zamanlar";
  if (scope === "month") return `${formatYmd(monthStart(today))} – ${formatYmd(today)}`;
  if (scope === "custom") return `${formatYmd(from || today)} – ${formatYmd(to || today)}`;
  return formatYmd(today);
}

function rowsOf(rows, kind) {
  return rows.filter((row) => row.type === kind);
}

function sumRows(rows) {
  return rows.reduce((sum, row) => sum + Number(row.amountKurus || 0), 0);
}

function periodEffect(rows) {
  const amount = (kind) => sumRows(rowsOf(rows, kind));
  return amount("veresiye") + amount("iade") - amount("tahsilat") - amount("iskonto") - amount("yuvarlama");
}

function pasifRaporu(rows) {
  const toplam = rows.reduce((sum, row) => sum + Number(row.balance || 0), 0);
  const body = rows.length
    ? rows.map((row) => `<tr class="pasif"><td>${esc(row.name)}</td><td>${esc(row.sebep || "")}${row.not ? ` · ${esc(row.not)}` : ""}</td><td>${esc(formatStamp(row.at))}</td><td class="amount">${money(row.balance)} TL</td></tr>`).join("")
    : `<tr><td colspan="4">Pasif kart yok.</td></tr>`;
  return `<section><h3>Pasife Alınanlar</h3><table><thead><tr><th>Hasta</th><th>Gerekçe</th><th>Pasif tarihi</th><th>Ekstre toplamı</th></tr></thead><tbody>${body}</tbody></table><p>Kart adedi: ${rows.length} · Ekstre toplamı: ${money(toplam)} TL</p></section>`;
}

function categoryBlock(kind, label, rows) {
  const list = rowsOf(rows, kind);
  const veresiye = kind === "veresiye";
  const head = veresiye
    ? "<th>Hasta</th><th>Tarih</th><th>Açıklama</th><th>Girilen</th><th>Giriş yuvarlaması</th><th>Tutar</th>"
    : "<th>Hasta</th><th>Tarih</th><th>Açıklama</th><th>Tutar</th>";
  const body = list.length
    ? list.map((row) => veresiye
      ? `<tr><td>${esc(row.customerName)}</td><td>${esc(formatStamp(row.createdAt))}</td><td>${esc(row.content || "")}</td><td class="amount">${money(row.enteredKurus)}</td><td class="amount">${money(row.entryRoundingKurus)}</td><td class="amount">${money(row.amountKurus)}</td></tr>`
      : `<tr><td>${esc(row.customerName)}</td><td>${esc(formatStamp(row.createdAt))}</td><td>${esc(row.content || "")}</td><td class="amount">${money(row.amountKurus)}</td></tr>`).join("")
    : `<tr><td colspan="${veresiye ? 6 : 4}">Bu aralıkta kayıt yok.</td></tr>`;
  return `<section><h3>${esc(label)}</h3><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><p>İşlem adedi: ${list.length} · Toplam: ${money(sumRows(list))} TL</p></section>`;
}

function reportSummary(rows) {
  const lines = REPORT_KINDS.map(([id, label]) => {
    const list = rowsOf(rows, id);
    return `<p>${esc(label)}: ${list.length} işlem · ${money(sumRows(list))} TL</p>`;
  }).join("");
  return `<h3>Genel özet</h3>${lines}<p><strong>Dönem Bakiye Etkisi: ${money(periodEffect(rows))} TL</strong></p>`;
}

function ledgerSummary(rows) {
  const lines = REPORT_KINDS.map(([id, label]) => {
    const list = rowsOf(rows, id);
    return `<p>${esc(label)}: ${list.length} işlem · ${money(sumRows(list))} TL</p>`;
  }).join("");
  return `<h3>Genel özet</h3><p>Toplam hareket: ${rows.length}</p>${lines}`;
}

function ledgerTable(rows) {
  const body = rows.length
    ? rows.map((row) => {
      const veresiye = row.type === "veresiye";
      return `<tr><td>${esc(formatStamp(row.createdAt))}</td><td>${esc(formatYmd(row.olayTarihi || ""))}</td><td>${esc(row.customerName)}</td><td>${esc(row.typeLabel || row.type)}</td><td>${esc(row.content || "")}${row.icerikNotu ? `<span class="icerik-notu">${esc(row.icerikNotu)}</span>` : ""}</td><td class="amount">${money(row.amountKurus)}</td><td class="amount">${veresiye ? money(row.enteredKurus) : ""}</td><td class="amount">${veresiye ? money(row.entryRoundingKurus) : ""}</td><td>${esc(row.userName || "")}</td></tr>`;
    }).join("")
    : `<tr><td colspan="9">Bu aralıkta kayıt yok.</td></tr>`;
  return `<table><thead><tr><th>İşlem tarihi</th><th>Veresiye / tahsilat tarihi</th><th>Hasta</th><th>İşlem türü</th><th>Açıklama</th><th>Tutar</th><th>Girilen</th><th>Giriş yuvarlaması</th><th>İşlemi yapan</th></tr></thead><tbody>${body}</tbody></table>`;
}

function geriyeBolumu(rows) {
  state.geriyeKayitlari = rows;
  if (!state.me?.ownerDesk) return `<p class="muted">Bu liste ana makinada görünür.</p>`;
  if (!rows.length) return `<p class="muted">Görülmemiş geriye dönük kayıt yok.</p>`;
  return `<p class="muted">Satıra tıklayınca işlemin ayrıntısı açılır.</p><table><thead><tr><th>Hasta</th><th>İşlem</th><th>İçerik</th><th>Veresiye / tahsilat tarihi</th><th>İşlem tarihi</th><th>Yazan</th>${gorulduBaslik("geriye")}</tr></thead><tbody>
    ${rows.map((row) => `<tr class="geriye-satir" data-act="geriye-oku" data-id="${row.id}"><td>${esc(row.customerName)}</td><td>${esc(row.typeLabel)}</td><td>${esc(row.content || "")}</td><td>${esc(formatYmd(row.olayTarihi))}</td><td>${esc(formatStamp(row.createdAt))}</td><td>${esc(row.createdBy || "")}</td><td><label class="checkline" data-act="geriye-goruldu" data-id="${row.id}"><input type="checkbox" data-id="${row.id}"> Görüldü</label></td></tr>`).join("")}
  </tbody></table>`;
}

function pasifBolumu(rows) {
  if (!state.me?.ownerDesk) return `<p class="muted">Bu liste ana makinada görünür.</p>`;
  if (!rows.length) return `<p class="muted">Görülmemiş pasif kart yok.</p>`;
  return `<table><thead><tr><th>Hasta</th><th>Gerekçe</th><th>Pasif tarihi</th><th>Yazan</th>${gorulduBaslik("pasif")}</tr></thead><tbody>
    ${rows.map((row) => `<tr class="pasif"><td>${esc(row.name)}</td><td>${esc(row.sebep || "")}${row.not ? ` · ${esc(row.not)}` : ""}</td><td>${esc(formatStamp(row.at))}</td><td>${esc(row.byName || "")}</td><td><label class="checkline"><input type="checkbox" data-act="pasif-goruldu" data-id="${row.id}"> Görüldü</label></td></tr>`).join("")}
  </tbody></table>`;
}

function hatirlatmaHedefYazi(row) {
  return (row.hedefler || []).map((hedef) => `${hedef.machine} · ${hedef.kisi}`).join(", ") || "—";
}

function hatirlatmaTablosu(rows) {
  state.hatirlatmaKayitlari = rows;
  if (!rows.length) return `<p class="muted">Hatırlatma yok.</p>`;
  return `<table><thead><tr><th>Metin</th><th>Yazan</th><th>Gönderilen</th><th>Zaman</th></tr></thead><tbody>
    ${rows.map((row) => `<tr class="hatirlatma-satir" data-act="hatirlatma-oku" data-id="${row.id}"><td class="hatirlatma-kisa">${row.silindi ? `<strong>Silindi.</strong> ` : ""}${esc(row.note || "")}</td><td>${esc(row.author || "")}</td><td>${esc(hatirlatmaHedefYazi(row))}</td><td>${esc(formatStamp(row.remindAt || row.silinme))}</td></tr>`).join("")}
  </tbody></table>`;
}

function hatirlatmaBolumu(rows) {
  if (!state.me?.ownerDesk) return `<p class="muted">Bu liste ana makinada görünür.</p>`;
  return `<p class="muted">Bu aralıktaki hatırlatmalar ve silinenler. Satıra tıklayınca metnin tamamı açılır.</p>${hatirlatmaTablosu(rows)}`;
}

function aktifBolumu(rows) {
  if (!state.me?.ownerDesk) return `<p class="muted">Bu liste ana makinada görünür.</p>`;
  if (!rows.length) return `<p class="muted">Görülmemiş yeniden açılan kart yok.</p>`;
  return `<table><thead><tr><th>Hasta</th><th>Yazan</th><th>Makina</th><th>Zaman</th>${gorulduBaslik("aktif")}</tr></thead><tbody>
    ${rows.map((row) => `<tr><td>${esc(row.customerName || "")}<br><small>${esc(row.ozet || "")}</small></td><td>${esc(row.userName || "")}</td><td>${esc(row.machine || "")}</td><td>${esc(formatStamp(row.at))}</td><td><label class="checkline" data-act="aktif-goruldu" data-id="${row.id}"><input type="checkbox" data-id="${row.id}"> Görüldü</label></td></tr>`).join("")}
  </tbody></table>`;
}

function openGeriyeDetay(id) {
  const row = (state.geriyeKayitlari || []).find((item) => String(item.id) === String(id));
  if (!row) return;
  const icerik = [row.content || "", row.icerikNotu || ""].filter(Boolean).join(" · ") || "—";
  state.modal = "geriye-detay";
  openModal(`
    <h3>Geriye dönük işlem</h3>
    <p><strong>Hasta:</strong> ${esc(row.customerName || "")}</p>
    <p><strong>İşlem:</strong> ${esc(row.typeLabel || row.type || "")}</p>
    <p><strong>İçerik:</strong> ${esc(icerik)}</p>
    <p><strong>Yakın:</strong> ${esc(row.memberName || "—")}</p>
    <p><strong>Tutar:</strong> ${money(row.amountKurus)} TL</p>
    <p><strong>Veresiye / tahsilat tarihi:</strong> ${esc(formatYmd(row.olayTarihi || ""))}</p>
    <p><strong>İşlemin yazıldığı zaman:</strong> ${esc(formatStamp(row.createdAt))}</p>
    <p><strong>Yapan:</strong> ${esc(row.createdBy || "")}</p>
    <p><strong>Bilgisayar:</strong> ${esc(row.machine || "")}</p>
    <button class="btn primary" type="button" data-act="geriye-goruldu" data-id="${row.id}">Görüldü</button>
  `, [["Esc", "Kapat"]]);
}

function openHatirlatmaDetay(id) {
  const row = (state.hatirlatmaKayitlari || []).find((item) => String(item.id) === String(id));
  if (!row) return;
  const ad = { sessiz: "Sessize alındı", ertele: "Ertelendi", kapat: "Şifreyle kapatıldı", sil: "Silindi" };
  state.modal = "hatirlatma-detay";
  openModal(`
    <h3>Hatırlatma</h3>
    <p><strong>Yazan:</strong> ${esc(row.author || "")}</p>
    <p><strong>Gönderilen:</strong> ${esc(hatirlatmaHedefYazi(row))}</p>
    <p><strong>Hatırlatma zamanı:</strong> ${esc(formatStamp(row.remindAt))}</p>
    <p class="hatirlatma-tam">${esc(row.note || "")}</p>
    ${(row.olaylar || []).length ? `<h3>Ne oldu</h3><ul>${row.olaylar.map((olay) => `<li>${esc(olay.machine)} · ${esc(olay.userName || "")} · ${esc(ad[olay.action] || olay.action)} · ${esc(formatStamp(olay.at))}</li>`).join("")}</ul>` : ""}
  `, [["Esc", "Kapat"]]);
}

const ISLEM_PADLERI = [
  ["islem", "İşlemler"],
  ["ozet", "Genel özet"],
  ["geriye", "Geriye dönük işlemler"],
  ["pasif", "Pasife alınanlar"],
  ["aktif", "Yeniden açılanlar"],
  ["aktarim", "Kart aktarımları"],
  ["hatirlatma", "Hatırlatmalar"],
  ["denetim", "Denetim"],
];

async function islemPadleri() {
  let yan = { geriye: false, pasif: false, aktif: false, aktarim: false };
  try {
    const home = await api("/api/home");
    uyariRozeti(home);
    yan = {
      geriye: Number(home.geriyeSayisi || 0) > 0,
      pasif: Number(home.pasifSayisi || 0) > 0,
      aktif: Number(home.aktifSayisi || 0) > 0,
      aktarim: Number(home.aktarimSayisi || 0) > 0,
    };
  } catch { /* padler sayı olmadan da açılır */ }
  return `
    <div class="page-head"><h2>İşlemler</h2></div>
    <div class="islem-padler">
      ${ISLEM_PADLERI.map(([id, ad]) => `<button class="islem-pad${yan[id] ? " uyari-yan" : ""}" type="button" data-act="islem-pad" data-bolum="${id}"><span>${ad}</span></button>`).join("")}
    </div>`;
}

function islemBolumSayfasi(data, auditRows, uyari, tarihCubugu) {
  const bolum = state.islemBolum;
  const ad = ISLEM_PADLERI.find(([id]) => id === bolum)?.[1] || "İşlemler";
  const tarihli = bolum === "islem" || bolum === "ozet" || bolum === "hatirlatma" || bolum === "denetim";
  const govde = uyari ? "" : islemBolumGovdesi(bolum, data, auditRows);
  return `
    <div class="page-head"><h2>${esc(ad)}</h2><button class="btn" type="button" data-act="islem-padler">Padlere dön</button></div>
    ${tarihli ? tarihCubugu : ""}
    ${govde}`;
}

function islemBolumGovdesi(bolum, data, auditRows) {
  if (bolum === "islem") return gecmisTablosu(auditRows);
  if (bolum === "ozet") {
    return `<div class="panel">${ledgerSummary(data.movements || [])}<p class="muted">${esc(reportRangeLabel())}</p></div>`;
  }
  if (bolum === "geriye") return geriyeBolumu(data.geriye || []);
  if (bolum === "pasif") return pasifBolumu(data.pasifler || []);
  if (bolum === "aktif") return aktifBolumu(data.aktifler || []);
  if (bolum === "aktarim") return aktarimBolumu(data.aktarimlar || []);
  if (bolum === "hatirlatma") return hatirlatmaBolumu(data.hatirlatmalar || []);
  if (bolum === "denetim") return auditTable(auditRows, true);
  return "";
}

const GECMIS = [
  ["", "Tümü"],
  ["veresiye", "Veresiye"],
  ["tahsilat", "Tahsilat"],
  ["iade", "İade"],
  ["iskonto", "İskonto"],
  ["yuvarlama", "Yuvarlama"],
  ["aktar", "Kart aktarma"],
  ["pasif", "Pasife alma"],
  ["aktif", "Yeniden açma"],
  ["duzelt", "Düzeltme"],
  ["sil", "Silme"],
  ["hasta", "Yeni kart"],
  ["yakin", "Yakın"],
  ["geriye", "Geriye dönük"],
];

function gecmisAdi(row) {
  const ad = GECMIS.find(([id]) => id === row.action)?.[1] || row.action || "";
  return row.geriye ? `${ad} · geriye dönük` : ad;
}

function gecmisTablosu(rows) {
  const liste = rows || [];
  const tur = state.ledgerKind || "";
  const shown = liste.filter((row) => {
    if (!tur) return true;
    if (tur === "geriye") return Boolean(row.geriye);
    if (tur === "iade") return row.action === "iade" || (row.action === "tahsilat" && /iade/i.test(row.summary || ""));
    return row.action === tur;
  });
  const ad = GECMIS.find(([id]) => id === tur)?.[1] || "";
  const govde = shown.length
    ? shown.map((row) => `<tr><td>${esc(formatStamp(row.at))}</td><td>${esc(row.userName || "")}</td><td>${esc(row.machine || "")}</td><td>${esc(gecmisAdi(row))}</td><td>${esc(row.summary || "")}</td></tr>`).join("")
    : `<tr><td colspan="5">Bu aralıkta kayıt yok.</td></tr>`;
  return `
    <div class="choices screen-only">
      ${GECMIS.map(([id, label]) => `<button type="button" class="choice ${tur === id ? "active" : ""}" data-act="ledger-kind" data-kind="${id}">${label}</button>`).join("")}
    </div>
    <div class="statement-sheet ledger-sheet">
      <h2>İşlem geçmişi</h2>
      <p>${esc(reportRangeLabel())}${ad ? ` · ${esc(ad)}` : ""} · Tüm kullanıcılar</p>
      <table><thead><tr><th>Zaman</th><th>Kullanıcı</th><th>Bilgisayar</th><th>İşlem</th><th>Açıklama</th></tr></thead><tbody>${govde}</tbody></table>
      <p>İşlem adedi: ${shown.length}</p>
    </div>
    <div class="toolbar screen-only">
      <button class="btn slim" type="button" data-act="save-ledger-pdf">PDF Kaydet</button>
      <button class="btn slim" type="button" data-act="print-ledger-page">Yazdır</button>
    </div>`;
}

const GUNSONU_PADLERI = [
  ["ozet", "Genel özet"],
  ["veresiye", "Veresiye"],
  ["tahsilat", "Tahsilat"],
  ["iade", "İade"],
  ["iskonto", "İskonto"],
  ["yuvarlama", "Yuvarlama"],
  ["pasif", "Pasife alınanlar"],
  ["hastalar", "Hastalar"],
  ["silinen", "Silinen kayıtlar"],
  ["duzeltme", "Düzeltmeler"],
];

const GUNSONU_PAD_ANA = new Set(["pasif", "silinen", "duzeltme"]);

function gunsonuPadListesi() {
  if (state.me?.ownerDesk) return GUNSONU_PADLERI;
  return GUNSONU_PADLERI.filter(([id]) => !GUNSONU_PAD_ANA.has(id));
}

function gunsonuPadleri() {
  return `
    <div class="page-head"><h2>Günsonu</h2></div>
    <div class="islem-padler">
      ${gunsonuPadListesi().map(([id, ad]) => `<button class="islem-pad" type="button" data-act="gunsonu-pad" data-bolum="${id}"><span>${ad}</span></button>`).join("")}
    </div>`;
}

function gunsonuAraclari() {
  return `<div class="toolbar screen-only">
    <button class="btn slim" type="button" data-act="save-day-pdf">PDF Kaydet</button>
    <button class="btn slim" type="button" data-act="print-day-page">Yazdır</button>
  </div>`;
}

function gunsonuHastalar(data) {
  const satir = (data.customers || []).map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.phoneDisplay)}</td><td>${money(row.veresiye)}</td><td>${money(row.tahsilat)}</td><td>${money(row.iade || 0)}</td><td>${money(row.iskonto)}</td><td>${money(row.yuvarlama)}</td></tr>`).join("");
  return `<table><thead><tr><th>Hasta</th><th>Telefon</th><th>Veresiye</th><th>Tahsilat</th><th>İade</th><th>İskonto</th><th>Yuvarlama</th></tr></thead><tbody>${satir || `<tr><td colspan="7">Kayıt yok.</td></tr>`}</tbody></table>`;
}

function gunsonuGovde(bolum, data) {
  const rows = data.movements || [];
  const aralik = esc(reportRangeLabel());
  if (bolum === "ozet") {
    return `<div class="statement-sheet day-sheet"><h2>Gün Sonu</h2><p>${aralik}</p>${reportSummary(rows)}</div>${gunsonuAraclari()}`;
  }
  if (bolum === "silinen") {
    return `<div class="statement-sheet day-sheet"><h2>Silinen kayıtlar</h2><p>${aralik}</p>${auditTable(data.deleted)}</div>${gunsonuAraclari()}`;
  }
  if (bolum === "duzeltme") {
    return `<div class="statement-sheet day-sheet"><h2>Düzeltmeler</h2><p>${aralik}</p>${auditTable(data.edited)}</div>${gunsonuAraclari()}`;
  }
  if (bolum === "pasif") {
    return `<div class="statement-sheet day-sheet"><h2>Pasife Alınanlar</h2><p>${aralik}</p>${pasifRaporu(data.pasifler || [])}</div>${gunsonuAraclari()}`;
  }
  if (bolum === "hastalar") {
    return `<div class="statement-sheet day-sheet"><h2>Hastalar</h2><p>${aralik}</p>${gunsonuHastalar(data)}</div>${gunsonuAraclari()}`;
  }
  const kind = REPORT_KINDS.find(([id]) => id === bolum);
  if (!kind) return "";
  return `<div class="statement-sheet day-sheet"><h2>${esc(kind[1])}</h2><p>${aralik}</p>${categoryBlock(kind[0], kind[1], rows)}</div>${gunsonuAraclari()}`;
}

function gunsonuBolumSayfasi(data, uyari, tarihCubugu) {
  const padler = gunsonuPadListesi();
  if (!padler.some(([id]) => id === state.gunsonuBolum)) {
    state.gunsonuBolum = "";
    return gunsonuPadleri();
  }
  const ad = padler.find(([id]) => id === state.gunsonuBolum)?.[1] || "Günsonu";
  return `
    <div class="page-head"><h2>${esc(ad)}</h2><button class="btn" type="button" data-act="gunsonu-padler">Padlere dön</button></div>
    ${tarihCubugu}
    ${uyari ? "" : gunsonuGovde(state.gunsonuBolum, data)}`;
}

function reasonCell(row) {
  if (row.reasonLabel === "Diğer") {
    return `<button type="button" class="reason-link" data-act="read-reason" data-note="${esc(row.reasonNote || "")}">Diğer</button>`;
  }
  return `${esc(row.reasonLabel || "")}${row.reasonNote ? " " + esc(row.reasonNote) : ""}`;
}

function auditName(kind, value, filterable) {
  if (!filterable) return esc(value);
  const on = (kind === "user" ? state.auditUser : state.auditMachine) === value;
  return `<button type="button" class="audit-name${on ? " on" : ""}" data-act="audit-filter" data-kind="${kind}" data-value="${esc(value)}">${esc(value)}</button>`;
}

function auditMark(action) {
  if (action === "duzelt") return `<span class="audit-kind">Düzeltme</span> `;
  if (action === "sil") return `<span class="audit-kind">Silme</span> `;
  return "";
}

function auditTable(rows, filterable) {
  const source = rows || [];
  const list = filterable ? source.filter((row) => {
    if (state.auditUser) return row.userName === state.auditUser;
    if (state.auditMachine) return row.machine === state.auditMachine;
    return true;
  }) : source;
  if (!source.length) return `<p class="muted">Kayıt yok.</p>`;
  const who = state.auditUser || state.auditMachine;
  const banner = filterable && who ? `<p class="muted">${state.auditUser ? "Kullanıcı" : "Bilgisayar"}: ${esc(who)}. Aynı ada tekrar tıklayınca tüm liste gelir.</p>` : "";
  if (!list.length) return `${banner}<p class="muted">Bu seçimde kayıt yok.</p>`;
  return `${banner}<table><thead><tr><th>Tarih</th><th>Kullanıcı</th><th>Bilgisayar</th><th>Gerekçe</th><th>İşlem</th></tr></thead><tbody>
    ${list.map((row) => `<tr><td>${esc(formatStamp(row.at))}</td><td>${auditName("user", row.userName, filterable)}</td><td>${auditName("machine", row.machine, filterable)}</td><td>${reasonCell(row)}</td><td>${auditMark(row.action)}${esc(row.summary)}</td></tr>`).join("")}
  </tbody></table>`;
}

async function onayView() {
  const data = await api("/api/requests");
  if (!data.requests.length) return `<h2>Onaylar</h2><p class="muted">Bekleyen istek yok.</p>`;
  return `<h2>Onaylar</h2>` + data.requests.map((row) => `
    <div class="panel" style="margin-bottom:10px">
      <strong>${esc(row.customerName)}</strong> · ${esc(row.memberName)} · ${esc(row.content || row.type)}
      <p>${row.action === "delete" ? "Silme" : "Düzeltme"} · ${esc(row.requestedBy)} · ${esc(row.machine)} · ${esc(formatStamp(row.requestedAt))}</p>
      <p>Gerekçe: ${esc(row.reasonLabel)} ${esc(row.reasonNote || "")}</p>
      <div class="row-actions">
        <button class="btn primary" type="button" data-act="resolve" data-id="${row.id}" data-decision="approve">Onayla</button>
        <button class="btn danger" type="button" data-act="resolve" data-id="${row.id}" data-decision="reject">Reddet</button>
      </div>
    </div>`).join("");
}

function backupSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} bayt`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function backupTable(title, rows, empty, selectable) {
  const sil = Boolean(state.me?.ownerDesk);
  const body = rows.length
    ? `<table><thead><tr>${sil ? "<th></th>" : ""}<th>Dosya</th><th>Tarih</th><th>Saat</th><th>Boyut</th>${selectable ? "<th></th>" : ""}</tr></thead><tbody>${rows.map((row) => `<tr data-yedek-satir="1" data-category="${esc(row.category || "")}" data-name="${esc(row.name || "")}" data-file="${esc(row.file || "")}">${sil ? `<td><input type="checkbox" data-yedek-sec data-category="${esc(row.category || "")}" data-name="${esc(row.name || "")}" aria-label="Silinecek yedek"></td>` : ""}<td>${esc(row.name || "")}<div class="yedek-yol">${esc(row.file || "")}</div></td><td>${esc(row.date ? formatYmd(row.date) : "")}</td><td>${esc(row.time || "—")}</td><td>${esc(backupSize(row.bytes))}</td>${selectable ? `<td><button class="btn slim" type="button" data-act="restore-ask" data-category="${esc(row.category || "")}" data-name="${esc(row.name || "")}" data-date="${esc(row.date || "")}" data-time="${esc(row.time || "")}">Geri yükle</button></td>` : ""}</tr>`).join("")}</tbody></table>`
    : `<p class="muted">${empty}</p>`;
  return `<h3>${title}</h3>${body}`;
}

function clockFromStamp(iso) {
  if (!iso) return "";
  const part = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const pick = (type) => part.find((item) => item.type === type)?.value || "00";
  return `${pick("hour")}:${pick("minute")}`;
}

function backupGroups(catalog, oldFiles, selectable) {
  const data = catalog || { daily: [], manual: [], update: [], restore: [], safety: [], legacy: [], uninstall: [] };
  if (!catalog && oldFiles) {
    data.legacy = oldFiles.flatMap((file) => {
      const daily = /^veresiye-(\d{4}-\d{2}-\d{2})\.db$/.exec(file.name || "");
      const manual = /^veresiye-(\d{4}-\d{2}-\d{2})-(\d{4})-elle\.db$/.exec(file.name || "");
      if (!daily && !manual) return [];
      return [{
        date: (daily || manual)[1],
        time: manual ? `${manual[2].slice(0, 2)}:${manual[2].slice(2, 4)}` : clockFromStamp(file.mtime),
        bytes: file.bytes,
        category: "legacy",
        name: file.name,
      }];
    });
  }
  const updateRows = data.update || data.safety || [];
  return [
    backupTable("Günlük yedekler", data.daily || [], "Günlük yedek yok.", selectable),
    backupTable("Elle yedekler", data.manual || [], "Elle yedek yok.", selectable),
    backupTable("Kaldırma yedekleri", data.uninstall || [], "Kaldırma yedeği yok.", selectable),
    backupTable("Güncelleme yedekleri", updateRows, "Güncelleme yedeği yok.", selectable),
    backupTable("Eski yedekler", data.legacy || [], "Eski yedek yok.", selectable),
    backupTable("Geri yükleme güvenlik kopyaları", data.restore || [], "Geri yükleme güvenlik kopyası yok.", selectable),
    yedekSilDugmesi(),
  ].join("");
}

function yedekSilDugmesi() {
  return state.me?.ownerDesk ? `<button class="btn danger" type="button" data-act="backup-sil">Seçilen yedekleri sil</button>` : "";
}

const YEDEK_PADLERI = [
  ["simdi", "Şimdi yedekle"],
  ["gunluk", "Günlük yedekler"],
  ["kaldirma", "Kaldırma yedekleri"],
  ["guncelleme", "Güncelleme yedekleri"],
  ["elle", "Elle alınan yedekler"],
  ["son", "Son yedek"],
];

const YEDEK_TURLER = {
  daily: "Günlük yedek",
  manual: "Elle alınan yedek",
  update: "Güncelleme yedeği",
  uninstall: "Kaldırma yedeği",
  legacy: "Eski yedek",
  restore: "Geri yükleme kopyası",
};

function enSonYedek(catalog) {
  const satirlar = Object.keys(YEDEK_TURLER).flatMap((id) => catalog[id] || []);
  return satirlar.sort((sol, sag) => String(sag.mtime || "").localeCompare(String(sol.mtime || ""))
    || `${sag.date || ""} ${sag.time || ""}`.localeCompare(`${sol.date || ""} ${sol.time || ""}`))[0] || null;
}

function terminalHakMetni(hak) {
  if (!hak) return "";
  if (hak.sinirsiz) return "Terminal hakkı sınırsız. Her terminal ilk kurulduğu bilgisayara bağlanır.";
  const adet = Number(hak.adet) || 0;
  if (adet <= 0) return "Bu lisansta terminal hakkı yok.";
  return `Bu lisansta ${adet} terminal bilgisayarı tanımlanabilir. Her biri ilk kurulduğu bilgisayara bağlanır.`;
}

function terminalEkleAlani(data) {
  const hak = data.terminalHak;
  if (!hak || hak.sinirsiz) {
    return `<label><span>Yeni bilgisayar</span><input id="new-machine" placeholder="Örneğin PC5"></label>
      <button class="btn" type="button" data-act="add-machine">Bilgisayar ekle</button>`;
  }
  const adet = Number(hak.adet) || 0;
  if (adet <= 0) return "";
  const dolu = (data.desks || []).filter((desk) => !desk.ownerDesk).length;
  const bos = Math.max(0, adet - dolu);
  if (!bos) return `<p class="muted">Terminal hakkı dolu. Yeni bilgisayar eklenemez.</p>`;
  return Array.from({ length: bos }, (_, sira) => `<label><span>Terminal ${dolu + sira + 1}</span><input data-yeni-terminal placeholder="Bu terminalin adı"></label>`).join("");
}

const AYAR_PADLERI_ANA = [
  ["lisans", "Lisans bilgileri"],
  ["yedek", "Bağlantı ve yedek"],
  ["hatirlatma", "Hatırlatmalarım"],
  ["giris", "Şifre değiştirme"],
  ["guvenlik", "Yetkili güvenlik"],
  ["personel", "Personel"],
  ["bilgisayar", "Bilgisayarlar"],
  ["kisayol", "Kısayollar"],
];

const AYAR_PADLERI_TERMINAL = [
  ["sifre", "Giriş şifresi"],
  ["hatirlatma", "Hatırlatmalarım"],
];

function ayarPadleri(padler) {
  return `
    <div class="page-head"><h2>Ayarlar</h2></div>
    <div class="islem-padler">
      ${padler.map(([id, ad]) => `<button class="islem-pad" type="button" data-act="ayar-pad" data-bolum="${id}"><span>${ad}</span></button>`).join("")}
    </div>`;
}

function ayarSayfa(baslik, icerik, geri) {
  const ekstra = geri ? `<button class="btn" type="button" data-act="${geri.act}">${esc(geri.ad)}</button>` : "";
  return `
    <div class="page-head"><h2>${esc(baslik)}</h2><span class="row-actions">${ekstra}<button class="btn" type="button" data-act="ayar-padler">Padlere dön</button></span></div>
    ${icerik}`;
}

function lisansTurYazisi(lisans) {
  if (lisans.tur === "suresiz" || (lisans.lisansNo && lisans.kalanGun == null && !lisans.bitis)) return "Süresiz";
  if (lisans.tur === "sureli" || lisans.bitis) return "Süreli";
  return "—";
}

function mevcutLisansDurumu(lisans) {
  if (!lisans.belgeVar && !lisans.lisansNo) return "Kayıtlı değil";
  if (lisans.kullanilabilir) return lisans.sayac || "Geçerli";
  return lisans.uyari || "Kullanılamıyor";
}

function ayarLisansBolumu(data) {
  const lisans = data.lisans || {};
  const kalan = lisans.kalanGun == null ? (lisans.lisansNo && !lisans.bitis ? "süresiz" : "—") : `${lisans.kalanGun} gün`;
  const bitis = lisans.bitis ? formatYmd(lisans.bitis) : (lisans.lisansNo && lisans.kalanGun == null ? "süresiz" : "—");
  return `<div class="panel"><h3>Mevcut lisans</h3>
      <p>Numara: <strong>${esc(lisans.lisansNo || "kayıtlı değil")}</strong></p>
      <p>Firma: ${esc(lisans.musteri || "—")}</p>
      <p>Tür: ${esc(lisansTurYazisi(lisans))}</p>
      <p>Başlangıç: ${esc(lisans.baslangic ? formatYmd(lisans.baslangic) : "—")}</p>
      <p>Bitiş: ${esc(bitis)}</p>
      <p>Kalan: ${esc(kalan)}</p>
      <p>Durum: ${esc(mevcutLisansDurumu(lisans))}</p>
      <p>TC: ${esc(data.sahipTc || "kayıtlı değil")}</p>
      <h3>Yeni lisans numarası</h3>
      <label><span>Yeni lisans numarası</span><input id="yeni-lisans-no" autocomplete="off" placeholder="XXXX-XXXX-XXXX-XXXX"></label>
      <button class="btn primary" type="button" data-act="yeni-lisans-kaydet">Lisans numarasını kaydet</button>
      <p class="muted">Numara Cloudflare doğrulanmadan eski lisans durur. Firma adı ve TC uyuşursa yeni numara kaydolur.</p>
    </div>`;
}

function ayarBaglantiMetni(data) {
  const keep = data.backupKeep || { days: 30, dailyCount: 30, manualCount: 10 };
  return `<div class="panel">
      <p>Bu pencere açık kalsın. Diğer bilgisayarlar şu adresi açar:</p>
      ${(data.urls.length ? data.urls : ["Adres görünmüyor. Windows ağ izni verin."]).map((url) => `<p><strong>${esc(url)}</strong></p>`).join("")}
      <p class="muted">Kayıtlar ana makinanın yerel diskinde tutulur. Terminal girişleri de aynı dosyaya yazılır. Yedek her akşam 18.15. Günlük yedekler ${esc(String(keep.days))} gün / en fazla ${esc(String(keep.dailyCount))} dosya. Elle yedekler en fazla ${esc(String(keep.manualCount))} dosya.</p>
      <p>Son yedek günü: ${esc(data.lastSlot ? formatYmd(data.lastSlot) : "henüz yok")}</p>
      <p class="muted">Veri: ${esc(data.dataFile || "-")}</p>
      <p class="muted">Yedek: ${esc(data.backupDir)}</p>
      ${data.backupMirrorDir ? `<p class="muted">İkinci yedek kopyası: ${esc(data.backupMirrorDir)}</p>` : ""}
    </div>`;
}

function ayarYedekBolumu(data) {
  return `${ayarBaglantiMetni(data)}
    <div class="panel">
      <button class="btn primary" type="button" data-act="yedek-dosya-ac">Dosya yedekten aç</button>
      <p class="muted">Bilgisayarınızdaki bir yedek dosyasını seçer. Seçilen dosya şu anki defterin yerine açılır. Açılmadan önce mevcut defterin güvenlik kopyası alınır. Listedeki bir yedeğin üstüne sağ tıklayınca o dosya başka bir klasöre kopyalanır.</p>
    </div>
    <div class="islem-padler yedek-padler">
      ${YEDEK_PADLERI.map(([id, ad]) => `<button class="islem-pad" type="button" data-act="yedek-pad" data-bolum="${id}"><span>${ad}</span></button>`).join("")}
    </div>`;
}

function ayarYedekAlt(bolum, data) {
  const catalog = data.backupCatalog || {};
  if (bolum === "simdi") {
    return `<div class="panel">
      <p>Elle yedek şimdi alınır. Günlük yedek her akşam 18.15 alınır.</p>
      <button class="btn primary" type="button" data-act="backup-now">Şimdi yedekle</button>
      ${yedekSilDugmesi()}
    </div>`;
  }
  if (bolum === "son") {
    const satir = enSonYedek(catalog);
    const tur = satir ? (YEDEK_TURLER[satir.category] || satir.category || "") : "";
    return `<div class="panel">
      ${satir ? `<p>En son alınan yedek: <strong>${esc(tur)}</strong></p>` : ""}
      ${backupTable("Son yedek", satir ? [satir] : [], "Henüz yedek yok.", Boolean(data.restoreReady))}
      ${yedekSilDugmesi()}
    </div>`;
  }
  const listeler = {
    gunluk: ["Günlük yedekler", catalog.daily || [], "Günlük yedek yok."],
    kaldirma: ["Kaldırma yedekleri", catalog.uninstall || [], "Kaldırma yedeği yok."],
    guncelleme: ["Güncelleme yedekleri", catalog.update || [], "Güncelleme yedeği yok."],
    elle: ["Elle alınan yedekler", catalog.manual || [], "Elle alınan yedek yok."],
  };
  const secim = listeler[bolum];
  if (!secim) return "";
  return `<div class="panel">
      ${backupTable(secim[0], secim[1], secim[2], Boolean(data.restoreReady))}
      ${yedekSilDugmesi()}
    </div>`;
}

function ayarHatirlatmaBolumu(data, tumu) {
  return `<div class="panel"><h3>Hatırlatmalarım</h3>
      <p class="muted">Yazdığınız ve bu bilgisayara gelen hatırlatmalar. Satıra tıklayınca metnin tamamı açılır.${tumu ? " Tüm yazışmalar İşlemler’dedir." : ""}</p>
      ${hatirlatmaTablosu(data.hatirlatmalar || [])}
    </div>`;
}

function ayarGirisBolumu() {
  return `<div class="panel">
      <h3>Şifre değiştirme</h3>
      <p class="muted">Geçici girişten sonra kendi kullanıcı adınızı ve şifrenizi buradan belirleyin. Hasta kayıtları durur.</p>
      <label><span>Kullanıcı adı</span><input id="kalici-kullanici" value="${esc(state.me.username || "")}"></label>
      <label><span>Yeni şifre</span><input id="kalici-sifre" type="password"></label>
      <label><span>Mevcut şifre</span><input id="kalici-mevcut" type="password"></label>
      <button class="btn primary" type="button" data-act="kalici-giris">Kalıcı girişi kaydet</button>
    </div>`;
}

function ayarGuvenlikBolumu(data) {
  return `<div class="panel"><h3>Yetkili güvenlik</h3>
      <p class="muted">Yetkili şifre değişimi yalnız e-posta doğrulama kodu ile yapılır. Personel girişleri buradan yönetilir.</p>
      <label><span>Yetkili e-posta</span><input id="owner-email" type="email" value="${esc(data.ownerEmail || "")}"></label>
      <button class="btn" type="button" data-act="save-owner-email">E-postayı kaydet</button>
      <label><span>E-posta gönderim şifresi</span><input id="mail-password" type="password" placeholder="${data.mailConfigured ? "kayıtlı · değiştirmek için yazın" : "Gmail/Outlook uygulama şifresi"}"></label>
      <button class="btn" type="button" data-act="save-mail-password">Gönderim şifresini kaydet</button>
      <p class="muted">${data.mailConfigured ? "Gönderim şifresi kayıtlı." : "Kod göndermek için gönderim şifresi gerekli."}${data.actionResetPending ? " · Bekleyen doğrulama kodu var." : ""}</p>
      <button class="btn" type="button" data-act="request-action-code">Doğrulama kodu gönder</button>
      <button class="btn primary" type="button" data-act="change-action-password">Yetkili şifreyi değiştir</button>
    </div>`;
}

function ayarPersonelBolumu(data) {
  const personel = data.users.filter((user) => user.role === "staff");
  return `<div class="panel"><h3>Personel</h3>
      <label><span>Ad</span><input id="staff-name"></label>
      <label><span>Kullanıcı adı</span><input id="staff-user"></label>
      <label><span>Şifre</span><input id="staff-pass" type="password"></label>
      <button class="btn primary" type="button" data-act="save-staff">Personel ekle</button>
      ${personel.length ? `<div class="desk-line" style="margin-top:12px">
        <label><span>Personel sil</span>
          <select id="staff-delete">
            <option value="">Seçin</option>
            ${personel.map((user) => `<option value="${user.id}">${esc(user.display_name)} · ${esc(user.username)}</option>`).join("")}
          </select>
        </label>
        <button class="btn" type="button" data-act="delete-staff">Seçileni sil</button>
      </div>` : ""}
      ${personel.map((user) => `<p>${esc(user.display_name)} · ${esc(user.username)} · ${user.active ? "açık" : "pasif"}
        <button class="btn" type="button" data-act="reset-staff" data-id="${user.id}" data-name="${esc(user.display_name)}">Şifreyi sıfırla</button>
        <button class="btn" type="button" data-act="toggle-staff" data-id="${user.id}" data-active="${user.active ? "0" : "1"}">${user.active ? "Pasif yap" : "Aç"}</button></p>`).join("")}
    </div>`;
}

function ayarBilgisayarBolumu(data) {
  return `<div class="panel"><h3>Bilgisayarlar</h3>
      <p class="muted">${terminalHakMetni(data.terminalHak)} Personel yalnız seçildiği bilgisayardan girer. Ana makina hesabı her açık bilgisayardan girer.</p>
      ${(data.desks || []).map((desk) => `<div class="desk-line">
        <label><span>${desk.ownerDesk ? "Ana makina adı" : desk.active ? "Ad" : "Ad · kapalı"}</span>
          <input data-machine-name="${esc(desk.name)}" value="${esc(desk.name)}"></label>
        ${desk.ownerDesk ? "" : `<label><span>Personel</span><select data-desk="${esc(desk.name)}">
          <option value="">Tanımsız</option>
          ${data.users.filter((user) => user.role === "staff" && user.active).map((user) => `<option value="${user.id}" ${Number(data.machines?.[desk.name]) === user.id ? "selected" : ""}>${esc(user.display_name)}</option>`).join("")}
        </select></label>
        <button class="btn" type="button" data-act="toggle-machine" data-name="${esc(desk.name)}" data-active="${desk.active ? "0" : "1"}">${desk.active ? "Kapat" : "Aç"}</button>`}
      </div>`).join("")}
      ${terminalEkleAlani(data)}
      <button class="btn primary" type="button" data-act="save-machines">Kaydet</button>
    </div>`;
}

function ayarKisayolBolumu() {
  return `<div class="panel"><h3>Kısayollar</h3>
      <p><kbd>Çift tık</kbd> ekstre açar · <kbd>Hasta Ekle</kbd> yeni hasta açar · ekstrede ismin altındaki <kbd>+</kbd> yakın ekler · <kbd>F8</kbd> içerik · <kbd>F12</kbd> yakın · <kbd>Enter</kbd> kaydeder</p>
    </div>`;
}

function ayarSifreBolumu() {
  return `<div class="panel">
      <h3>Giriş şifresi</h3>
      <p class="muted">${esc(state.me.displayName)} · ${esc(state.me.machine)}. Kendi giriş şifrenizi buradan değiştirebilirsiniz.</p>
      <button class="btn primary" type="button" data-act="change-password">Şifre değiştir</button>
    </div>`;
}

function ayarBolumGovdesi(bolum, data) {
  if (bolum === "lisans") return ayarLisansBolumu(data);
  if (bolum === "yedek") return ayarYedekBolumu(data);
  if (bolum === "hatirlatma") return ayarHatirlatmaBolumu(data, Boolean(state.me.ownerDesk));
  if (bolum === "giris") return ayarGirisBolumu();
  if (bolum === "guvenlik") return ayarGuvenlikBolumu(data);
  if (bolum === "personel") return ayarPersonelBolumu(data);
  if (bolum === "bilgisayar") return ayarBilgisayarBolumu(data);
  if (bolum === "kisayol") return ayarKisayolBolumu();
  if (bolum === "sifre") return ayarSifreBolumu();
  return "";
}

async function ayarView() {
  const ownerDesk = Boolean(state.me.ownerDesk);
  const padler = ownerDesk ? AYAR_PADLERI_ANA : AYAR_PADLERI_TERMINAL;
  const secili = padler.find(([id]) => id === state.ayarBolum);
  if (!secili) return ayarPadleri(padler);
  const data = await api("/api/settings");
  if (secili[0] === "yedek") {
    const alt = YEDEK_PADLERI.find(([id]) => id === state.yedekBolum);
    if (alt) return ayarSayfa(alt[1], ayarYedekAlt(alt[0], data), { act: "yedek-padler", ad: "Yedeklere dön" });
  }
  return ayarSayfa(secili[1], ayarBolumGovdesi(secili[0], data));
}

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

function taskSeenKey() {
  return `veresiye-tasks-${state.me.id}-${istanbulToday()}`;
}

function openTaskMorning(rows) {
  if (!rows?.length || localStorage.getItem(taskSeenKey())) return;
  localStorage.setItem(taskSeenKey(), "1");
  state.modal = "task-morning";
  openModal(`
    <h3>Bugünün hatırlatmaları</h3>
    <p class="muted">Bugün için not aldığınız işler.</p>
    ${rows.map((row) => `<p><strong>${esc(taskWhen(row.remindAt))}</strong> · ${esc(row.note)}${row.alarm ? " · alarm" : ""}</p>`).join("")}
    <button class="btn primary" type="button" data-act="close-modal">Tamam</button>
  `, [["Esc", "Kapat"]]);
}

function taskWhen(stamp) {
  const [date, time] = String(stamp).split("T");
  const [year, month, day] = date.split("-");
  const [hour, minute] = String(time || "00:00").split(":");
  return `${day}.${month}.${year} ${hour}:${String(minute || "00").padStart(2, "0")}`;
}

function taskBaslangic() {
  const today = istanbulToday();
  const picked = state.taskEdit ? String(state.taskEdit.remindAt || "").split("T") : [today, "09:00"];
  const [date, time] = picked;
  const [hour, minute] = String(time || "09:00").split(":");
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today;
  state.taskPick = { ymd, hour: Number(hour) || 0, minute: Number(minute) || 0 };
  state.taskAy = ymd.slice(0, 7);
}

function taskTarihYazisi() {
  const [year, month, day] = state.taskPick.ymd.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function taskSaatMetni() {
  const { hour, minute } = state.taskPick;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function taskSaatCoz(value) {
  const parca = String(value || "").trim().match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (!parca) return null;
  const hour = Number(parca[1]);
  const minute = Number(parca[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function taskTakvimHtml() {
  const [year, month] = state.taskAy.split("-").map(Number);
  const bos = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const adet = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const today = istanbulToday();
  const hucreler = [];
  for (let i = 0; i < bos; i += 1) hucreler.push(`<span class="takvim-bos"></span>`);
  for (let day = 1; day <= adet; day += 1) {
    const ymd = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const sinif = ["takvim-hucre"];
    if (ymd === state.taskPick.ymd) sinif.push("secili");
    if (ymd === today) sinif.push("bugun");
    if (ymd < today) sinif.push("gecmis");
    hucreler.push(`<button type="button" class="${sinif.join(" ")}" data-act="task-gun" data-ymd="${ymd}">${day}</button>`);
  }
  return `
    <div class="takvim-bas">
      <button type="button" class="btn slim" data-act="task-ay" data-yon="-1" aria-label="Önceki ay">‹</button>
      <strong>${MONTHS[month - 1]} ${year}</strong>
      <button type="button" class="btn slim" data-act="task-ay" data-yon="1" aria-label="Sonraki ay">›</button>
    </div>
    <div class="takvim-gunler"><span>Pt</span><span>Sa</span><span>Ça</span><span>Pe</span><span>Cu</span><span>Ct</span><span>Pz</span></div>
    <div class="takvim-hucreler">${hucreler.join("")}</div>`;
}

function taskSaatHtml() {
  return Array.from({ length: 24 }, (_, hour) => {
    const secili = hour === state.taskPick.hour ? " secili" : "";
    return `<button type="button" class="saat-dugme${secili}" data-act="task-saat" data-hour="${hour}">${String(hour).padStart(2, "0")}</button>`;
  }).join("");
}

function taskDakikaHtml() {
  const degerler = [0, 15, 30, 45];
  if (!degerler.includes(state.taskPick.minute)) degerler.push(state.taskPick.minute);
  degerler.sort((a, b) => a - b);
  return degerler.map((minute) => {
    const secili = minute === state.taskPick.minute ? " secili" : "";
    return `<button type="button" class="dakika-dugme${secili}" data-act="task-dakika" data-minute="${minute}">${String(minute).padStart(2, "0")}</button>`;
  }).join("");
}

function taskAyKaydir(yon) {
  const [year, month] = state.taskAy.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + yon, 1));
  state.taskAy = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const kutu = $("#task-takvim");
  if (kutu) kutu.innerHTML = taskTakvimHtml();
}

function taskSecimiYansit(saatYaz = true) {
  const secili = state.taskPick.ymd;
  document.querySelectorAll("[data-act='task-gun']").forEach((button) => button.classList.toggle("secili", button.dataset.ymd === secili));
  document.querySelectorAll("[data-act='task-saat']").forEach((button) => button.classList.toggle("secili", Number(button.dataset.hour) === state.taskPick.hour));
  const dakikalar = $("#task-dakikalar");
  if (dakikalar) dakikalar.innerHTML = taskDakikaHtml();
  const tarih = $("#task-tarih-yazi");
  if (tarih) tarih.textContent = taskTarihYazisi();
  const saat = $("#task-saat-elle");
  if (saat && saatYaz && document.activeElement !== saat) saat.value = taskSaatMetni();
}

function taskSaatElle(value, bitti) {
  const cozulen = taskSaatCoz(value);
  const kutu = $("#task-saat-elle");
  if (!cozulen) {
    if (bitti && kutu) kutu.value = taskSaatMetni();
    return;
  }
  state.taskPick.hour = cozulen.hour;
  state.taskPick.minute = cozulen.minute;
  taskSecimiYansit(false);
  if (bitti && kutu) kutu.value = taskSaatMetni();
}

async function taskView() {
  const data = await api("/api/task-reminders");
  state.tasks = data.rows;
  const edit = state.taskEdit;
  taskBaslangic();
  return `
    <h2>Hatırlatmalar</h2>
    <div class="panel">
      <p class="muted">${edit ? "Notu düzenleyin. Tarihi takvimden seçin. Saati düğmelerden seçin veya 14:58 gibi yazın." : "Tarihi takvimden seçin. Saati düğmelerden seçin veya 14:58 gibi yazın. Alarmı işaretlerseniz o saatte ses çalar."}</p>
      <div class="task-zaman-kutu">
        <span>Seçilen zaman</span>
        <strong id="task-tarih-yazi">${esc(taskTarihYazisi())}</strong>
        <input id="task-saat-elle" value="${esc(taskSaatMetni())}" inputmode="numeric" maxlength="5" placeholder="14:58" aria-label="Saati elle yazın" autocomplete="off">
      </div>
      <div class="task-secim">
        <div id="task-takvim" class="takvim">${taskTakvimHtml()}</div>
        <div class="task-saat-yan">
          <p class="lbl">Saat</p>
          <div class="saat-izgara" id="task-saatler">${taskSaatHtml()}</div>
          <p class="lbl">Dakika</p>
          <div class="dakika-izgara" id="task-dakikalar">${taskDakikaHtml()}</div>
        </div>
      </div>
      <label class="task-not"><span>Not</span><textarea id="task-note" rows="2" placeholder="Yapılacak iş">${esc(edit?.note || "")}</textarea></label>
      <div class="task-alt">
        <label class="checkline"><input id="task-alarm" type="checkbox" ${edit ? (edit.alarm ? "checked" : "") : "checked"}> Alarm kur</label>
        <span class="task-alt-ad">Bilgisayarlar</span>
        <div class="task-makineler" id="task-machines">${(state.machines.length ? state.machines : ["Ana makina"]).map((name) => `<label class="checkline"><input type="checkbox" data-makine value="${esc(name)}" ${(edit?.makineler || state.machines).includes(name) ? "checked" : ""}> ${esc(name)}</label>`).join("")}</div>
      </div>
      <div class="task-alt">
        <span class="task-alt-ad">Alarm sesi</span>
        <div class="task-sesler">
          ${ALARM_SOUNDS.map((sound) => `<button type="button" class="task-ses ${sound.id === selectedSound().id ? "active" : ""}" data-act="pick-alarm" data-sound="${sound.id}">${esc(sound.label)}</button>`).join("")}
        </div>
        <button class="btn slim" type="button" data-act="preview-alarm">Dinle</button>
        <button class="btn slim collect" type="button" data-act="save-task">${edit ? "Güncelle" : "Kaydet"}</button>
        ${edit ? `<button class="btn slim" type="button" data-act="cancel-task">Vazgeç</button>` : ""}
      </div>
      <p class="error" id="form-error"></p>
    </div>
    ${data.rows.length ? `<table class="sheet"><thead><tr><th>Zaman</th><th>Not</th><th>Alarm</th><th></th></tr></thead><tbody>
      ${data.rows.map((row) => `<tr>
        <td>${esc(taskWhen(row.remindAt))}</td>
        <td>${esc(row.note)}</td>
        <td>${row.alarm ? (row.silenced ? "susturuldu" : "açık") : "—"}</td>
        <td class="row-actions">
          <button class="btn slim" type="button" data-act="edit-task" data-id="${row.id}">Düzelt</button>
          <button class="btn slim danger" type="button" data-act="delete-task" data-id="${row.id}">Sil</button>
        </td>
      </tr>`).join("")}
    </tbody></table>` : `<p class="muted">Kayıtlı hatırlatma yok.</p>`}`;
}

function beginTaskEdit(id) {
  state.taskEdit = (state.tasks || []).find((row) => row.id === id) || null;
  showView("hatirlatma");
}

async function saveTask() {
  const error = $("#form-error");
  const pick = state.taskPick;
  if (!pick?.ymd) return;
  const [year, month, day] = pick.ymd.split("-");
  const body = {
    note: $("#task-note").value,
    year,
    month,
    day,
    hour: pick.hour,
    minute: pick.minute,
    alarm: $("#task-alarm").checked,
    makineler: [...document.querySelectorAll("[data-makine]:checked")].map((item) => item.value),
  };
  try {
    if (state.taskEdit) {
      await api("/api/task-reminders/update", { method: "POST", body: { id: state.taskEdit.id, ...body } });
      toast("Hatırlatma güncellendi.");
    } else {
      await api("/api/task-reminders", { method: "POST", body });
      toast("Hatırlatma kaydedildi.");
    }
    state.taskEdit = null;
    await showView("hatirlatma");
    watchTasks();
  } catch (caught) {
    if (error) error.textContent = caught.message;
  }
}

const ALARM_SOUNDS = [
  { id: "zil", label: "Zil", gap: 900, file: "/sounds/zil.wav" },
  { id: "can", label: "Çan", gap: 1400, file: "/sounds/can.wav" },
  { id: "siren", label: "Siren", gap: 1200, file: "/sounds/siren.wav" },
  { id: "nobet", label: "Nöbetçi", gap: 1100, file: "/sounds/nobet.wav" },
  { id: "kapi", label: "Kapı zili", gap: 1600, file: "/sounds/kapi.wav" },
];

let alarmErteleAcik = false;
let alarmMuted = false;
let alarmSessizYazildi = false;
let alarmIds = [];
let alarmTimer = 0;
let previewTimer = 0;
let alarmCtx = null;
let alarmOn = false;
let alarmBlocked = false;
let alarmNotes = [];
let alarmPlayers = new Map();
let taskTimer = 0;
let alarmUnlockBound = false;

function selectedSound() {
  const id = localStorage.getItem(`veresiye-alarm-sound-${state.me?.id || ""}`) || "zil";
  return ALARM_SOUNDS.find((sound) => sound.id === id) || ALARM_SOUNDS[0];
}

function alarmAudio(sound) {
  let player = alarmPlayers.get(sound.id);
  if (!player) {
    player = new Audio(sound.file);
    player.preload = "auto";
    alarmPlayers.set(sound.id, player);
  }
  return player;
}

async function ensureAlarmContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!alarmCtx) alarmCtx = new AC();
  if (alarmCtx.state === "suspended") {
    try { await alarmCtx.resume(); } catch { /* tarayıcı engeli */ }
  }
  return alarmCtx;
}

async function unlockAlarmAudio() {
  await ensureAlarmContext();
  // Sessiz bir oynatma denemesi tarayıcı ses kilidini açar.
  try {
    const probe = alarmAudio(selectedSound());
    probe.muted = true;
    probe.currentTime = 0;
    await probe.play();
    probe.pause();
    probe.muted = false;
    alarmBlocked = false;
  } catch {
    /* kullanıcı jesti gerekir */
  }
}

function bindAlarmUnlock() {
  if (alarmUnlockBound) return;
  alarmUnlockBound = true;
  const unlock = () => { unlockAlarmAudio(); };
  for (const eventName of ["pointerdown", "keydown", "touchstart", "click"]) {
    document.addEventListener(eventName, unlock, { passive: true });
  }
}

function playTone(ctx, when, freq, dur, type = "sine", peak = 0.16) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(peak, when + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(when);
  osc.stop(when + dur + 0.05);
}

function playWebAlarmCycle(ctx, id) {
  const when = ctx.currentTime;
  if (id === "can") {
    playTone(ctx, when, 520, 0.9, "sine", 0.2);
    playTone(ctx, when, 1040, 0.5, "sine", 0.06);
    return;
  }
  if (id === "siren") {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(480, when);
    osc.frequency.linearRampToValueAtTime(980, when + 0.45);
    osc.frequency.linearRampToValueAtTime(480, when + 0.9);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(0.08, when + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.95);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 1);
    return;
  }
  if (id === "nobet") {
    playTone(ctx, when, 740, 0.16, "square", 0.07);
    playTone(ctx, when + 0.22, 520, 0.16, "square", 0.07);
    playTone(ctx, when + 0.44, 740, 0.16, "square", 0.07);
    return;
  }
  if (id === "kapi") {
    playTone(ctx, when, 659, 0.28, "sine", 0.18);
    playTone(ctx, when + 0.32, 523, 0.45, "sine", 0.16);
    return;
  }
  playTone(ctx, when, 880, 0.32, "sine", 0.18);
}

async function playAlarmCycle(id) {
  const sound = ALARM_SOUNDS.find((item) => item.id === id) || ALARM_SOUNDS[0];
  const player = alarmAudio(sound);
  try {
    player.pause();
    player.currentTime = 0;
    player.muted = false;
    player.volume = 1;
    await player.play();
    alarmBlocked = false;
    return true;
  } catch {
    /* wav engellenirse web audio dene */
  }
  const ctx = await ensureAlarmContext();
  if (!ctx || ctx.state !== "running") {
    alarmBlocked = true;
    return false;
  }
  playWebAlarmCycle(ctx, sound.id);
  alarmBlocked = false;
  return true;
}

function veresiyePencere(komut) {
  try {
    const kapi = window.chrome && window.chrome.webview;
    if (kapi) kapi.postMessage(komut);
  } catch { /* masaustu disi */ }
}

let alarmOne = false;

function paintAlarmOverlay() {
  const overlay = $("#alarm-overlay");
  if (!overlay) return;
  if (!alarmNotes.length) {
    overlay.hidden = true;
    overlay.innerHTML = "";
    if (alarmOne) {
      alarmOne = false;
      veresiyePencere("alarm-kapat");
    }
    return;
  }
  overlay.hidden = false;
  if (!alarmOne) {
    alarmOne = true;
    veresiyePencere("alarm-ac");
  }
  overlay.innerHTML = `
    <div class="alarm-window" role="dialog" aria-modal="true">
      <button class="alarm-flash" type="button" data-act="unlock-alarm">
        <p class="alarm-kicker">Hatırlatma</p>
        <h2>${alarmNotes.map((note) => esc(note)).join("<br>")}</h2>
        ${alarmMuted ? `<p class="alarm-sound-hint">Ses kapalı</p>` : alarmBlocked ? `<p class="alarm-sound-hint">Sesi açmak için buraya tıklayın</p>` : `<p class="alarm-sound-hint">Alarm çalıyor</p>`}
      </button>
      ${alarmErteleAcik ? `<div class="alarm-ertele">
        <button class="btn alarm-snooze" type="button" data-act="snooze-dakika" data-dakika="5">5 dk</button>
        <button class="btn alarm-snooze" type="button" data-act="snooze-dakika" data-dakika="15">15 dk</button>
        <button class="btn alarm-snooze" type="button" data-act="snooze-dakika" data-dakika="30">30 dk</button>
        <button class="btn alarm-snooze" type="button" data-act="snooze-dakika" data-dakika="45">45 dk</button>
      </div>` : ""}
      <div class="alarm-actions">
        <button class="btn alarm-snooze${alarmErteleAcik ? " active" : ""}" type="button" data-act="snooze-alarm">Ertele</button>
        <button class="btn" type="button" data-act="mute-alarm">Sessize al</button>
        <button class="btn danger alarm-close" type="button" data-act="silence-alarm">Kapat</button>
      </div>
    </div>`;
}

function startAlarmSound() {
  if (alarmOn) return;
  clearTimeout(previewTimer);
  alarmOn = true;
  const tick = async () => {
    if (!alarmOn) return;
    const sound = selectedSound();
    await playAlarmCycle(sound.id);
    if (alarmOn) paintAlarmOverlay();
    alarmTimer = setTimeout(tick, sound.gap);
  };
  tick();
}

function stopAlarmSound() {
  alarmOn = false;
  clearTimeout(alarmTimer);
  for (const player of alarmPlayers.values()) {
    try { player.pause(); } catch { /* yok */ }
  }
}

async function previewAlarm() {
  if (alarmOn) return;
  clearTimeout(previewTimer);
  await unlockAlarmAudio();
  const sound = selectedSound();
  let left = 2;
  const tick = async () => {
    if (alarmOn || left <= 0) return;
    left -= 1;
    await playAlarmCycle(sound.id);
    previewTimer = setTimeout(tick, sound.gap);
  };
  tick();
}

async function dismissAlarmPopup(mode, password = "", dakika = 5) {
  await unlockAlarmAudio();
  stopAlarmSound();
  alarmBlocked = false;
  if (mode === "snooze") {
    await api("/api/task-reminders/snooze", { method: "POST", body: { dakika } });
    toast(`Hatırlatma ${dakika} dakika ertelendi.`);
  } else {
    await api("/api/task-reminders/kapat", { method: "POST", body: { password } });
    toast("Hatırlatma kapatıldı.");
  }
  alarmErteleAcik = false;
  alarmMuted = false;
  alarmSessizYazildi = false;
  alarmIds = [];
  alarmNotes = [];
  paintAlarmOverlay();
  watchTasks();
}

async function muteAlarmPopup() {
  stopAlarmSound();
  alarmMuted = true;
  if (!alarmSessizYazildi) {
    alarmSessizYazildi = true;
    try { await api("/api/task-reminders/sessiz", { method: "POST", body: {} }); } catch { /* ses yine de kesilir */ }
  }
  paintAlarmOverlay();
}

async function watchTasks() {
  if (!state.me) return;
  try {
    const data = await api("/api/task-reminders/pending");
    if (!data.ringing.length) {
      if (alarmNotes.length || alarmOn || alarmMuted) {
        alarmNotes = [];
        alarmIds = [];
        alarmErteleAcik = false;
        alarmMuted = false;
        alarmSessizYazildi = false;
        stopAlarmSound();
        paintAlarmOverlay();
      }
      return;
    }
    const ids = data.ringing.map((row) => row.id);
    const yeni = ids.some((id) => !alarmIds.includes(id));
    if (yeni) {
      alarmMuted = false;
      alarmSessizYazildi = false;
    }
    alarmIds = ids;
    alarmNotes = data.ringing.map((row) => row.note);
    paintAlarmOverlay();
    if (alarmMuted) {
      stopAlarmSound();
      return;
    }
    if (!alarmOn || yeni) {
      stopAlarmSound();
      startAlarmSound();
    }
  } catch {
    /* bir sonraki kontrolde yeniden dener */
  }
}

function startTaskWatch() {
  clearInterval(taskTimer);
  bindAlarmUnlock();
  watchTasks();
  taskTimer = setInterval(watchTasks, 2000);
}

function openPasswordForm() {
  state.modal = "own-password";
  openModal(`
    <h3>Şifre değiştir</h3>
    <p class="muted">${esc(state.me.displayName)} · kendi giriş şifresi</p>
    <label><span>Mevcut şifre</span><input id="current-password" type="password" autofocus></label>
    <label><span>Yeni şifre</span><input id="new-password" type="password"></label>
    <label><span>Yeni şifre tekrar</span><input id="new-password-2" type="password"></label>
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="save-password">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#current-password").focus();
}

async function savePassword() {
  const error = $("#form-error");
  const next = $("#new-password").value;
  if (next !== $("#new-password-2").value) {
    error.textContent = "Yeni şifre tekrarı aynı değil.";
    return;
  }
  try {
    await api("/api/password", {
      method: "POST",
      body: { currentPassword: $("#current-password").value, newPassword: next },
    });
    closeModal();
    toast("Şifre değişti.");
  } catch (caught) {
    error.textContent = caught.message;
  }
}

function openActionPasswordForm() {
  state.modal = "action-password";
  openModal(`
    <h3>Yetkili şifreyi değiştir</h3>
    <p class="muted">E-postanıza gelen 6 haneli kodu ve yeni yetkili şifreyi yazın.</p>
    <label><span>Doğrulama kodu</span><input id="action-code" inputmode="numeric" autocomplete="one-time-code" autofocus></label>
    <label><span>Yeni yetkili şifre</span><input id="action-new" type="password"></label>
    <label><span>Yeni yetkili şifre tekrar</span><input id="action-new-2" type="password"></label>
    <p class="error" id="form-error"></p>
    <button class="btn" type="button" data-act="request-action-code">Kodu yeniden gönder</button>
    <button class="btn primary" type="button" data-act="save-action-password">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#action-code").focus();
}

async function requestActionCode() {
  try {
    const result = await api("/api/action-password/request", { method: "POST", body: {} });
    toast(`Kod gönderildi: ${result.email}`);
  } catch (caught) {
    if ($("#form-error")) $("#form-error").textContent = caught.message;
    else toast(caught.message);
  }
}

async function saveActionPassword() {
  const error = $("#form-error");
  const next = $("#action-new").value;
  if (next !== $("#action-new-2").value) {
    error.textContent = "Yeni yetkili şifre tekrarı aynı değil.";
    return;
  }
  try {
    await api("/api/action-password/confirm", {
      method: "POST",
      body: { code: $("#action-code").value, newActionPassword: next },
    });
    closeModal();
    toast("Yetkili şifre değişti.");
    if (state.view === "ayar") await showView("ayar");
  } catch (caught) {
    if (error) error.textContent = caught.message;
  }
}

async function saveOwnerEmail() {
  askGate("password", "Yetkili e-posta", async (extra) => {
    await api("/api/owner-email", {
      method: "POST",
      body: { email: $("#owner-email").value, ...extra },
    });
    toast("Yetkili e-posta kaydedildi.");
    await showView("ayar");
  });
}

async function saveMailPassword() {
  const mailPassword = $("#mail-password")?.value || "";
  if (mailPassword.length < 4) {
    toast("E-posta gönderim şifresi en az 4 karakter olmalı.");
    return;
  }
  askGate("password", "E-posta gönderim şifresi", async (extra) => {
    await api("/api/mail-password", {
      method: "POST",
      body: { mailPassword, ...extra },
    });
    toast("Gönderim şifresi kaydedildi.");
    await showView("ayar");
  });
}

function openModal(inner, hint) {
  $("#modal-root").innerHTML = `<div class="modal-back"><div class="modal" role="dialog"><button class="modal-x" type="button" data-act="close-modal" aria-label="Kapat">×</button><div class="modal-body">${inner}</div></div></div>`;
  if (hint) setHint(hint);
}

function closeModal() {
  const root = $("#modal-root");
  if (root) root.innerHTML = "";
  state.modal = null;
  state.gate = null;
  const next = state.afterModal;
  state.afterModal = null;
  if (state.me) defaultHint();
  if (next) next();
}

function openReminders(data) {
  state.modal = "reminders";
  openModal(`
    <h3>Vadesi gelen veresiyeler</h3>
    <p class="muted">Beklenen ödeme günü bugün veya daha önce olan kayıtlar. Borcu kapanan hasta listeden düşer.</p>
    <table><thead><tr><th>Hasta</th><th>Telefon</th><th>Yakın</th><th>İçerik</th><th>Tutar</th><th>Vade</th></tr></thead><tbody>
      ${data.rows.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.phoneDisplay)}</td><td>${esc(row.memberName)}</td><td>${esc(row.content)}</td><td>${money(row.amountKurus)}</td><td>${esc(formatYmd(row.remindOn))}<br><small>${row.lateDays === 0 ? "Bugün" : `${row.lateDays} gündür`}</small></td></tr>`).join("") || `<tr><td colspan="6">Vadesi gelen kayıt yok.</td></tr>`}
    </tbody></table>
    <label class="checkline"><input id="vade-gizle" type="checkbox" data-draft="ignore"> Bir daha gösterme</label>
    <p class="muted">İşaretlemeden Görüldü derseniz program her açılışta bu listeyi yeniden gösterir. İşaretlerseniz bugün bir daha açılmaz. Yarın güncel liste yine gelir.</p>
    <div class="toolbar">
      <button class="btn primary" type="button" data-act="vade-goruldu">Görüldü</button>
    </div>`, [["Esc", "Kapat"]]);
}

async function openCustomerPicker() {
  state.modal = "customers";
  state.listIndex = 0;
  openModal(`
    <h3>Müşteri seç</h3>
    <input id="picker-q" data-draft="ignore" placeholder="Ad, telefon veya not" autofocus>
    <div id="picker-list"></div>`, [["Yazın", "Ara"], ["Ok", "Gez"], ["Enter", "Seç"], ["Esc", "Vazgeç"]]);
  $("#picker-q").focus();
  await searchPicker("");
}

async function searchPicker(query) {
  const data = await api(`/api/customers?q=${encodeURIComponent(query)}`);
  state.rows = data.customers.flatMap((row) => searchResultLines(row, query).map((line) => ({ ...line, row })));
  state.listIndex = 0;
  paintPicker();
}

function paintPicker() {
  const list = $("#picker-list");
  if (!list) return;
  list.innerHTML = state.rows.map((row, index) => `
    <button type="button" class="picker-item ${index === state.listIndex ? "active" : ""}" data-act="pick-customer" data-id="${row.id}">
      <strong>${esc(row.label)}</strong><br><small>${esc(row.row.phoneDisplay)} · ${money(row.row.balance)} TL ${row.row.note ? "· " + esc(row.row.note) : ""}</small>
    </button>`).join("") || `<p class="muted">Hasta yok.</p>`;
  list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}

async function chooseCustomer(id) {
  state.card = await api(`/api/customers/${id}`);
  state.entry.memberId = null;
  state.entry.content = "";
  state.entry.icerikNotu = "";
  tutarTaslagiSil();
  state.payMode = "";
  state.sheet = "";
  state.page = 9999;
  sessionStorage.setItem("customerId", String(id));
  closeModal();
  await showView("ekstre");
}

function openMemberPicker() {
  if (!state.card) return toast("Önce hasta seçin.", true);
  const family = state.card.customer.family;
  state.modal = "members";
  openModal(`
    <h3>Yakın seç</h3>
    <button class="picker-item" type="button" data-act="pick-member" data-id="">${esc(customerName())} · Kendisi</button>
    ${family.map((member) => `<button class="picker-item" type="button" data-act="pick-member" data-id="${member.id}">${esc(member.name)} · ${esc(member.relation)}</button>`).join("") || `<p class="muted">Yakın yok. Artı ile ekleyin.</p>`}
  `, [["Enter", "Seç"], ["Esc", "Vazgeç"]]);
}

async function openTemplatePicker() {
  let kayitli = [];
  try {
    const data = await api("/api/templates");
    kayitli = (data.templates || []).filter((item) => item && item.id && item.label);
  } catch { kayitli = []; }
  const sabit = VERESIYE_TITLES.filter((item) => item !== "Diğer").map((label) => ({ id: "", label }));
  const satirlar = kayitli.length ? kayitli : sabit;
  state.modal = "templates";
  openModal(`
    <h3>Veresiye içeriği</h3>
    <div class="icerik-liste">
      ${satirlar.map((item) => `<div class="icerik-satir"><button class="picker-item" type="button" data-act="pick-template" data-label="${esc(item.label)}">${esc(item.label)}</button><input class="icerik-not" data-not="${esc(item.label)}" placeholder="Not">${item.id ? `<button class="btn slim danger" type="button" data-act="sil-icerik" data-id="${item.id}" data-label="${esc(item.label)}">Sil</button>` : ""}</div>`).join("")}
      <div class="icerik-satir tek"><button class="picker-item" type="button" data-act="pick-template" data-label="Diğer">Diğer</button></div>
    </div>
    <label id="custom-title-wrap" hidden><span>Açıklama</span><input id="custom-title" placeholder="Açıklama yazın"></label>
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" id="use-custom-title" data-act="use-custom-title" hidden>Kullan</button>
  `, [["Enter", "Seç"], ["Esc", "Vazgeç"]]);
}

function openStatement() {
  if (!state.card) return;
  const preset = statementPreset(istanbulToday());
  state.modal = "statement";
  openModal(`
    <h3 class="screen-only">Ekstre yazdır</h3>
    <div class="statement-sheet">
      <p class="statement-pharmacy" id="statement-pharmacy"></p>
      <h2 id="statement-name"></h2>
      <p id="statement-phone"></p>
      <p id="statement-range"></p>
      <div id="statement-preview"></div>
    </div>
    <div class="toolbar screen-only">
      <label><span>Başlangıç</span><input id="statement-from" data-draft="ignore" type="date" value="${preset.from}"></label>
      <label><span>Bitiş</span><input id="statement-to" data-draft="ignore" type="date" value="${preset.to}"></label>
      <button class="btn slim" type="button" data-act="load-statement">Göster</button>
      <button class="btn slim" type="button" data-act="statement-reset">Geri</button>
    </div>
    <div class="toolbar screen-only" id="statement-actions" hidden>
      <button class="btn slim" type="button" data-act="save-statement-pdf">PDF Kaydet</button>
      <button class="btn slim" type="button" data-act="print-statement-page">Yazdır</button>
    </div>
  `, [["Esc", "Kapat"]]);
  loadStatement();
}

async function loadStatement() {
  const from = $("#statement-from")?.value;
  const to = $("#statement-to")?.value;
  const preview = $("#statement-preview");
  if (!from || !to || !preview || !state.card) return;
  const actions = $("#statement-actions");
  if (from > to) {
    if (actions) actions.hidden = true;
    preview.innerHTML = `<p class="error">Başlangıç tarihi bitişten sonra olamaz.</p>`;
    return;
  }
  const data = await api(`/api/customers/${state.card.customer.id}/statement?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const pharmacy = $("#statement-pharmacy");
  if (pharmacy) pharmacy.textContent = data.pharmacy || "";
  $("#statement-name").textContent = data.customer.name;
  $("#statement-phone").textContent = data.customer.phoneDisplay;
  $("#statement-range").textContent = `${formatYmd(data.from)} – ${formatYmd(data.to)}`;
  const pasif = Boolean(data.customer?.pasif || state.card?.customer?.pasif);
  const rows = data.movements.map((row) => `<tr class="${pasif ? "pasif" : ""}">
    <td>${esc(formatStamp(row.createdAt))}</td>
    <td>${esc(formatYmd(row.olayTarihi || ""))}</td>
    <td class="money-${toneOf(row.type)}">${esc(row.typeLabel)}</td>
    <td>${esc(row.content || "")}${row.icerikNotu ? `<span class="icerik-notu">${esc(row.icerikNotu)}</span>` : ""}</td>
    <td class="amount money-${toneOf(row.type)}">${money(row.amountKurus)}</td>
  </tr>`).join("");
  const totals = data.totals;
  if (actions) actions.hidden = false;
  preview.innerHTML = `
    <p>Açılış bakiyesi: <strong>${money(data.opening)} TL</strong></p>
    <div class="statement-preview">
      <table class="sheet"><thead><tr><th>İşlem tarihi</th><th>Veresiye / tahsilat tarihi</th><th>Tür</th><th>Açıklama</th><th class="amount">Tutar</th></tr></thead><tbody>
        ${rows || `<tr><td colspan="5" class="muted">Bu aralıkta hareket yok.</td></tr>`}
      </tbody></table>
    </div>
    <p>Kapanış bakiyesi: <strong>${money(data.closing)} TL</strong></p>
    <p class="statement-totals">Veresiye ${money(totals.veresiye)} · Tahsilat ${money(totals.tahsilat)} · İade ${money(totals.iade)} · İskonto ${money(totals.iskonto)} · Yuvarlama ${money(totals.yuvarlama)}</p>`;
}

function patientFacts(customer, showNote) {
  const identity = patientIdentity(customer);
  const phoneOk = validPhone(customer.phone);
  const phoneText = phoneOk ? customer.phoneDisplay : "Telefon yok";
  return `
    <dl class="patient-facts">
      <dt>İsim</dt><dd>${esc(identity.givenName || "—")}</dd>
      <dt>Soyisim</dt><dd>${esc(identity.surname || "—")}</dd>
      <dt>Telefon numarası</dt><dd>${esc(phoneText)}</dd>
      <dt>TC numarası</dt><dd>${esc(customer.tc || "—")}</dd>
      <dt>Adres</dt><dd>${esc(customer.address || "—")}</dd>
      ${showNote ? `<div class="span"><dt>Hasta Hatırlama Notu</dt><dd>${esc(customer.note || "—")}</dd></div>` : ""}
    </dl>`;
}

function openNewPatient() {
  state.modal = "patient";
  openModal(`
    <h3>Yeni hasta</h3>
    <p class="muted">İsim, soyisim ve telefon zorunludur. TC, adres ve hasta hatırlama notu boş bırakılabilir.</p>
    <label><span>İsim</span><input id="new-given" autofocus></label>
    <label><span>Soyisim</span><input id="new-surname"></label>
    <label><span>Telefon numarası</span><input id="new-phone" data-phone placeholder="(5xx)xxx xx xx"></label>
    <label><span>TC numarası</span><input id="new-tc" inputmode="numeric" maxlength="11" placeholder="11 hane, boş bırakılabilir"></label>
    <label><span>Adres</span><input id="new-address" placeholder="Mahalle, sokak, no"></label>
    <label><span>Hasta Hatırlama Notu</span><input id="new-note" placeholder="örnek: mahalle bakkalı"></label>
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="save-patient">Kartı aç (Enter)</button>
  `, [["Enter", "Kartı aç"], ["Esc", "Vazgeç"]]);
  if (state.query.trim()) $("#new-given").value = state.query.trim();
  $("#new-given").focus();
}

function openEditPatient() {
  if (!state.card?.customer) return toast("Önce hasta seçin.", true);
  const customer = state.card.customer;
  const identity = patientIdentity(customer);
  state.modal = "edit-patient";
  state.pasifSebep = "";
  openModal(`
    <h3>Hasta Düzelt</h3>
    <p class="muted">Telefon, adres ve hasta hatırlama notunu güncelleyebilirsiniz. Eski aktarılan kayıtlarda telefon zorunlu değildir. Adres ve not boş bırakılabilir.</p>
    <label><span>İsim</span><input id="edit-given" value="${esc(identity.givenName)}" readonly></label>
    <label><span>Soyisim</span><input id="edit-surname" value="${esc(identity.surname)}" readonly></label>
    <label><span>Telefon numarası</span><input id="edit-phone" data-phone placeholder="(5xx)xxx xx xx" value="${esc(customer.phoneDisplay || "")}" autofocus></label>
    <label><span>TC numarası</span><input id="edit-tc" inputmode="numeric" maxlength="11" placeholder="11 hane, boş bırakılabilir" value="${esc(customer.tc || "")}"></label>
    <label><span>Adres</span><input id="edit-address" value="${esc(customer.address || "")}" placeholder="Mahalle, sokak, no"></label>
    <label><span>Hasta Hatırlama Notu</span><input id="edit-note" value="${esc(customer.note || "")}" placeholder="örnek: mahalle bakkalı"></label>
    ${customer.pasif ? (state.me?.ownerDesk ? `<button class="btn" type="button" data-act="aktif-et">Kartı yeniden aç</button>` : `<p class="muted">Bu kart pasif. Yeniden açmak ana makinaya aittir.</p>`) : `<div class="choices" id="pasif-secim"><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Vefat">Pasif et · Vefat</button><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Adres değişikliği">Pasif et · Adres değişikliği</button><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Diğer">Pasif et · Diğer</button></div><label id="pasif-not-wrap" hidden><span>Diğer notu</span><input id="pasif-not"></label>`}
    <p class="error" id="form-error"></p>
    <button class="btn danger" type="button" data-act="sil-hasta">Kartı sil</button>
    <button class="btn primary" type="button" data-act="save-edit-patient">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#edit-phone")?.focus();
}

function uyariSayisi(home) {
  return Number(home?.geriyeSayisi || 0) + Number(home?.pasifSayisi || 0) + Number(home?.aktarimSayisi || 0) + Number(home?.aktifSayisi || 0);
}

function gorulduBaslik(kind) {
  return `<th><label class="checkline" data-act="goruldu-tumu" data-kind="${kind}"><input type="checkbox"> Tümünü seç</label></th>`;
}

function aktarimBolumu(rows) {
  if (!state.me?.ownerDesk) return `<p class="muted">Bu liste ana makinada görünür.</p>`;
  if (!rows.length) return `<p class="muted">Görülmemiş aktarım yok.</p>`;
  return `<p class="muted">Satıra tıklayınca aktarılan ekstre satırları açılır.</p><table><thead><tr><th>Özet</th><th>Yazan</th><th>Makina</th><th>Zaman</th>${gorulduBaslik("aktarim")}</tr></thead><tbody>
    ${rows.map((row) => `<tr class="aktarim-satir" data-act="aktarim-oku" data-id="${row.id}"><td>${esc(row.ozet || "")}</td><td>${esc(row.userName || "")}</td><td>${esc(row.machine || "")}</td><td>${esc(formatStamp(row.at))}</td><td><label class="checkline" data-act="aktarim-goruldu" data-id="${row.id}"><input type="checkbox" data-id="${row.id}"> Görüldü</label></td></tr>`).join("")}
  </tbody></table>`;
}

async function openAktarimDetay(id) {
  const data = await api(`/api/aktarim/${id}`);
  const satirlar = data.satirlar || [];
  const govde = satirlar.length
    ? `<div class="aktar-ozet">${satirlar.map((row) => {
      if (row.yok) return `<article><p>Bu ekstre satırı kartla birlikte silinmiş.</p></article>`;
      const icerik = [row.content || "", row.icerikNotu || ""].filter(Boolean).join(" · ") || "—";
      const yer = row.silindi ? "Bu satır sonradan silinmiş." : `Şu an ${row.customerName || ""} kartında.`;
      return `<article>
        <strong>${esc(row.typeLabel || "")} · ${money(row.amountKurus)} TL</strong>
        <p>${esc(icerik)}</p>
        <p>Yakın: ${esc(row.memberName || "—")}</p>
        <p>İşlem tarihi: ${esc(formatStamp(row.createdAt))}</p>
        <p>Veresiye / tahsilat tarihi: ${esc(formatYmd(row.olayTarihi || ""))}</p>
        <p>${esc(yer)}</p>
      </article>`;
    }).join("")}</div>`
    : `<p>Bu aktarım kaydı satır listesi tutulmadan önce alınmış. Yeni aktarımlarda satıra tıklayınca ekstre satırları açılır.</p>`;
  state.modal = "aktarim-detay";
  openModal(`
    <h3>Aktarılan ekstre satırları</h3>
    <p>${esc(data.ozet || "")}</p>
    ${govde}
  `, [["Esc", "Kapat"]]);
}

async function kartiYenile() {
  await showView(state.view || "ekstre");
}

function hastaSecimSatiri(item, act) {
  const ek = [item.phoneDisplay || "Telefon yok", item.tc ? `TC ${item.tc}` : ""].filter(Boolean).join(" · ");
  return `<button class="picker-item" type="button" data-act="${act}" data-id="${item.id}" data-name="${esc(item.name)}"><strong>${esc(item.name)}</strong><br><small>${esc(ek)}</small></button>`;
}

async function openHastaSecim({ baslik, aciklama, act }) {
  state.modal = "hasta-secim";
  state.hastaSecim = { act };
  openModal(`
    <h3>${baslik}</h3>
    <p class="muted">${aciklama}</p>
    <label><span>Hasta bul</span><input id="hasta-sec-ara" data-draft="ignore" placeholder="İsim, TC veya telefon" autofocus></label>
    <div id="hasta-sec-liste"></div>
  `, [["Esc", "Vazgeç"]]);
  await hastaSecimAra("");
  $("#hasta-sec-ara")?.focus();
}

async function hastaSecimAra(sorgu) {
  const sira = (state.hastaSecimSira || 0) + 1;
  state.hastaSecimSira = sira;
  const data = await api(`/api/customers?q=${encodeURIComponent(sorgu)}`);
  if (sira !== state.hastaSecimSira || !state.hastaSecim) return;
  const ben = state.card?.customer?.id;
  const liste = (data.customers || []).filter((item) => item.id !== ben);
  const kutu = $("#hasta-sec-liste");
  if (!kutu) return;
  kutu.innerHTML = liste.length
    ? liste.map((item) => hastaSecimSatiri(item, state.hastaSecim.act)).join("")
    : `<p class="muted">Bu aramaya uyan hasta yok.</p>`;
}

async function openBirlestir() {
  state.aktarSatir = false;
  state.aktarIds = [];
  await openHastaSecim({
    baslik: "Ekstre birleştir",
    aciklama: "İki kartın veresiye ve tahsilatları, seçeceğiniz kişinin kartında toplanır.",
    act: "birlestir-sec",
  });
}

async function openSatirAktar(ids) {
  state.aktarSatir = true;
  state.aktarIds = ids;
  await openHastaSecim({
    baslik: "Seçilenleri aktar",
    aciklama: `${ids.length} kayıt hangi karta gitsin?`,
    act: "aktar-hedef",
  });
}

function uyariRozeti(home) {
  const rozet = $("#geriye-badge");
  if (!rozet || !home) return;
  const sayi = uyariSayisi(home);
  rozet.hidden = sayi < 1;
  rozet.textContent = String(sayi);
  rozet.closest(".navbtn")?.classList.toggle("uyari-yan", sayi > 0);
}

async function silHasta() {
  if (!state.card?.customer) return;
  const customer = state.card.customer;
  const hareket = (state.card.movements || []).some((row) => !row.deletedAt);
  const soru = hareket
    ? `${customer.name} kartının ekstresinde hareket var. Kart ve hareketler kalıcı olarak silinsin mi?`
    : `${customer.name} kartı silinsin mi?`;
  if (!window.confirm(soru)) return;
  try {
    await api("/api/customers/sil", { method: "POST", body: { id: customer.id } });
    state.card = null;
    closeModal();
    toast("Hasta kartı silindi.");
    await showView("liste");
  } catch (error) {
    const box = $("#form-error");
    if (box) box.textContent = error.message;
    else toast(error.message, true);
  }
}

async function secilenYedekleriSil() {
  const secilen = [...document.querySelectorAll("[data-yedek-sec]:checked")].map((kutu) => ({
    category: kutu.dataset.category,
    name: kutu.dataset.name,
  }));
  if (!secilen.length) return toast("Silinecek yedek seçin.", true);
  if (!window.confirm(`${secilen.length} yedek kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`)) return;
  try {
    await api("/api/backups/sil", { method: "POST", body: { dosyalar: secilen } });
    toast("Seçilen yedekler silindi.");
    await showView("ayar");
  } catch (error) {
    toast(error.message, true);
  }
}

async function saveEditPatient() {
  if (!state.card?.customer) return;
  holdSubmit("[data-act='save-edit-patient']");
  try {
    const phone = $("#edit-phone")?.value || "";
    const note = $("#edit-note")?.value || "";
    const address = $("#edit-address")?.value || "";
    const body = { note, address, tc: $("#edit-tc")?.value || "" };
    if (String(phone).trim()) {
      if (!validPhone(phone)) throw new Error("Telefon 10 hane olmalı.");
      body.phone = phone;
    }
    const pasiflendi = Boolean(state.pasifSebep && !state.card.customer.pasif);
    if (pasiflendi) {
      await api("/api/customers/pasif", { method: "POST", body: { id: state.card.customer.id, sebep: state.pasifSebep, not: $("#pasif-not")?.value || "" } });
    }
    await api(`/api/customers/${state.card.customer.id}`, { method: "PATCH", body });
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    closeModal();
    toast(pasiflendi ? "Kart pasif yapıldı." : "Hasta bilgisi güncellendi.");
    if (pasiflendi) uyariRozeti(await api("/api/home"));
    await showView(state.view);
  } catch (error) {
    const box = $("#form-error");
    if (box) box.textContent = error.message || "Kaydedilemedi.";
    else toast(error.message || "Kaydedilemedi.", true);
  } finally {
    releaseSubmit("[data-act='save-edit-patient']");
  }
}

function openMemberForm() {
  if (!state.card) return toast("Önce hasta seçin.", true);
  state.modal = "member";
  openModal(`
    <h3>${esc(customerName())} yakını</h3>
    <label><span>Yakınlık</span><select id="relation">${RELATIONS.map((item) => `<option>${esc(item)}</option>`).join("")}</select></label>
    <label id="relation-custom-wrap" hidden><span>Yakınlık</span><input id="relation-custom" placeholder="örnek: komşunun oğlu"></label>
    <label><span>Ad</span><input id="member-name" autofocus></label>
    <label><span>TC numarası</span><input id="member-tc" inputmode="numeric" maxlength="11" placeholder="11 hane, boş bırakılabilir"></label>
    ${(state.card.customer.family || []).map((member) => `<label><span>${esc(member.relation)}: ${esc(member.name)} TC</span><input data-yakin-tc="${member.id}" inputmode="numeric" maxlength="11" value="${esc(member.tc || "")}" placeholder="11 hane, boş bırakılabilir"></label>`).join("")}
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="save-member">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#member-name").focus();
}

function askGate(mode, title, done) {
  state.gate = { mode, done };
  state.modal = mode;
  if (mode === "password") {
    openModal(`
      <h3>${esc(title)}</h3>
      <p>Yetkili şifresi olmadan kayıt değişmez.</p>
      <label><span>Yetkili şifresi</span><input id="gate-password" type="password" autofocus></label>
      <p class="error" id="form-error"></p>
      <button class="btn primary" type="button" data-act="submit-gate">Onayla (Enter)</button>
    `, [["Enter", "Onayla"], ["Esc", "Vazgeç"]]);
    $("#gate-password").focus();
    return;
  }
  openModal(`
    <h3>${esc(title)}</h3>
    <p>Neden bu işlem yapılsın?</p>
    <div class="reason-list">
      ${REASONS.map((reason) => `<label class="reason-row" data-act="pick-reason"><input type="radio" name="reason" value="${reason.code}"><span>${esc(reason.label)}</span></label>`).join("")}
    </div>
    <label><span id="reason-caption">Açıklama</span><textarea id="reason-note" rows="3" placeholder=""></textarea></label>
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="submit-gate">Gönder (Enter)</button>
  `, [["Enter", "Gönder"], ["Esc", "Vazgeç"]]);
}

function currentMovement(id) {
  return state.card?.movements.find((row) => row.id === Number(id));
}

function openEdit(id) {
  const row = currentMovement(id);
  if (!row) return;
  if (row.pending) return toast("Bu kayıt onay bekliyor.", true);
  state.pendingId = row.id;
  state.modal = "edit";
  openModal(`
    <h3>Düzeltme</h3>
    <p class="muted">${esc(row.memberName)} · ${esc(row.content)}</p>
    ${row.type === "veresiye" ? `
      <label><span>Veresiye tarihi</span><input id="edit-olay" type="date" value="${esc(row.olayTarihi || "")}"></label>
      <label><span>İçerik</span><input id="edit-content" value="${esc(row.content)}"></label>
      <label><span>Tutar</span><input id="edit-amount" data-money inputmode="decimal" autocomplete="off" value="${money(row.amountKurus)}"></label>
      <label><span>Yuvarlanmış tutar</span><input id="edit-rounded" data-money inputmode="decimal" autocomplete="off" value="${money(row.roundedKurus)}"></label>
      <label><span>Hatırlatma tarihi</span><input id="edit-remind" type="date" value="${esc(row.remindOn || "")}"></label>
    ` : `${row.type === "tahsilat" ? `<label><span>Tahsilat tarihi</span><input id="edit-olay" type="date" value="${esc(row.olayTarihi || "")}"></label>` : ""}<label><span>Tutar</span><input id="edit-amount" data-money inputmode="decimal" autocomplete="off" value="${money(row.amountKurus)}"></label>`}
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="continue-edit">Devam</button>
  `);
}

function newRequestId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function holdSubmit(selector) {
  const button = document.querySelector(selector);
  if (!button || button.disabled) return;
  button.disabled = true;
  button.dataset.label = button.textContent;
  button.textContent = "Kaydediliyor…";
}

function releaseSubmit(selector) {
  const button = document.querySelector(selector);
  if (!button) return;
  button.disabled = false;
  if (button.dataset.label) button.textContent = button.dataset.label;
}

function modalDraft() {
  const fields = [...document.querySelectorAll("#modal-root input, #modal-root textarea, #modal-root select")];
  return formHasDraft(fields.map((field) => ({
    draft: field.dataset.draft,
    kind: field.type === "radio" || field.type === "checkbox" ? "check" : "text",
    checked: field.checked,
    defaultChecked: field.defaultChecked,
    value: field.value,
    defaultValue: field.defaultValue,
  })));
}

function requestClose() {
  if (modalDraft() && !window.confirm("Kaydedilmemiş bilgiler var. Kapatılsın mı?")) return;
  closeModal();
}

async function saveVeresiye() {
  if (!state.card) return toast("Hasta seçin.", true);
  if (state.entry.saving) return;
  state.entry.saving = true;
  holdSubmit("[data-act='save-veresiye']");
  if (!state.entry.requestId) state.entry.requestId = newRequestId();
  const amountText = $("#tutar").value;
  const roundedText = $("#yuvarlanmis").value || amountText;
  const error = $("#form-error");
  try {
    await api("/api/veresiye", {
      method: "POST",
      body: {
        customerId: state.card.customer.id,
        memberId: state.entry.memberId,
        content: state.entry.content,
        amount: amountText,
        rounded: roundedText,
        remindDays: Number($("#remind").value),
        olayTarihi: $("#olay-tarihi")?.value || "",
        icerikNotu: state.entry.icerikNotu || "",
        requestId: state.entry.requestId,
      },
    });
    toast("Veresiye kaydedildi.");
    state.entry.content = "";
    state.entry.icerikNotu = "";
    veresiyeTaslagiSil();
    state.sheet = "";
    state.page = 9999;
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    await showView("ekstre");
    state.entry.requestId = "";
  } catch (caught) {
    if (error) error.textContent = caught.message;
    else toast(caught.message, true);
  } finally {
    state.entry.saving = false;
    releaseSubmit("[data-act='save-veresiye']");
  }
}

function syncMoney() {
  const amountInput = $("#tutar");
  const roundedInput = $("#yuvarlanmis");
  const remindInput = $("#remind");
  if (amountInput) state.entry.tutar = amountInput.value;
  if (remindInput) state.entry.remindDays = remindInput.value;
  if (state.sheet === "veresiye" && $("#olay-tarihi")) state.entry.veresiyeTarihi = $("#olay-tarihi").value;
  if (!roundedInput) return;
  if (state.entry.autoRound && amountInput) roundedInput.value = amountInput.value;
  state.entry.yuvarlanmis = roundedInput.value;
  const amount = parseMoney(amountInput?.value);
  const rounded = parseMoney(roundedInput.value);
  const diff = amount != null && rounded != null ? amount - rounded : 0;
  const label = $("#yuvarlanan");
  if (label) label.textContent = money(Math.max(0, diff));
  const days = Number($("#remind")?.value);
  const date = $("#remind-date");
  if (date && Number.isInteger(days)) date.textContent = `Hatırlatma: ${formatYmd(addDaysYmd(istanbulToday(), days))}`;
}

function syncPay() {
  const balance = state.card?.customer.balance || 0;
  const tahsilatInput = $("#tahsilat");
  if (tahsilatInput) state.entry.tahsilat = tahsilatInput.value;
  if (state.sheet === "tahsilat" && $("#olay-tarihi")) state.entry.tahsilatTarihi = $("#olay-tarihi").value;
  const tahsilat = parseMoney(tahsilatInput?.value) || 0;
  const writeoffInput = $("#writeoff");
  if (writeoffInput && state.payMode && document.activeElement !== writeoffInput) {
    writeoffInput.value = money(Math.max(0, balance - tahsilat));
  }
  if (writeoffInput) state.entry.writeoff = writeoffInput.value;
  const writeoff = writeoffInput && state.payChannel !== "iade" && state.payMode ? (parseMoney(writeoffInput.value) || 0) : 0;
  const after = state.payChannel === "iade" ? balance + tahsilat : balance - tahsilat - writeoff;
  const line = $("#pay-after");
  if (line) line.textContent = `İşlem sonrası kalan: ${money(after)} TL`;
}

function linkBar() {
  return `<div id="link-bar" hidden></div>`;
}

let announcedOffline = false;
let offlineTimer = null;
const OFFLINE_GECIKME_MS = 4000;

function baglantiPaneliniUygula(online) {
  const panel = $("#offline");
  if (panel) {
    panel.hidden = online;
    const title = panel.querySelector("h1");
    const body = panel.querySelector("p");
    if (title) title.textContent = MAIN_OFFLINE_TITLE;
    if (body) body.textContent = MAIN_OFFLINE_BODY;
  }
  document.body.classList.toggle("offline", !online);
  const bar = $("#link-bar");
  if (bar) bar.hidden = true;
}

function setLink(online, secenek = {}) {
  if (online) {
    if (offlineTimer) {
      clearTimeout(offlineTimer);
      offlineTimer = null;
    }
    const restored = announcedOffline;
    state.online = true;
    announcedOffline = false;
    baglantiPaneliniUygula(true);
    if (restored) toast("Ana makineye bağlantı kuruldu.");
    return;
  }
  const hemenGoster = () => {
    if (offlineTimer) {
      clearTimeout(offlineTimer);
      offlineTimer = null;
    }
    state.online = false;
    announcedOffline = true;
    baglantiPaneliniUygula(false);
  };
  if (secenek.hemen) {
    hemenGoster();
    return;
  }
  if (!state.online || offlineTimer) return;
  offlineTimer = setTimeout(hemenGoster, OFFLINE_GECIKME_MS);
}

function watchLink() {
  if (watchLink.timer) return;
  watchLink.timer = setInterval(async () => {
    if (watchLink.busy) return;
    watchLink.busy = true;
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error("yok");
      const durum = await response.json().catch(() => null);
      if (durum?.lisans && state.lisans?.kullanilabilir && !durum.lisans.kullanilabilir && durum.lisans.zorunlu) {
        state.lisans = durum.lisans;
        sessionStorage.removeItem("lisans-ertele");
        renderAktivasyon();
        return;
      }
      if (durum?.lisans) state.lisans = durum.lisans;
      const toparla = !state.online || offlineTimer || announcedOffline;
      if (toparla) {
        const yenile = announcedOffline || linkWasDown;
        setLink(true);
        if (!state.me) await boot();
        else if (yenile) await refreshAfterReconnect();
      }
    } catch {
      setLink(false);
    } finally {
      watchLink.busy = false;
    }
  }, 3000);
}

let eventSource = null;
let linkWasDown = false;

async function refreshAfterReconnect() {
  if (!state.me) return;
  const plan = connectionPlan({ sheet: state.sheet, modal: state.modal });
  if (plan === "keep-form") {
    if (state.card?.customer?.id) {
      const fresh = await api(`/api/customers/${state.card.customer.id}`).catch(() => null);
      if (fresh) {
        state.card.customer = fresh.customer;
        state.card.movements = fresh.movements;
        const balance = document.querySelector("[data-balance]");
        if (balance) balance.textContent = `${money(fresh.customer.balance)} TL`;
        const table = $("#sheet-table");
        if (table) table.innerHTML = movementTable(sheetRows(fresh.movements || []).slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE), fresh.customer.balance);
      }
    }
    return;
  }
  await showView(state.view);
}

function connectSse() {
  if (eventSource) eventSource.close();
  const source = new EventSource("/api/events");
  eventSource = source;
  source.onopen = async () => {
    const recover = linkWasDown || announcedOffline;
    linkWasDown = false;
    setLink(true);
    if (!recover || !state.me) return;
    await refreshAfterReconnect();
  };
  source.onerror = () => {
    linkWasDown = true;
    setLink(false);
  };
  source.onmessage = () => {
    if (state.dirty || state.modal || state.sheet) return;
    showView(state.view);
  };
}

function yedekMenusuKapat() {
  document.querySelector(".yedek-menu")?.remove();
}

function yedekMenusuAc(x, y, veri) {
  yedekMenusuKapat();
  const menu = document.createElement("div");
  menu.className = "yedek-menu";
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${Math.max(8, y)}px`;
  menu.innerHTML = `<button type="button" data-act="yedek-kopyala" data-category="${esc(veri.category || "")}" data-name="${esc(veri.name || "")}">Başka konuma kopyala</button>`;
  document.body.appendChild(menu);
}

async function yedegiBaskaYereKopyala(category, name) {
  const klasorPenceresi = () => {
    openModal(`
      <h3>Başka konuma kopyala</h3>
      <p>Yedeğin kopyalanacağı klasörün yolunu yazın. Klasör bu bilgisayarda duruyor olmalı.</p>
      <label><span>Klasör yolu</span><input id="yedek-hedef" placeholder="C:\\Users\\...\\Documents"></label>
      <p class="error" id="form-error"></p>
      <div class="row-actions">
        <button class="btn primary" type="button" data-act="yedek-kopyala-yol" data-category="${esc(category)}" data-name="${esc(name)}">Kopyala</button>
        <button class="btn" type="button" data-act="close-modal">Vazgeç</button>
      </div>
    `, [["Esc", "Vazgeç"]]);
  };
  if (!window.showSaveFilePicker) {
    klasorPenceresi();
    return;
  }
  let hedef;
  try {
    hedef = await window.showSaveFilePicker({
      suggestedName: name,
      types: [{ description: "Veresiye yedeği", accept: { "application/octet-stream": [".db"] } }],
    });
  } catch (error) {
    if (error?.name === "AbortError") return;
    klasorPenceresi();
    return;
  }
  const yanit = await fetch(`/api/yedek-dosya?category=${encodeURIComponent(category)}&name=${encodeURIComponent(name)}`, { credentials: "same-origin" });
  if (!yanit.ok) {
    const data = await yanit.json().catch(() => ({}));
    throw new Error(data.error || "Yedek kopyalanamadı.");
  }
  const yazici = await hedef.createWritable();
  await yazici.write(await yanit.blob());
  await yazici.close();
  toast("Yedek seçilen konuma kopyalandı.");
}

async function secilenYedegiAc() {
  const file = $("#yedek-dosya")?.files?.[0];
  if (!file) throw new Error("Yedek dosyası seçin.");
  const password = $("#restore-password")?.value || "";
  if (!state.online) throw new Error(`${MAIN_OFFLINE_TITLE}. İşlem kaydedilmedi.`);
  const response = await fetch("/api/restore-dosya", {
    method: "POST",
    credentials: "same-origin",
    headers: { "x-veresiye-yetkili": encodeURIComponent(password) },
    body: file,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Yedek açılamadı.");
  closeModal();
  toast(data.message || "Geri yükleme tamamlandı.");
  state.view = "bugun";
  await boot();
}

document.addEventListener("contextmenu", (event) => {
  const satir = event.target.closest?.("[data-yedek-satir]");
  if (!satir || !state.me?.ownerDesk) return;
  event.preventDefault();
  yedekMenusuAc(event.clientX, event.clientY, satir.dataset);
});

document.addEventListener("click", async (event) => {
  if (!event.target.closest(".yedek-menu")) yedekMenusuKapat();
  const target = event.target.closest("[data-act]");
  if (!target) return;
  const act = target.dataset.act;
  try {
    if (act === "machine") {
      document.querySelectorAll(".machine").forEach((button) => button.classList.toggle("active", button === target));
      $("input[name=machine]").value = target.dataset.machine;
    } else if (act === "yildiz-donem") {
      const onceki = state.yildizDonem;
      state.yildizDonem = target.dataset.donem || "";
      try {
        const data = await api(musteriSorgusu(state.query));
        state.ledger = data.customers;
        document.querySelectorAll(".yildiz-sec").forEach((button) => {
          button.classList.toggle("on", (button.dataset.donem || "") === state.yildizDonem);
        });
        paintLedger();
      } catch (error) {
        state.yildizDonem = onceki;
        toast(error.message || "Aralık uygulanamadı.", true);
      }
    } else if (act === "nav") {
      if (target.dataset.view === "islem") state.islemBolum = "";
      if (target.dataset.view === "gunsonu") state.gunsonuBolum = "";
      if (target.dataset.view === "ayar") {
        state.ayarBolum = "";
        state.yedekBolum = "";
      }
      await showView(target.dataset.view);
    } else if (act === "islem-pad") {
      state.islemBolum = target.dataset.bolum || "";
      await showView("islem");
    } else if (act === "islem-padler") {
      state.islemBolum = "";
      await showView("islem");
    } else if (act === "ayar-pad") {
      state.ayarBolum = target.dataset.bolum || "";
      state.yedekBolum = "";
      await showView("ayar");
    } else if (act === "ayar-padler") {
      state.ayarBolum = "";
      state.yedekBolum = "";
      await showView("ayar");
    } else if (act === "yedek-pad") {
      state.yedekBolum = target.dataset.bolum || "";
      await showView("ayar");
    } else if (act === "yedek-padler") {
      state.yedekBolum = "";
      await showView("ayar");
    }
    else if (act === "logout") {
      await api("/api/logout", { method: "POST" });
      sessionStorage.removeItem("customerId");
      renderLogin();
    } else if (act === "gunsonu") await showView("gunsonu");
    else if (act === "reminders") openReminders(await api("/api/reminders"));
    else if (act === "pick-alarm") {
      const id = ALARM_SOUNDS.some((sound) => sound.id === target.dataset.sound) ? target.dataset.sound : "zil";
      localStorage.setItem(`veresiye-alarm-sound-${state.me.id}`, id);
      document.querySelectorAll("[data-act='pick-alarm']").forEach((button) => button.classList.toggle("active", button.dataset.sound === id));
      previewAlarm();
    } else if (act === "preview-alarm") previewAlarm();
    else if (act === "change-password") openPasswordForm();
    else if (act === "kalici-giris") {
      await api("/api/giris-kalici", {
        method: "POST",
        body: {
          username: $("#kalici-kullanici")?.value || "",
          newPassword: $("#kalici-sifre")?.value || "",
          currentPassword: $("#kalici-mevcut")?.value || "",
        },
      });
      toast("Kalıcı giriş kaydedildi.");
      state.me = { ...state.me, username: $("#kalici-kullanici")?.value || state.me.username };
    }
    else if (act === "save-owner-email") await saveOwnerEmail();
    else if (act === "save-mail-password") await saveMailPassword();
    else if (act === "request-action-code") await requestActionCode();
    else if (act === "change-action-password") openActionPasswordForm();
    else if (act === "save-action-password") await saveActionPassword();
    else if (act === "save-task") await saveTask();
    else if (act === "edit-task") beginTaskEdit(Number(target.dataset.id));
    else if (act === "cancel-task") {
      state.taskEdit = null;
      $("#view").innerHTML = await taskView();
    } else if (act === "delete-task") {
      await api("/api/task-reminders/delete", { method: "POST", body: { id: Number(target.dataset.id) } });
      if (state.taskEdit?.id === Number(target.dataset.id)) state.taskEdit = null;
      toast("Hatırlatma silindi.");
      await showView("hatirlatma");
      watchTasks();
    } else if (act === "mute-alarm") {
      await muteAlarmPopup();
    } else if (act === "hatirlatma-oku") {
      openHatirlatmaDetay(target.dataset.id);
    } else if (act === "silence-alarm") {
      const password = window.prompt("Hatırlatmayı kapatmak için giriş şifrenizi yazın.");
      if (!password) return;
      await dismissAlarmPopup("close", password);
    } else if (act === "task-ay") {
      taskAyKaydir(Number(target.dataset.yon) || 0);
    } else if (act === "task-gun") {
      state.taskPick.ymd = target.dataset.ymd;
      taskSecimiYansit();
    } else if (act === "task-saat") {
      state.taskPick.hour = Number(target.dataset.hour);
      taskSecimiYansit();
    } else if (act === "task-dakika") {
      state.taskPick.minute = Number(target.dataset.minute);
      taskSecimiYansit();
    } else if (act === "snooze-alarm") {
      alarmErteleAcik = !alarmErteleAcik;
      paintAlarmOverlay();
    } else if (act === "snooze-dakika") {
      await dismissAlarmPopup("snooze", "", Number(target.dataset.dakika));
    } else if (act === "unlock-alarm") {
      await unlockAlarmAudio();
      alarmBlocked = false;
      if (!alarmMuted) {
        stopAlarmSound();
        startAlarmSound();
      }
      paintAlarmOverlay();
    }
    else if (act === "save-password") await savePassword();
    else if (act === "back") {
      if (backTarget(state.view) !== "liste") return;
      if (state.sheet) {
        if (state.dirty && !window.confirm("Kaydedilmemiş bilgiler var. Geri dönülsün mü?")) return;
        state.sheet = "";
        state.dirty = false;
        tutarTaslagiSil();
        ekstreCiz();
        return;
      }
      await showView("liste");
    }
    else if (act === "close-modal") requestClose();
    else if (act === "audit-filter") {
      const value = target.dataset.value || "";
      if (target.dataset.kind === "user") {
        state.auditUser = state.auditUser === value ? "" : value;
        state.auditMachine = "";
      } else {
        state.auditMachine = state.auditMachine === value ? "" : value;
        state.auditUser = "";
      }
      await showView("islem");
    } else if (act === "read-reason") {
      const note = target.dataset.note?.trim();
      state.modal = "reason-note";
      openModal(`
        <h3>Diğer</h3>
        <p class="note-read">${note ? esc(note) : "Bu kayıtta açıklama yok."}</p>
      `, [["Esc", "Kapat"]]);
    }
    else if (act === "vade-goruldu") {
      if ($("#vade-gizle")?.checked) await api("/api/reminders/hide", { method: "POST" });
      closeModal();
    } else if (act === "open-customer-picker") await openCustomerPicker();
    else if (act === "pick-customer") await chooseCustomer(target.dataset.id);
    else if (act === "open-customer") await chooseCustomer(target.dataset.id);
    else if (act === "print-statement") openStatement();
    else if (act === "musteri-analiz") {
      state.sheet = state.sheet === "analiz" ? "" : "analiz";
      ekstreCiz();
      if (state.sheet === "analiz") await cizAnaliz();
    } else if (act === "analiz-goster") await cizAnaliz();
    else if (act === "analiz-tum") {
      state.analiz.from = "2000-01-01";
      state.analiz.to = istanbulToday();
      const from = $("#analiz-from");
      const to = $("#analiz-to");
      if (from) from.value = state.analiz.from;
      if (to) to.value = state.analiz.to;
      await cizAnaliz();
    } else if (act === "analiz-grup") {
      state.analiz.grup = target.dataset.grup || "ay";
      document.querySelectorAll("[data-act='analiz-grup']").forEach((button) => button.classList.toggle("on", button === target));
      await cizAnaliz();
    }
    else if (act === "save-statement-pdf" || act === "print-statement-page" || act === "save-day-pdf" || act === "print-day-page" || act === "save-ledger-pdf" || act === "print-ledger-page") window.print();
    else if (act === "ledger-kind") {
      state.ledgerKind = target.dataset.kind || "";
      await showView("islem");
    }
    else if (act === "gunsonu-pad") {
      state.gunsonuBolum = target.dataset.bolum || "";
      await showView("gunsonu");
    } else if (act === "gunsonu-padler") {
      state.gunsonuBolum = "";
      await showView("gunsonu");
    }
    else if (act === "load-statement") await loadStatement();
    else if (act === "new-patient") openNewPatient();
    else if (act === "save-patient") await savePatient();
    else if (act === "edit-patient") openEditPatient();
    else if (act === "pasif-sebep") {
      state.pasifSebep = target.dataset.sebep;
      document.querySelectorAll("[data-act='pasif-sebep']").forEach((button) => {
        button.classList.toggle("active", button.dataset.sebep === state.pasifSebep);
      });
      const kutu = $("#pasif-not-wrap");
      if (kutu) kutu.hidden = state.pasifSebep !== "Diğer";
    } else if (act === "pasif-filtre") {
      state.sadecePasif = !state.sadecePasif;
      target.classList.toggle("on", state.sadecePasif);
      paintLedger();
    } else if (act === "sil-hasta") {
      await silHasta();
    } else if (act === "backup-sil") {
      await secilenYedekleriSil();
    } else if (act === "aktif-et") {
      await api("/api/customers/aktif", { method: "POST", body: { id: state.card.customer.id } });
      state.card = await api(`/api/customers/${state.card.customer.id}`);
      closeModal();
      toast("Kart yeniden açıldı.");
      await showView(state.view);
    } else if (act === "geriye-oku") {
      openGeriyeDetay(target.dataset.id);
    } else if (act === "aktarim-oku") {
      await openAktarimDetay(target.dataset.id);
    } else if (act === "geriye-goruldu" || act === "pasif-goruldu" || act === "aktarim-goruldu" || act === "aktif-goruldu") {
      const yol = act === "pasif-goruldu" ? "/api/pasif/goruldu" : (act === "aktarim-goruldu" ? "/api/aktarim/goruldu" : (act === "aktif-goruldu" ? "/api/aktif/goruldu" : "/api/geriye/goruldu"));
      const sonuc = await api(yol, { method: "POST", body: { id: Number(target.dataset.id) } });
      uyariRozeti(sonuc);
      await showView("islem");
    } else if (act === "goruldu-tumu") {
      const tablo = target.closest("table");
      const ids = [...tablo.querySelectorAll("input[data-id]")].map((kutu) => Number(kutu.dataset.id)).filter(Boolean);
      const kind = target.dataset.kind;
      const yol = kind === "pasif" ? "/api/pasif/goruldu" : (kind === "aktarim" ? "/api/aktarim/goruldu" : (kind === "aktif" ? "/api/aktif/goruldu" : "/api/geriye/goruldu"));
      if (ids.length) {
        const sonuc = await api(yol, { method: "POST", body: { ids } });
        uyariRozeti(sonuc);
        await showView("islem");
      }
    } else if (act === "sil-yakin") {
      openModal(`
        <h3>Emin misiniz?</h3>
        <p>${esc(target.dataset.name)} yakın listesinden silinsin mi? Daha önce yazılmış veresiye satırlarında bu ad durur.</p>
        <button class="btn danger" type="button" data-act="sil-yakin-uygula" data-id="${esc(target.dataset.id)}">Evet, sil</button>
      `, [["Esc", "Vazgeç"]]);
    } else if (act === "sil-yakin-uygula") {
      await api("/api/customers/member-sil", { method: "POST", body: { id: Number(target.dataset.id) } });
      closeModal();
      toast("Yakın listeden silindi. Eski satırlardaki ad duruyor.");
      await kartiYenile();
    } else if (act === "ekstre-birlestir") {
      await openBirlestir();
    } else if (act === "birlestir-sec") {
      const digerAd = target.dataset.name;
      const digerId = Number(target.dataset.id);
      const ben = customerName();
      const benId = state.card.customer.id;
      openModal(`
        <h3>Emin misiniz?</h3>
        <p>${esc(digerAd)} kartındaki veresiye ve tahsilatlar ${esc(ben)} kartına aktarılsın mı?</p>
        <button class="btn primary" type="button" data-act="aktar-uygula" data-kaynak="${digerId}" data-hedef="${benId}">Evet, ${esc(ben)} kartında birleştir</button>
        <p>${esc(ben)} kartındaki kayıtlar ${esc(digerAd)} kartına aktarılsın mı?</p>
        <button class="btn" type="button" data-act="aktar-uygula" data-kaynak="${benId}" data-hedef="${digerId}">Evet, ${esc(digerAd)} kartında birleştir</button>
      `, [["Esc", "Vazgeç"]]);
    } else if (act === "satir-aktar") {
      const ids = [...document.querySelectorAll(".aktar-kutu:checked")].map((kutu) => Number(kutu.dataset.id));
      if (!ids.length) toast("Aktarılacak satırları seçin.", true);
      else await openSatirAktar(ids);
    } else if (act === "aktar-hedef") {
      const adet = (state.aktarIds || []).length;
      openModal(`
        <h3>Emin misiniz?</h3>
        <p>${adet} kayıt ${esc(customerName())} kartından ${esc(target.dataset.name)} kartına aktarılsın mı?</p>
        <button class="btn primary" type="button" data-act="aktar-uygula" data-kaynak="${state.card.customer.id}" data-hedef="${esc(target.dataset.id)}">Evet, aktar</button>
      `, [["Esc", "Vazgeç"]]);
    } else if (act === "aktar-uygula") {
      const satir = Boolean(state.aktarSatir);
      const body = { kaynakId: Number(target.dataset.kaynak), hedefId: Number(target.dataset.hedef) };
      if (satir) body.ids = state.aktarIds || [];
      const sonuc = await api("/api/customers/aktar", { method: "POST", body });
      state.aktarIds = [];
      state.aktarSatir = false;
      if (!satir && body.hedefId !== state.card.customer.id) {
        state.card = await api(`/api/customers/${body.hedefId}`);
      }
      toast(sonuc.ozet || "Kayıtlar aktarıldı.");
      await showView("ekstre");
    }
    else if (act === "save-edit-patient") await saveEditPatient();
    else if (act === "save-note") await saveNote();
    else if (act === "add-member-form") openMemberForm();
    else if (act === "save-member") await saveMember();
    else if (act === "open-member-picker") openMemberPicker();
    else if (act === "pick-member") {
      state.entry.memberId = target.dataset.id ? Number(target.dataset.id) : null;
      state.sheet = "veresiye";
      closeModal();
      ekstreCiz();
      tutarOdak("tutar");
      toast(state.entry.memberId ? `${selectedMemberName()} için veresiye yazılacak.` : `${customerName()} için veresiye yazılacak.`);
    } else if (act === "open-template-picker") await openTemplatePicker();
    else if (act === "pick-template") {
      if (target.dataset.label === "Diğer") {
        $("#custom-title-wrap").hidden = false;
        $("#use-custom-title").hidden = false;
        $("#custom-title")?.focus();
        return;
      }
      state.entry.content = target.dataset.label;
      state.entry.icerikNotu = target.closest(".icerik-satir")?.querySelector("[data-not]")?.value || "";
      closeModal();
      ekstreCiz();
      tutarOdak("tutar");
    } else if (act === "sil-icerik") {
      const ad = target.dataset.label || "Bu içerik";
      if (!window.confirm(`${ad} listeden silinsin mi? Daha önce yazılmış kayıtlardaki içerik ve not durur.`)) return;
      await api(`/api/templates/${target.dataset.id}`, { method: "DELETE" });
      toast("İçerik listeden silindi.");
      await openTemplatePicker();
    } else if (act === "use-custom-title") {
      const title = veresiyeTitle($("#custom-title")?.value);
      if (!title || title === "Diğer") throw new Error("Açıklama yazın.");
      const kalici = window.confirm("Yeni veresiye içeriğini kalıcı olarak kaydetmek istiyor musunuz?");
      if (kalici) {
        await api("/api/templates", { method: "POST", body: { label: title } });
      }
      state.entry.content = title;
      state.entry.icerikNotu = "";
      closeModal();
      ekstreCiz();
      tutarOdak("tutar");
    } else if (act === "add-template-form") openTemplatePicker();
    else if (act === "save-veresiye") await saveVeresiye();
    else if (act === "sheet") {
      state.sheet = state.sheet === target.dataset.sheet ? "" : target.dataset.sheet;
      ekstreCiz();
      if (state.sheet === "veresiye") tutarOdak("tutar");
      if (state.sheet === "tahsilat") tutarOdak("tahsilat");
    } else if (act === "pick-reason") {
      const other = target.querySelector("input")?.value === "diger";
      const caption = $("#reason-caption");
      const note = $("#reason-note");
      if (caption) caption.textContent = other ? "Açıklama (zorunlu)" : "Açıklama";
      if (note) note.placeholder = other ? "Ne olduğunu yazın" : "";
      if (other) note?.focus();
    } else if (act === "pay-channel") {
      state.payChannel = target.dataset.channel;
      if (state.payChannel === "iade") state.payMode = "";
      ekstreCiz();
      tutarOdak("tahsilat");
    } else if (act === "pay-mode") {
      state.payMode = target.dataset.mode;
      document.querySelectorAll("[data-act='pay-mode']").forEach((button) => button.classList.toggle("active", button.dataset.mode === state.payMode));
      if (!state.payMode && $("#writeoff")) $("#writeoff").value = "0,00";
      syncPay();
    } else if (act === "page") {
      state.page += Number(target.dataset.dir || 0);
      ekstreCiz();
    } else if (act === "save-tahsilat") await saveTahsilat();
    else if (act === "edit-movement") openEdit(target.dataset.id);
    else if (act === "delete-movement") startDelete(target.dataset.id);
    else if (act === "continue-edit") continueEdit();
    else if (act === "submit-gate") await submitGate();
    else if (act === "resolve") {
      askGate("password", target.dataset.decision === "approve" ? "Onay" : "Ret", async (extra) => {
        await api("/api/requests/resolve", { method: "POST", body: { id: Number(target.dataset.id), decision: target.dataset.decision, ...extra } });
        toast(target.dataset.decision === "approve" ? "Onaylandı." : "Reddedildi.");
        await showView("onay");
      });
    } else if (act === "scope") {
      if (state.view === "islem") state.islemScope = target.dataset.scope;
      else state.scope = target.dataset.scope;
      await showView(state.view);
    } else if (act === "apply-scope") {
      const from = $("#from").value;
      const to = $("#to").value;
      if (state.view === "islem") {
        state.islemScope = "custom";
        state.islemFrom = from;
        state.islemTo = to;
      } else {
        state.scope = "custom";
        state.from = from;
        state.to = to;
      }
      await showView(state.view);
    } else if (act === "statement-reset") {
      const preset = statementPreset(istanbulToday());
      const from = $("#statement-from");
      const to = $("#statement-to");
      if (from) from.value = preset.from;
      if (to) to.value = preset.to;
      await loadStatement();
    }
    else if (act === "filter-card") await filterCard();
    else if (act === "yeni-lisans-kaydet") {
      const numara = $("#yeni-lisans-no")?.value || "";
      await api("/api/lisans-yeni", { method: "POST", body: { numara } });
      toast("Yeni lisans kaydedildi.");
      await showView("ayar");
    } else if (act === "yedek-dosya-ac") {
      openModal(`
        <h3>Dosya yedekten aç</h3>
        <p>Seçeceğiniz yedek dosyası şu anki defterin yerine açılır. Bu yedekte olmayan kayıtlar ekrandan kalkar. İşlemden önce mevcut verinin güvenlik kopyası alınır.</p>
        <label><span>Yedek dosyası</span></label>
        <div class="dosya-sec-satir">
          <label class="btn slim sari" for="yedek-dosya">Dosya seç</label>
          <input id="yedek-dosya" type="file" accept=".db,application/octet-stream">
          <span id="yedek-dosya-ad">Dosya seçilmedi</span>
        </div>
        <label><span>Yetkili şifresi</span><input id="restore-password" type="password" autofocus></label>
        <p class="error" id="form-error"></p>
        <div class="row-actions">
          <button class="btn primary" type="button" data-act="yedek-dosya-ac-git">Dosya yedekten aç</button>
          <button class="btn" type="button" data-act="close-modal">Vazgeç</button>
        </div>
      `, [["Esc", "Vazgeç"]]);
    } else if (act === "yedek-dosya-ac-git") {
      await secilenYedegiAc();
    } else if (act === "yedek-kopyala") {
      document.querySelector(".yedek-menu")?.remove();
      await yedegiBaskaYereKopyala(target.dataset.category, target.dataset.name);
    } else if (act === "yedek-kopyala-yol") {
      const klasor = $("#yedek-hedef")?.value || "";
      const result = await api("/api/yedek-kopyala", {
        method: "POST",
        body: { category: target.dataset.category, name: target.dataset.name, klasor },
      });
      closeModal();
      toast(result.message || "Yedek kopyalandı.");
    } else if (act === "backup-now") {
      const result = await api("/api/backup", { method: "POST" });
      toast(`Yedek alındı: ${result.name}`);
      await showView("ayar");
    } else if (act === "restore-ask") {
      const when = `${formatYmd(target.dataset.date)} ${target.dataset.time || ""}`.trim();
      openModal(`
        <h3>Yedekten geri yükle</h3>
        <p><strong>${esc(target.dataset.name || when || "")}</strong> şu anki verilerin yerine geçecek.</p>
        <p>Bu yedekte olmayan kayıtlar ekrandan kalkar. İşlemden önce mevcut verinin güvenlik kopyası alınır.</p>
        <label><span>Yetkili şifresi</span><input id="restore-password" type="password" autofocus></label>
        <p class="error" id="form-error"></p>
        <div class="row-actions">
          <button class="btn primary" type="button" data-act="restore-go" data-category="${esc(target.dataset.category)}" data-name="${esc(target.dataset.name)}">Geri yükle</button>
          <button class="btn" type="button" data-act="close-modal">Vazgeç</button>
        </div>
      `, [["Enter", "Geri yükle"], ["Esc", "Vazgeç"]]);
      $("#restore-password").focus();
    } else if (act === "restore-go") {
      const password = $("#restore-password")?.value || "";
      const result = await api("/api/restore", {
        method: "POST",
        body: { category: target.dataset.category, name: target.dataset.name, actionPassword: password },
      });
      closeModal();
      toast(result.message || "Geri yükleme tamamlandı.");
      state.view = "bugun";
      await boot();
    } else if (act === "save-staff") await saveStaff();
    else if (act === "delete-staff") await deleteStaff();
    else if (act === "save-machines") await saveMachines();
    else if (act === "add-machine") await addMachine();
    else if (act === "toggle-machine") await toggleMachine(target.dataset.name, target.dataset.active === "1");
    else if (act === "reset-staff") openResetPassword(Number(target.dataset.id), target.dataset.name || "");
    else if (act === "save-reset") await saveResetPassword();
    else if (act === "toggle-staff") {
      const id = Number(target.dataset.id);
      const active = target.dataset.active === "1";
      askGate("password", "Personel", async (extra) => {
        await api("/api/staff/active", { method: "POST", body: { id, active, ...extra } });
        await showView("ayar");
      });
    }
  } catch (error) {
    const formError = $("#form-error");
    if (formError) formError.textContent = error.message;
    else toast(error.message, true);
  }
});

document.addEventListener("change", async (event) => {
  if (event.target?.id === "yedek-dosya") {
    const ad = event.target.files?.[0]?.name || "Dosya seçilmedi";
    const yazi = $("#yedek-dosya-ad");
    if (yazi) yazi.textContent = ad;
    return;
  }
  if (event.target?.id !== "puan-filtre") return;
  state.puanFiltre = event.target.value;
  paintLedger();
});

document.addEventListener("input", async (event) => {
  const target = event.target;
  if (target?.dataset && Object.prototype.hasOwnProperty.call(target.dataset, "money")) {
    const masked = paraMaske(target.value, target.selectionStart);
    target.value = masked.text;
    if (document.activeElement === target) target.setSelectionRange(masked.caret, masked.caret);
  }
  if (target?.dataset?.phone != null || target?.id === "new-phone" || target?.id === "edit-phone") {
    const formatted = formatPhone(target.value);
    target.value = formatted;
  }
  if (target?.id === "olay-tarihi") {
    state.dirty = true;
    if (state.sheet === "tahsilat") syncPay();
    else syncMoney();
  }
  if (target?.id === "tutar" || target?.id === "yuvarlanmis" || target?.id === "remind") {
    if (target.id === "yuvarlanmis") state.entry.autoRound = false;
    if (target.id === "tutar") state.entry.autoRound = true;
    state.dirty = true;
    syncMoney();
  }
  if (target?.id === "tahsilat" || target?.id === "writeoff") {
    state.dirty = true;
    syncPay();
  }
  if (target?.id === "ledger-search") {
    state.query = target.value;
    const data = await api(musteriSorgusu(target.value));
    state.ledger = data.customers;
    paintLedger();
  }
  if (target?.id === "home-search" || target?.id === "hasta-search") {
    const data = await api(`/api/customers?q=${encodeURIComponent(target.value)}`);
    const lines = data.customers.flatMap((row) => searchResultLines(row, target.value).map((line) => ({ ...line, row })));
    state.rows = lines;
    state.listIndex = 0;
    const box = target.id === "home-search" ? $("#home-results") : $("#hasta-list");
    box.innerHTML = target.id === "home-search"
      ? lines.map((line, index) => `<button type="button" class="result ${index === 0 ? "active" : ""}" data-act="open-customer" data-id="${line.id}"><strong>${esc(line.label)}</strong><br><small>${esc(line.row.phoneDisplay)} ${line.row.note ? "· " + esc(line.row.note) : ""}</small></button>`).join("")
      : customerButtons(data.customers, target.value);
  }
  if (target?.id === "picker-q") await searchPicker(target.value);
  if (target?.id === "hasta-sec-ara") await hastaSecimAra(target.value);
  if (target?.id === "task-saat-elle") taskSaatElle(target.value, false);
});

document.addEventListener("focusout", (event) => {
  if (event.target?.id !== "task-saat-elle") return;
  taskSaatElle(event.target.value, true);
});

document.addEventListener("change", (event) => {
  if (event.target?.id !== "relation") return;
  const custom = $("#relation-custom-wrap");
  if (custom) custom.hidden = event.target.value !== "Diğer";
});

document.addEventListener("dblclick", async (event) => {
  const row = event.target.closest("[data-open]");
  if (!row || !state.me) return;
  await chooseCustomer(row.dataset.open);
});

document.addEventListener("keydown", async (event) => {
  if (event.key === "F2" || event.key === "F8" || event.key === "F9" || event.key === "F12") event.preventDefault();
  if (!state.me) return;
  if (event.key === "Escape") {
    if (!state.modal) return;
    event.preventDefault();
    requestClose();
    return;
  }
  if (event.key === "F9") {
    if (state.view !== "liste") await showView("liste");
    $("#ledger-search")?.focus();
    return;
  }
  if (event.key === "F12") return openMemberPicker();
  if (event.key === "F8") {
    if (state.view !== "ekstre") return;
    state.sheet = "veresiye";
    ekstreCiz();
    return openTemplatePicker();
  }
  if (event.key === "F2") {
    if (state.view !== "ekstre") {
      await showView("liste");
      $("#ledger-search")?.focus();
      return;
    }
    state.sheet = "veresiye";
    ekstreCiz();
    tutarOdak("tutar");
    return;
  }
  if (state.modal === "customers" && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventDefault();
    state.listIndex = Math.max(0, Math.min(state.rows.length - 1, state.listIndex + (event.key === "ArrowDown" ? 1 : -1)));
    paintPicker();
    return;
  }
  if (event.key === "Enter") {
    const action = enterAction({
      modal: state.modal,
      tag: event.target?.tagName,
      enter: event.target?.dataset?.enter,
      view: state.view,
      sheet: state.sheet,
      searchId: event.target?.id,
    });
    if (action === "newline" || action === "none") return;
    event.preventDefault();
    if (action === "pick-customer") {
      const row = state.rows[state.listIndex];
      if (row) await chooseCustomer(row.id);
      return;
    }
    if (action === "search") {
      const row = event.target.id === "ledger-search" ? filteredLedger()[0] : state.rows[0];
      if (row) await chooseCustomer(row.id);
      return;
    }
    document.querySelector(`[data-act="${action}"]`)?.click();
  }
});

async function savePatient() {
  if (state.entry.savingPatient) return;
  state.entry.savingPatient = true;
  holdSubmit("[data-act='save-patient']");
  const body = {
    givenName: $("#new-given").value,
    surname: $("#new-surname").value,
    phone: $("#new-phone").value,
    tc: $("#new-tc")?.value || "",
    address: $("#new-address").value,
    note: $("#new-note").value,
  };
  try {
    if (!String(body.givenName).trim() || !String(body.surname).trim()) throw new Error("İsim ve soyisim zorunludur.");
    if (!validPhone(body.phone)) throw new Error("Telefon 10 hane olmalı.");
    const created = await api("/api/customers", { method: "POST", body });
    toast("Hasta kartı açıldı.");
    await chooseCustomer(created.id);
  } finally {
    state.entry.savingPatient = false;
    releaseSubmit("[data-act='save-patient']");
  }
}

async function saveNote() {
  await api(`/api/customers/${state.card.customer.id}`, { method: "PATCH", body: { note: $("#note").value } });
  toast("Hasta hatırlama notu kaydedildi.");
  state.card = await api(`/api/customers/${state.card.customer.id}`);
}

async function saveMember() {
  const tcAlanlari = [...document.querySelectorAll("[data-yakin-tc]")];
  for (const alan of tcAlanlari) {
    await api("/api/customers/member-tc", { method: "POST", body: { id: Number(alan.dataset.yakinTc), tc: alan.value } });
  }
  const ad = $("#member-name").value.trim();
  if (!ad) {
    if (!tcAlanlari.length) throw new Error("Yakın adı yazın.");
    toast("Yakın TC kaydedildi.");
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    closeModal();
    await showView(state.view);
    return;
  }
  const relation = relationText($("#relation").value, $("#relation-custom")?.value);
  if (!relation) throw new Error("Yakınlık yazın.");
  await api(`/api/customers/${state.card.customer.id}/members`, {
    method: "POST",
    body: { name: ad, relation, tc: $("#member-tc")?.value || "" },
  });
  toast("Yakın eklendi.");
  state.card = await api(`/api/customers/${state.card.customer.id}`);
  closeModal();
  await showView(state.view);
}



async function saveTahsilat() {
  if (!state.card) return toast("Hasta seçin.", true);
  if (state.entry.paying) return;
  state.entry.paying = true;
  holdSubmit("[data-act='save-tahsilat']");
  if (!state.entry.payRequestId) state.entry.payRequestId = newRequestId();
  try {
    const result = await api("/api/tahsilat", {
      method: "POST",
      body: {
        customerId: state.card.customer.id,
        amount: $("#tahsilat").value || "0",
        writeoff: state.payChannel !== "iade" && state.payMode ? $("#writeoff").value : "0",
        writeoffType: state.payChannel === "iade" ? "" : state.payMode,
        channel: state.payChannel,
        olayTarihi: $("#olay-tarihi")?.value || "",
        requestId: state.entry.payRequestId,
      },
    });
    toast(state.payChannel === "iade" ? "İade kaydedildi." : "Tahsilat kaydedildi.");
    state.payMode = "";
    tahsilatTaslagiSil();
    state.sheet = "";
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    state.card.customer.balance = result.balance;
    state.page = 9999;
    await showView("ekstre");
    state.entry.payRequestId = "";
  } catch (error) {
    const formError = $("#form-error");
    if (formError) formError.textContent = error.message;
    else toast(error.message, true);
  } finally {
    state.entry.paying = false;
    releaseSubmit("[data-act='save-tahsilat']");
  }
}

function startDelete(id) {
  const row = currentMovement(id);
  if (!row || row.pending) return toast(row?.pending ? "Bu kayıt onay bekliyor." : "Kayıt yok.", true);
  askGate(state.me.role === "owner" ? "password" : "reason", "Silme", async (extra) => {
    const result = await api("/api/movements/change", { method: "POST", body: { id: row.id, action: "delete", version: row.version, ...extra } });
    toast(result.status === "pending" ? "Onay istendi. Kayıt duruyor." : "Kayıt silindi.");
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    await showView("ekstre");
  });
}

function continueEdit() {
  const row = currentMovement(state.pendingId);
  const tarih = $("#edit-olay")?.value || "";
  const fields = row.type === "veresiye"
    ? {
      content: $("#edit-content").value,
      amount: $("#edit-amount").value,
      rounded: $("#edit-rounded").value,
      remindOn: $("#edit-remind").value || row.remindOn,
      ...(tarih ? { olayTarihi: tarih } : {}),
    }
    : { amount: $("#edit-amount").value, ...(row.type === "tahsilat" && tarih ? { olayTarihi: tarih } : {}) };
  state.pendingFields = fields;
  askGate(state.me.role === "owner" ? "password" : "reason", "Düzeltme", async (extra) => {
    const result = await api("/api/movements/change", {
      method: "POST",
      body: { id: row.id, action: "edit", version: row.version, ...state.pendingFields, ...extra },
    });
    toast(result.status === "pending" ? "Düzeltme onaya gitti." : "Düzeltme kaydedildi.");
    state.card = await api(`/api/customers/${state.card.customer.id}`);
    await showView("ekstre");
  });
}

async function submitGate() {
  if (state.gate?.sending) return;
  state.gate.sending = true;
  holdSubmit("[data-act='submit-gate']");
  const error = $("#form-error");
  try {
    if (state.gate.mode === "password") {
      await state.gate.done({ actionPassword: $("#gate-password").value });
    } else {
      const selected = document.querySelector("input[name=reason]:checked");
      if (!selected) throw new Error("Bir gerekçe seçin.");
      const note = $("#reason-note").value.trim();
      if (selected.value === "diger" && note.length < 3) {
        $("#reason-note").focus();
        throw new Error("Diğer için açıklama yazın. Açıklama olmadan kayıt olmaz.");
      }
      await state.gate.done({ reasonCode: selected.value, reasonNote: note });
    }
  } catch (caught) {
    const message = caught.message || "İşlem yapılamadı.";
    if (message.includes("başka bir kullanıcı")) {
      toast(message, true);
      closeModal();
      await showView(state.view);
      return;
    }
    if (error) error.textContent = message;
  } finally {
    if (state.gate) state.gate.sending = false;
    releaseSubmit("[data-act='submit-gate']");
  }
}

async function filterCard() {
  const from = $("#from").value;
  const to = $("#to").value;
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  state.card = await api(`/api/customers/${state.card.customer.id}?${params}`);
  $("#hasta-detail").innerHTML = cardHtml(state.card);
  if (from) $("#from").value = from;
  if (to) $("#to").value = to;
}

function openResetPassword(id, name) {
  state.modal = "reset-password";
  state.pendingId = id;
  openModal(`
    <h3>Şifreyi sıfırla</h3>
    <p class="muted">${esc(name)} unutulan şifrenin yerine yeni bir şifre yazılır.</p>
    <label><span>Yeni şifre</span><input id="reset-password" type="password" autofocus></label>
    <label><span>Yeni şifre tekrar</span><input id="reset-password-2" type="password"></label>
    <label><span>Yetkili şifresi</span><input id="reset-action" type="password"></label>
    <p class="error" id="form-error"></p>
    <button class="btn primary" type="button" data-act="save-reset">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#reset-password").focus();
}

async function saveResetPassword() {
  const error = $("#form-error");
  const next = $("#reset-password").value;
  if (next !== $("#reset-password-2").value) {
    error.textContent = "Yeni şifre tekrarı aynı değil.";
    return;
  }
  try {
    await api("/api/staff/password", {
      method: "POST",
      body: { id: state.pendingId, password: next, actionPassword: $("#reset-action").value },
    });
    closeModal();
    toast("Şifre sıfırlandı.");
    await showView("ayar");
  } catch (caught) {
    if ($("#form-error")) $("#form-error").textContent = caught.message;
  }
}

async function saveMachines() {
  const machines = {};
  document.querySelectorAll("select[data-desk]").forEach((select) => {
    machines[select.dataset.desk] = select.value;
  });
  const ekler = [...document.querySelectorAll("input[data-yeni-terminal]")].map((input) => input.value.trim()).filter(Boolean);
  const renames = [];
  document.querySelectorAll("input[data-machine-name]").forEach((input) => {
    const to = input.value.trim();
    if (to && to !== input.dataset.machineName) renames.push({ from: input.dataset.machineName, to });
  });
  askGate("password", "Bilgisayarlar", async (extra) => {
    await api("/api/machines", { method: "POST", body: { machines, renames, ekler, ...extra } });
    const me = await api("/api/me");
    if (me.user) state.me = me.user;
    toast("Bilgisayarlar kaydedildi.");
    renderShell();
    await showView("ayar");
  });
}

async function addMachine() {
  const name = $("#new-machine")?.value || "";
  askGate("password", "Bilgisayar ekle", async (extra) => {
    await api("/api/machines", { method: "POST", body: { op: "add", name, ...extra } });
    toast("Bilgisayar eklendi.");
    await showView("ayar");
  });
}

async function toggleMachine(name, active) {
  askGate("password", active ? "Bilgisayarı aç" : "Bilgisayarı kapat", async (extra) => {
    await api("/api/machines", { method: "POST", body: { op: "active", name, active, ...extra } });
    toast(active ? "Bilgisayar açıldı." : "Bilgisayar kapatıldı.");
    await showView("ayar");
  });
}

async function saveStaff() {
  askGate("password", "Personel ekle", async (extra) => {
    await api("/api/staff", {
      method: "POST",
      body: {
        displayName: $("#staff-name").value,
        username: $("#staff-user").value,
        password: $("#staff-pass").value,
        ...extra,
      },
    });
    toast("Personel eklendi.");
    await showView("ayar");
  });
}

async function deleteStaff() {
  const id = Number($("#staff-delete")?.value || 0);
  if (!id) {
    toast("Silinecek personeli seçin.", true);
    return;
  }
  const ad = $("#staff-delete")?.selectedOptions?.[0]?.textContent || "Personel";
  askGate("password", `Personel sil: ${ad}`, async (extra) => {
    await api("/api/staff/delete", { method: "POST", body: { id, ...extra } });
    toast("Personel silindi.");
    await showView("ayar");
  });
}

watchLink();
boot().catch((error) => {
  document.body.className = "auth";
  setLink(false, { hemen: true });
  $("#app").innerHTML = `<p class="error">${esc(error.message)}</p>`;
});
