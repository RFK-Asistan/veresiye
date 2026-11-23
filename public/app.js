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
  formatMoney,
  formatPhone,
  formatStamp,
  formatYmd,
  fold,
  istanbulToday,
  monthStart,
  freshLaunch,
  statementPreset,
  parseMoney,
  patientIdentity,
  validPhone,
} from "/format.js";

const state = {
  me: null,
  view: "home",
  card: null,
  entry: { memberId: null, content: "", icerikNotu: "", autoRound: true },
  payMode: "",
  sadecePasif: false,
  modal: null,
  gate: null,
  listIndex: 0,
  rows: [],
  scope: "today",
  reportKind: "",
  ledgerKind: "",
  dirty: false,
  appVersion: "",
  query: "",
  ledger: [],
  page: 1,
  sheet: "",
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

function selectedMemberName() {
  if (!state.card) return "Önce hasta seçin";
  if (!state.entry.memberId) return customerName();
  const member = state.card.customer.family.find((item) => item.id === state.entry.memberId);
  return member ? member.name : customerName();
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
    setLink(false);
    $("#app").innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="lockup"><img class="mark" src="/veresiye.png" alt=""><h1 class="brand">Veresiye</h1></div>${linkBar()}<p>${esc(error.message)}</p><button class="btn primary" type="button" id="retry-boot">Yeniden dene</button></div></div>`;
    $("#retry-boot").onclick = () => boot();
    return;
  }
  state.machines = status.machines || [];
  state.appVersion = String(status.appVersion || "");
  state.lisans = status.lisans || null;
  state.kurulumYedekleri = status.kurulumYedekleri || [];
  state.kurulumYedekten = Boolean(status.kurulumYedekten);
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
    openReminders(reminders, true);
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
    ? `<label><span>Bu kurulumun firma adı</span><input id="kurulum-firma" autocomplete="off" spellcheck="false" placeholder="Yedekteki adla aynı yazın"></label><div class="choice-actions">${kayitlar.map((kayit, sira) => `<button class="btn wide" type="button" data-yedek="${sira}">${esc(kayit.tur)} · ${esc(yedekTarihi(kayit))}</button>`).join("")}</div><p class="error" id="yedek-hata"></p>`
    : `<p class="muted">Seçilecek yedek yok.</p>`;
  kutu.querySelectorAll("[data-yedek]").forEach((dugme) => {
    dugme.onclick = () => yedektenAc(kayitlar[Number(dugme.dataset.yedek)]);
  });
}

async function yedektenAc(kayit) {
  const hata = $("#yedek-hata") || $("#form-error");
  try {
    await api("/api/kurulum-veri", { method: "POST", body: { secim: "yedek", category: kayit.category, name: kayit.name, firmaAdi: $("#kurulum-firma")?.value || "" } });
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
      <label><span>E-posta gönderim şifresi (isteğe bağlı)</span><input name="mailPassword" type="password"></label>
      <p class="muted">Şifreler lisans başvurusuna gitmez. Gönderim şifresi boş bırakılabilir. Yetkili şifre değişiminde doğrulama kodu e-posta adresine gider.</p>
      <p class="error" id="form-error"></p>
      <button class="btn primary wide" type="submit">Kurulumu bitir (Enter)</button>
    </form></div>`;
  setHint([["Enter", "Kurulumu bitir"]]);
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
        <button class="navbtn" data-act="logout" type="button">↩ Çıkış</button>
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
      ${state.kurulumYedekten ? `<button class="btn wide" type="button" id="kurulum-bos-don">Boş veri ile aç</button><p class="muted">Seçilen yedek dosyası durur. Program boş defterle açılır.</p>` : ""}
      ${state.lisans?.belgeVar ? `<button class="btn wide" type="button" id="lisans-devam">Kayıtları görüntüle</button>` : ""}
    </form></div>`;
  $("#lisans-form").onsubmit = async (event) => {
    event.preventDefault();
    const numara = String(new FormData(event.target).get("numara") || "");
    try {
      await api("/api/lisans/aktive", { method: "POST", body: { numara } });
      sessionStorage.removeItem("lisans-ertele");
      await boot();
    } catch (error) {
      $("#form-error").textContent = error.message;
    }
  };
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
  return "Lisans numaranızı yazın. Numara bu bilgisayara bağlanır. Başka bilgisayarda aynı numara açılmaz.";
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
  return `<button class="navbtn" type="button" data-act="nav" data-view="${view}"><span>${icon}</span><span>${label}</span>${id ? `<span class="badge" id="${id}" hidden>0</span>` : ""}</button>`;
}

function markNav() {
  document.querySelectorAll(".navbtn").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });
}

async function showView(view) {
  if (!state.me) return;
  if (view === "home") view = "liste";
  if (view === "hasta" || view === "veresiye" || view === "tahsilat") view = "ekstre";
  if (view === "ayar" && !state.me.ownerDesk) view = "liste";
  state.view = view;
  state.dirty = false;
  closeModal();
  markNav();
  defaultHint();
  if (view === "ekstre" && state.card) {
    state.card = await api(`/api/customers/${state.card.customer.id}`);
  }
  const viewRoot = $("#view");
  viewRoot.innerHTML = "<p class='muted'>Yükleniyor…</p>";
  try {
    if (view === "liste" || view === "home") viewRoot.innerHTML = await listeView();
    else if (view === "ekstre" || view === "hasta" || view === "veresiye" || view === "tahsilat") viewRoot.innerHTML = ekstreView();
    else if (view === "gunsonu") viewRoot.innerHTML = await reportView(false);
    else if (view === "islem") viewRoot.innerHTML = await reportView(true);
    else if (view === "onay") viewRoot.innerHTML = await onayView();
    else if (view === "ayar") viewRoot.innerHTML = await ayarView();
    else if (view === "hatirlatma") viewRoot.innerHTML = await taskView();
    if (state.view === "liste") paintLedger();
    syncDayPrint();
  } catch (error) {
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
  const [list, home] = await Promise.all([api("/api/customers"), api("/api/home")]);
  state.ledger = list.customers;
  const badge = $("#pending-badge");
  if (badge) {
    badge.hidden = home.pendingCount < 1;
    badge.textContent = String(home.pendingCount);
  }
  const geriye = $("#geriye-badge");
  if (geriye) {
    const sayi = Number(home.geriyeSayisi || 0) + Number(home.pasifSayisi || 0);
    geriye.hidden = sayi < 1;
    geriye.textContent = String(sayi);
  }
  return `
    <div class="page-head"><h2>Veresiyeler</h2></div>
    <div class="search-line">
      <input id="ledger-search" placeholder="Hasta, telefon veya not ara" value="${esc(state.query)}" autofocus>
      <button class="btn slim collect" type="button" data-act="new-patient">+ Hasta Ekle</button>
    </div>
    <p class="muted" id="ledger-empty" hidden>Bu isim kayıtlı değil. Hasta Ekle ile kart açın.</p>
    <table class="ledger">
      <thead><tr><th>Hasta</th><th>Telefon</th><th>Not</th><th>Kalan</th><th><button class="audit-name${state.sadecePasif ? " on" : ""}" type="button" data-act="pasif-filtre">Pasif tarihi</button></th></tr></thead>
      <tbody id="ledger-body"></tbody>
    </table>`;
}

function filteredLedger() {
  const query = state.query.trim().toLocaleLowerCase("tr-TR");
  const digits = state.query.replace(/\D/g, "");
  return state.ledger.filter((row) => {
    if (state.sadecePasif && !row.pasif) return false;
    if (!query) return true;
    const name = row.name.toLocaleLowerCase("tr-TR");
    const note = (row.note || "").toLocaleLowerCase("tr-TR");
    const address = (row.address || "").toLocaleLowerCase("tr-TR");
    const family = (row.family || []).some((member) => member.name.toLocaleLowerCase("tr-TR").includes(query));
    return name.includes(query) || note.includes(query) || address.includes(query) || family || (digits && row.phone.includes(digits));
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
      <td>${esc(line.row.note || "")}</td>
      <td>${money(line.row.balance)} TL</td>
      <td>${line.row.pasif ? esc(formatStamp(line.row.pasifAt)) : ""}</td>
    </tr>`).join("");
  if (!rows.length && !state.query.trim()) {
    body.innerHTML = `<tr><td colspan="5">${state.sadecePasif ? "Pasif kart yok." : "Henüz hasta yok. Hasta Ekle ile kart açın."}</td></tr>`;
  }
}

function ekstreView() {
  if (!state.card) return `<p class="muted">Listeden bir hastaya çift tıklayın.</p>`;
  const customer = state.card.customer;
  const rows = sheetRows(state.card.movements || []);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(Math.max(1, state.page), pages);
  const slice = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  const remind = addDaysYmd(istanbulToday(), 30);
  const note = customer.note ? `Hasta Hatırlama Notu: ${customer.note}` : "";
  const phoneOk = validPhone(customer.phone);
  const phoneText = phoneOk ? customer.phoneDisplay : "Telefon yok";
  return `
    <div class="name-line">
      <button class="btn slim" type="button" data-act="back">Geri</button>
      <div class="name-cell" title="${esc(note)}">
        <strong>${esc(customer.name)}</strong>
        <span class="phone-inline">${esc(phoneText)}</span>
        <button class="plus" type="button" data-act="add-member-form" title="Yakın ekle">+</button>
      </div>
      <div class="balance ${customer.balance === 0 ? "zero" : ""}" data-balance>${money(customer.balance)} TL</div>
      <button class="btn slim" type="button" data-act="edit-patient">Hasta Düzelt</button>
      <button class="btn slim debt ${state.sheet === "veresiye" ? "on" : ""}" type="button" data-act="sheet" data-sheet="veresiye">Yeni veresiye</button>
      <button class="btn slim collect ${state.sheet === "tahsilat" ? "on" : ""}" type="button" data-act="sheet" data-sheet="tahsilat">Tahsilat yap</button>
      <button class="btn slim sheet" type="button" data-act="print-statement">Ekstre Yazdır</button>
    </div>
    ${phoneOk ? "" : `<p class="muted phone-hint">Telefon kayıtlı değil. İşleme devam edebilirsiniz; isterseniz Hasta Düzelt ile ekleyin.</p>`}
    ${patientFacts(customer, true)}
    <div class="chips">
      ${customer.family.map((member) => `<span class="chip">${esc(member.relation)}: ${esc(member.name)}</span>`).join("")}
    </div>
    <div id="sheet-table">${movementTable(slice, customer.balance)}</div>
    <div class="pager">
      <button class="btn slim" type="button" data-act="page" data-dir="-1" ${state.page <= 1 ? "disabled" : ""}>Önceki</button>
      <span>${state.page} / ${pages}</span>
      <button class="btn slim" type="button" data-act="page" data-dir="1" ${state.page >= pages ? "disabled" : ""}>Sonraki</button>
    </div>
    ${state.sheet === "veresiye" ? `
    <div class="entry-grid">
      <div class="cell" data-act="open-member-picker"><span class="lbl">Yakını <kbd>F12</kbd></span><strong>${esc(selectedMemberName())}</strong></div>
      <div class="cell" data-act="open-template-picker">
        <span class="lbl">İçerik <kbd>F8</kbd></span>
        <strong>${esc(state.entry.content || "Seçin")}</strong>
        <button class="plus" type="button" data-act="add-template-form" title="Yeni kalıp">+</button>
      </div>
      <label class="cell"><span class="lbl">Tutar</span><input id="tutar" data-money data-enter="save" inputmode="decimal" autocomplete="off"></label>
      <label class="cell"><span class="lbl">Yuvarlanmış</span><input id="yuvarlanmis" data-money data-round data-enter="save" inputmode="decimal" autocomplete="off"></label>
      <div class="cell"><span class="lbl">Yuvarlanan</span><strong id="yuvarlanan">0,00</strong></div>
    </div>
    <div class="toolbar">
      <label><span>Veresiye tarihi</span><input id="olay-tarihi" type="date" value="${esc(istanbulToday())}" data-enter="save"></label>
      <label><span>Hatırlatma (gün)</span><input id="remind" value="30" data-enter="save"></label>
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
      <label><span>Tahsilat tarihi</span><input id="olay-tarihi" type="date" value="${esc(istanbulToday())}" data-enter="pay"></label>
      <label><span>${state.payChannel === "iade" ? "İade tutarı" : "Alınan tutar"}</span><input id="tahsilat" data-money data-enter="pay" inputmode="decimal" autocomplete="off"></label>
      ${state.payChannel === "iade" ? "" : `<div class="choices">
        ${choice("", "Kalan dursun")}
        ${choice("yuvarlama", "Yuvarlama ile kapat")}
        ${choice("iskonto", "İskonto ile kapat")}
      </div>
      <label><span>Yuvarlama / iskonto</span><input id="writeoff" data-money data-enter="pay" value="0"></label>`}
      <p id="pay-after">İşlem sonrası kalan: ${money(customer.balance)} TL</p>
      <button class="btn slim primary" type="button" data-act="save-tahsilat">Kaydet</button>
    </div>` : ""}
    <p class="error" id="form-error"></p>`;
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
  const geriye = $("#geriye-badge");
  if (geriye) {
    const sayi = Number(home.geriyeSayisi || 0) + Number(home.pasifSayisi || 0);
    geriye.hidden = sayi < 1;
    geriye.textContent = String(sayi);
  }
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
        ${customer.family.map((member) => `<span class="chip">${esc(member.relation)}: ${esc(member.name)}</span>`).join("")}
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

function sheetTotalRow(balance) {
  const owe = balance > 0;
  return `<tfoot><tr class="sheet-total"><td colspan="5">${owe ? "Kalan borç" : "Borç yok"}</td><td colspan="6" class="total-amount ${owe ? "money-out" : "money-in"}">${money(balance)} TL</td></tr></tfoot>`;
}

function movementTable(rows, balance) {
  const list = sheetRows(rows);
  const foot = Number.isFinite(balance) ? sheetTotalRow(balance) : "";
  if (!list.length && !foot) return `<p class="muted">Bu aralıkta hareket yok.</p>`;
  const pasif = Boolean(state.card?.customer?.pasif);
  return `<table class="sheet"><thead><tr><th>İşlem tarihi</th><th>Veresiye / tahsilat tarihi</th><th>Yakın</th><th>İşlem</th><th>İçerik</th><th>Veresiye</th><th>Tahsilat</th><th>Yuvarlanmış</th><th>Yuvarlanan</th><th>İskonto</th><th></th></tr></thead><tbody>
    ${list.map((row) => `<tr class="${pasif ? "pasif" : ""}">
      <td>${esc(formatStamp(row.createdAt))}${row.pending ? ' <span class="tag">onay</span>' : ""}</td>
      <td>${esc(formatYmd(row.olayTarihi || ""))}</td>
      <td>${esc(row.memberName)}</td>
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
    </tr>`).join("") || `<tr><td colspan="11" class="muted">Bu aralıkta hareket yok.</td></tr>`}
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
      <label class="cell"><span class="lbl">Tutar</span><input id="tutar" data-money data-enter="save" inputmode="decimal" autocomplete="off"></label>
      <label class="cell"><span class="lbl">Yuvarlanmış tutar</span><input id="yuvarlanmis" data-money data-round data-enter="save" inputmode="decimal" autocomplete="off"></label>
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
      <label><span>Alınan tutar</span><input id="tahsilat" data-money data-enter="save" inputmode="decimal" autocomplete="off"></label>
      <div class="choices">
        ${choice("", "Sadece tahsilat")}
        ${choice("yuvarlama", "Yuvarlama ile kapat")}
        ${choice("iskonto", "İskonto ile kapat")}
      </div>
      <label><span>Yuvarlama / iskonto tutarı</span><input id="writeoff" data-money value="0"></label>
      <p id="pay-after">İşlem sonrası kalan: ${money(balance)} TL</p>
      <button class="btn primary" type="button" data-act="save-tahsilat">Tahsilatı kaydet (Enter)</button>
      <p class="error" id="form-error"></p>
    </div>`;
}

function choice(mode, label) {
  return `<button type="button" class="choice ${state.payMode === mode ? "active" : ""}" data-act="pay-mode" data-mode="${mode}">${label}</button>`;
}

function raporKapsami(auditOnly) {
  return auditOnly ? (state.islemScope || "today") : state.scope;
}

function raporTarihleri(auditOnly) {
  return auditOnly
    ? [state.islemFrom || "", state.islemTo || ""]
    : [state.from || "", state.to || ""];
}

async function reportView(auditOnly) {
  const bugun = istanbulToday();
  const scope = raporKapsami(auditOnly);
  const [from, to] = raporTarihleri(auditOnly);
  const tarihHatasi = scope === "custom" && from && to && from > to;
  const tarihEksik = scope === "custom" && (!from || !to);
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
      if (auditOnly) auditRows = (await api(`/api/audit?${params}`)).rows;
    } catch (error) {
      yuklemeHatasi = error.message;
    }
  }
  const scopes = auditOnly
    ? [["today", "Bugün"], ["custom", "Tarih aralığı"]]
    : [["today", "Bugün"], ["month", "Bu ay"], ["all", "Tüm zamanlar"], ["custom", "Tarih aralığı"]];
  const uyari = tarihHatasi
    ? "Başlangıç tarihi bitişten sonra olamaz. Tarihleri düzeltip yeniden gösterin."
    : (yuklemeHatasi || (tarihEksik ? "Başlangıç ve bitiş tarihini seçin." : ""));
  return `
    <div class="page-head"><h2>${auditOnly ? "İşlemler" : "Günsonu"}</h2></div>
    <div class="choices">${scopes.map(([id, label]) => `<button type="button" class="choice ${scope === id ? "active" : ""}" data-act="scope" data-scope="${id}">${label}</button>`).join("")}</div>
    ${scope === "custom" ? `<div class="toolbar"><label><span>Başlangıç</span><input id="from" type="date" value="${esc(from || bugun)}"></label><label><span>Bitiş</span><input id="to" type="date" value="${esc(to || bugun)}"></label><button class="btn" type="button" data-act="apply-scope">Göster</button><button class="btn" type="button" data-act="scope" data-scope="today">Geri</button></div>` : ""}
    ${uyari ? `<p class="error">${esc(uyari)}</p>` : ""}
    ${uyari ? "" : (auditOnly ? ledgerBody(data, auditRows) : gunsonuBody(data))}`;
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

function pasifKarti(rows) {
  const toplam = rows.reduce((sum, row) => sum + Number(row.balance || 0), 0);
  const on = state.reportKind === "pasif" ? " on" : "";
  return `<button class="dcard${on}" type="button" data-act="report-kind" data-kind="pasif" style="border-left-color:#8b949e"><div class="k">Pasife alınanlar</div><div class="v" style="color:#8b949e">${rows.length}</div><div class="k">${esc(money(toplam))} TL</div></button>`;
}

function reportCard(id, label, color, rows) {
  const list = rowsOf(rows, id);
  const on = state.reportKind === id ? " on" : "";
  return `<button class="dcard${on}" type="button" data-act="report-kind" data-kind="${id}" style="border-left-color:${color}"><div class="k">${esc(label)}</div><div class="v" style="color:${color}">${esc(money(sumRows(list)))} TL</div><div class="k">${list.length} işlem</div></button>`;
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
  if (!state.me?.ownerDesk) return "";
  if (!rows.length) return `<h3>Geriye dönük işlemler</h3><p class="muted">Görülmemiş geriye dönük kayıt yok.</p>`;
  return `<h3>Geriye dönük işlemler</h3><table><thead><tr><th>Hasta</th><th>İşlem</th><th>İçerik</th><th>Veresiye / tahsilat tarihi</th><th>İşlem tarihi</th><th>Yazan</th><th>Görüldü</th></tr></thead><tbody>
    ${rows.map((row) => `<tr><td>${esc(row.customerName)}</td><td>${esc(row.typeLabel)}</td><td>${esc(row.content || "")}</td><td>${esc(formatYmd(row.olayTarihi))}</td><td>${esc(formatStamp(row.createdAt))}</td><td>${esc(row.createdBy || "")}</td><td><label class="checkline"><input type="checkbox" data-act="geriye-goruldu" data-id="${row.id}"> Görüldü</label></td></tr>`).join("")}
  </tbody></table>`;
}

function pasifBolumu(rows) {
  if (!state.me?.ownerDesk) return "";
  if (!rows.length) return `<h3>Pasife alınanlar</h3><p class="muted">Görülmemiş pasif kart yok.</p>`;
  return `<h3>Pasife alınanlar</h3><table><thead><tr><th>Hasta</th><th>Gerekçe</th><th>Pasif tarihi</th><th>Yazan</th><th>Görüldü</th></tr></thead><tbody>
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
  if (!state.me?.ownerDesk) return "";
  return `<h3>Hatırlatmalar</h3><p class="muted">Bu aralıktaki hatırlatmalar ve silinenler. Satıra tıklayınca metnin tamamı açılır.</p>${hatirlatmaTablosu(rows)}`;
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

function ledgerBody(data, auditRows) {
  const rows = data.movements || [];
  const shown = state.ledgerKind ? rowsOf(rows, state.ledgerKind) : rows;
  const summary = ledgerSummary(rows);
  const filters = [["", "Tümü"], ...REPORT_KINDS.map(([id, label]) => [id, label])];
  return `
    <div class="choices screen-only">
      ${filters.map(([id, label]) => `<button type="button" class="choice ${state.ledgerKind === id ? "active" : ""}" data-act="ledger-kind" data-kind="${id}">${label}</button>`).join("")}
    </div>
    <div class="statement-sheet ledger-sheet">
      <h2>İşlemler</h2>
      <p>${esc(reportRangeLabel())}${state.ledgerKind ? ` · ${esc(REPORT_KINDS.find(([id]) => id === state.ledgerKind)?.[1] || "")}` : ""}</p>
      ${ledgerTable(shown)}
      ${state.ledgerKind ? `<p>İşlem adedi: ${shown.length} · Toplam: ${money(sumRows(shown))} TL</p>` : summary}
    </div>
    ${state.ledgerKind ? `<div class="screen-only">${summary}</div>` : ""}
    <div class="toolbar screen-only">
      <button class="btn slim" type="button" data-act="save-ledger-pdf">PDF Kaydet</button>
      <button class="btn slim" type="button" data-act="print-ledger-page">Yazdır</button>
    </div>
    <div class="screen-only">
      ${geriyeBolumu(data.geriye || [])}
      ${pasifBolumu(data.pasifler || [])}
      ${hatirlatmaBolumu(data.hatirlatmalar || [])}
      <h3>Denetim</h3>
      ${auditTable(auditRows, true)}
    </div>`;
}

function gunsonuBody(data) {
  const rows = data.movements || [];
  const kinds = state.reportKind ? REPORT_KINDS.filter(([id]) => id === state.reportKind) : REPORT_KINDS;
  const summary = reportSummary(rows);
  return `
    <div class="cards report-cards screen-only">
      ${REPORT_KINDS.map(([id, label, color]) => reportCard(id, label, color, rows)).join("")}
      ${pasifKarti(data.pasifler || [])}
    </div>
    <div class="statement-sheet day-sheet">
      <h2>Gün Sonu</h2>
      <p>${esc(reportRangeLabel())}</p>
      ${state.reportKind === "pasif" ? pasifRaporu(data.pasifler || []) : kinds.map(([id, label]) => categoryBlock(id, label, rows)).join("")}
      ${state.reportKind ? "" : pasifRaporu(data.pasifler || [])}
      ${state.reportKind ? "" : summary}
    </div>
    ${state.reportKind ? `<div class="screen-only">${summary}</div>` : ""}
    <div class="toolbar screen-only">
      <button class="btn slim" type="button" data-act="save-day-pdf">PDF Kaydet</button>
      <button class="btn slim" type="button" data-act="print-day-page">Yazdır</button>
    </div>
    <div class="screen-only">
      <h3>Hastalar</h3>
      <table><thead><tr><th>Hasta</th><th>Telefon</th><th>Veresiye</th><th>Tahsilat</th><th>İade</th><th>İskonto</th><th>Yuvarlama</th></tr></thead><tbody>
        ${data.customers.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.phoneDisplay)}</td><td>${money(row.veresiye)}</td><td>${money(row.tahsilat)}</td><td>${money(row.iade || 0)}</td><td>${money(row.iskonto)}</td><td>${money(row.yuvarlama)}</td></tr>`).join("") || `<tr><td colspan="7">Kayıt yok.</td></tr>`}
      </tbody></table>
      ${data.deleted ? `<h3>Silinen kayıtlar</h3>${auditTable(data.deleted)}<h3>Düzeltmeler</h3>${auditTable(data.edited)}` : ""}
    </div>`;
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
    ? `<table><thead><tr>${sil ? "<th></th>" : ""}<th>Tarih</th><th>Saat</th><th>Boyut</th>${selectable ? "<th></th>" : ""}</tr></thead><tbody>${rows.map((row) => `<tr>${sil ? `<td><input type="checkbox" data-yedek-sec data-category="${esc(row.category || "")}" data-name="${esc(row.name || "")}" aria-label="Silinecek yedek"></td>` : ""}<td>${esc(row.date ? formatYmd(row.date) : "")}</td><td>${esc(row.time || "—")}</td><td>${esc(backupSize(row.bytes))}</td>${selectable ? `<td><button class="btn slim" type="button" data-act="restore-ask" data-category="${esc(row.category || "")}" data-name="${esc(row.name || "")}" data-date="${esc(row.date || "")}" data-time="${esc(row.time || "")}">Geri yükle</button></td>` : ""}</tr>`).join("")}</tbody></table>`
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
    state.me?.ownerDesk ? `<button class="btn danger" type="button" data-act="backup-sil">Seçilen yedekleri sil</button>` : "",
  ].join("");
}

async function ayarView() {
  const data = await api("/api/settings");
  const owner = state.me.role === "owner";
  const ownerDesk = Boolean(state.me.ownerDesk);
  const keep = data.backupKeep || { days: 30, dailyCount: 30, manualCount: 10 };
  if (!ownerDesk) {
    return `
    <h2>Ayarlar</h2>
    <div class="panel">
      <h3>Giriş şifresi</h3>
      <p class="muted">${esc(state.me.displayName)} · ${esc(state.me.machine)}. Kendi giriş şifrenizi buradan değiştirebilirsiniz.</p>
      <button class="btn primary" type="button" data-act="change-password">Şifre değiştir</button>
    </div>
    <div class="panel"><h3>Hatırlatmalarım</h3>
      <p class="muted">Yazdığınız ve bu bilgisayara gelen hatırlatmalar. Satıra tıklayınca metnin tamamı açılır.</p>
      ${hatirlatmaTablosu(data.hatirlatmalar || [])}
    </div>`;
  }
  return `
    <h2>Ayarlar</h2>
    <div class="panel">
      <p>Bu pencere açık kalsın. Diğer bilgisayarlar şu adresi açar:</p>
      ${(data.urls.length ? data.urls : ["Adres görünmüyor. Windows ağ izni verin."]).map((url) => `<p><strong>${esc(url)}</strong></p>`).join("")}
      <p class="muted">Kayıtlar ana makinanın yerel diskinde tutulur. Terminal girişleri de aynı dosyaya yazılır. Yedek her akşam 18.15. Günlük yedekler ${esc(String(keep.days))} gün / en fazla ${esc(String(keep.dailyCount))} dosya. Elle yedekler en fazla ${esc(String(keep.manualCount))} dosya.</p>
      <p>Son yedek günü: ${esc(data.lastSlot ? formatYmd(data.lastSlot) : "henüz yok")}</p>
      <p class="muted">Veri: ${esc(data.dataFile || "-")}</p>
      <p class="muted">Yedek: ${esc(data.backupDir)}</p>
      ${data.backupMirrorDir ? `<p class="muted">İkinci yedek kopyası: ${esc(data.backupMirrorDir)}</p>` : ""}
      ${ownerDesk ? `<button class="btn" type="button" data-act="backup-now">Şimdi yedekle</button>` : ""}
      ${ownerDesk && data.restoreReady ? `<h3>Yedekten geri yükle</h3>
      <p class="muted">Program kaldırılırken alınan yedekler de burada görünür. Geri yükleme tüm kayıtları o yedeğin haline getirir.</p>` : ""}
      ${ownerDesk ? backupGroups(data.backupCatalog, data.backups, Boolean(data.restoreReady)) : ""}
    </div>
    <div class="panel"><h3>Hatırlatmalarım</h3>
      <p class="muted">Yazdığınız ve bu bilgisayara gelen hatırlatmalar. Satıra tıklayınca metnin tamamı açılır. Tüm yazışmalar İşlemler’dedir.</p>
      ${hatirlatmaTablosu(data.hatirlatmalar || [])}
    </div>
    <div class="panel">
      <h3>Giriş şifresi</h3>
      <p class="muted">Kendi giriş şifrenizi değiştirin.</p>
      <button class="btn" type="button" data-act="change-password">Şifre değiştir</button>
    </div>
    ${ownerDesk ? `<div class="panel"><h3>Yetkili güvenlik</h3>
      <p class="muted">Yetkili şifre değişimi yalnız e-posta doğrulama kodu ile yapılır. Personel girişleri buradan yönetilir.</p>
      <label><span>Yetkili e-posta</span><input id="owner-email" type="email" value="${esc(data.ownerEmail || "")}"></label>
      <button class="btn" type="button" data-act="save-owner-email">E-postayı kaydet</button>
      <label><span>E-posta gönderim şifresi</span><input id="mail-password" type="password" placeholder="${data.mailConfigured ? "kayıtlı · değiştirmek için yazın" : "Gmail/Outlook uygulama şifresi"}"></label>
      <button class="btn" type="button" data-act="save-mail-password">Gönderim şifresini kaydet</button>
      <p class="muted">${data.mailConfigured ? "Gönderim şifresi kayıtlı." : "Kod göndermek için gönderim şifresi gerekli."}${data.actionResetPending ? " · Bekleyen doğrulama kodu var." : ""}</p>
      <button class="btn" type="button" data-act="request-action-code">Doğrulama kodu gönder</button>
      <button class="btn primary" type="button" data-act="change-action-password">Yetkili şifreyi değiştir</button>
    </div>
    <div class="panel"><h3>Personel</h3>
      <label><span>Ad</span><input id="staff-name"></label>
      <label><span>Kullanıcı adı</span><input id="staff-user"></label>
      <label><span>Şifre</span><input id="staff-pass" type="password"></label>
      <button class="btn primary" type="button" data-act="save-staff">Personel ekle</button>
      ${data.users.filter((user) => user.role === "staff").map((user) => `<p>${esc(user.display_name)} · ${esc(user.username)} · ${user.active ? "açık" : "pasif"}
        <button class="btn" type="button" data-act="reset-staff" data-id="${user.id}" data-name="${esc(user.display_name)}">Şifreyi sıfırla</button>
        <button class="btn" type="button" data-act="toggle-staff" data-id="${user.id}" data-active="${user.active ? "0" : "1"}">${user.active ? "Pasif yap" : "Aç"}</button></p>`).join("")}
    </div>
    <div class="panel"><h3>Bilgisayarlar</h3>
      <p class="muted">Personel yalnız seçildiği bilgisayardan girer. Ana makina hesabı her açık bilgisayardan girer. Kapalı bilgisayardan işlem yapılmaz.</p>
      ${(data.desks || []).map((desk) => `<div class="desk-line">
        <label><span>${desk.ownerDesk ? "Ana makina adı" : desk.active ? "Ad" : "Ad · kapalı"}</span>
          <input data-machine-name="${esc(desk.name)}" value="${esc(desk.name)}"></label>
        ${desk.ownerDesk ? "" : `<label><span>Personel</span><select data-desk="${esc(desk.name)}">
          <option value="">Tanımsız</option>
          ${data.users.filter((user) => user.role === "staff" && user.active).map((user) => `<option value="${user.id}" ${Number(data.machines?.[desk.name]) === user.id ? "selected" : ""}>${esc(user.display_name)}</option>`).join("")}
        </select></label>
        <button class="btn" type="button" data-act="toggle-machine" data-name="${esc(desk.name)}" data-active="${desk.active ? "0" : "1"}">${desk.active ? "Kapat" : "Aç"}</button>`}
      </div>`).join("")}
      <label><span>Yeni bilgisayar</span><input id="new-machine" placeholder="Örneğin PC5"></label>
      <button class="btn" type="button" data-act="add-machine">Bilgisayar ekle</button>
      <button class="btn primary" type="button" data-act="save-machines">Kaydet</button>
    </div>` : ""}
    <div class="panel"><h3>Kısayollar</h3>
      <p><kbd>Çift tık</kbd> ekstre açar · <kbd>Hasta Ekle</kbd> yeni hasta açar · ekstrede ismin altındaki <kbd>+</kbd> yakın ekler · <kbd>F8</kbd> içerik · <kbd>F12</kbd> yakın · <kbd>Enter</kbd> kaydeder</p>
    </div>`;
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

function taskSelect(id, options, selected) {
  return `<select id="${id}">${options.map((item) => `<option value="${item.value}" ${String(item.value) === String(selected) ? "selected" : ""}>${esc(item.label)}</option>`).join("")}</select>`;
}

async function taskView() {
  const data = await api("/api/task-reminders");
  state.tasks = data.rows;
  const edit = state.taskEdit;
  const today = istanbulToday();
  const yearNow = Number(today.slice(0, 4));
  const years = [];
  for (let year = yearNow; year <= yearNow + 5; year += 1) years.push(year);
  if (edit && !years.includes(Number(edit.remindAt.slice(0, 4)))) years.unshift(Number(edit.remindAt.slice(0, 4)));
  const picked = edit ? edit.remindAt.split("T") : [today, "09:00"];
  const [date, time] = picked;
  const [hour, minute] = String(time || "00:00").split(":");
  const [year, month, day] = date.split("-");
  return `
    <h2>Hatırlatmalar</h2>
    <div class="panel">
      <p class="muted">${edit ? "Notu düzenleyin." : "İleri bir gün ve saat seçin. Alarmı işaretlerseniz o saatte ses çalar."}</p>
      <div class="task-form">
        <label><span>Yıl</span>${taskSelect("task-year", years.map((value) => ({ value, label: String(value) })), year)}</label>
        <label><span>Ay</span>${taskSelect("task-month", MONTHS.map((label, index) => ({ value: index + 1, label })), Number(month))}</label>
        <label><span>Gün</span>${taskSelect("task-day", Array.from({ length: 31 }, (_, index) => ({ value: index + 1, label: String(index + 1) })), Number(day))}</label>
        <label><span>Saat</span>${taskSelect("task-hour", Array.from({ length: 24 }, (_, index) => ({ value: index, label: String(index).padStart(2, "0") })), Number(hour))}</label>
        <label><span>Dakika</span>${taskSelect("task-minute", Array.from({ length: 60 }, (_, index) => ({ value: index, label: String(index).padStart(2, "0") })), Number(minute || 0))}</label>
      </div>
      <label><span>Not</span><textarea id="task-note" rows="3" placeholder="Yapılacak iş">${esc(edit?.note || "")}</textarea></label>
      <label class="checkline"><input id="task-alarm" type="checkbox" ${edit ? (edit.alarm ? "checked" : "") : "checked"}> Alarm kur</label>
      <p class="lbl">Hatırlatmanın Gösterileceği Bilgisayarlar</p>
      <div class="choices" id="task-machines">${(state.machines.length ? state.machines : ["Ana makina"]).map((name) => `<label class="checkline"><input type="checkbox" data-makine value="${esc(name)}" ${(edit?.makineler || state.machines).includes(name) ? "checked" : ""}> ${esc(name)}</label>`).join("")}</div>
      <p class="lbl">Alarm sesi</p>
      <div class="choices">
        ${ALARM_SOUNDS.map((sound) => `<button type="button" class="choice ${sound.id === selectedSound().id ? "active" : ""}" data-act="pick-alarm" data-sound="${sound.id}">${esc(sound.label)}</button>`).join("")}
      </div>
      <button class="btn slim" type="button" data-act="preview-alarm">Seçili sesi dinle</button>
      <p class="error" id="form-error"></p>
      <button class="btn primary" type="button" data-act="save-task">${edit ? "Güncelle" : "Kaydet"}</button>
      ${edit ? `<button class="btn" type="button" data-act="cancel-task">Vazgeç</button>` : ""}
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
  const body = {
    note: $("#task-note").value,
    year: $("#task-year").value,
    month: $("#task-month").value,
    day: $("#task-day").value,
    hour: $("#task-hour").value,
    minute: $("#task-minute").value,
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
      <div class="alarm-actions">
        <button class="btn alarm-snooze" type="button" data-act="snooze-alarm">Ertele (5 dk)</button>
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

async function dismissAlarmPopup(mode, password = "") {
  await unlockAlarmAudio();
  stopAlarmSound();
  alarmBlocked = false;
  if (mode === "snooze") {
    await api("/api/task-reminders/snooze", { method: "POST", body: {} });
    toast("Hatırlatma 5 dakika ertelendi.");
  } else {
    await api("/api/task-reminders/kapat", { method: "POST", body: { password } });
    toast("Hatırlatma kapatıldı.");
  }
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

function openReminders(data, auto) {
  state.modal = "reminders";
  openModal(`
    <h3>Vadesi gelen veresiyeler</h3>
    <p class="muted">Ad ve telefon. Borcu kapanan hasta listeden düşer.</p>
    <table><thead><tr><th>Hasta</th><th>Telefon</th><th>Yakın</th><th>İçerik</th><th>Tutar</th><th>Vade</th></tr></thead><tbody>
      ${data.rows.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.phoneDisplay)}</td><td>${esc(row.memberName)}</td><td>${esc(row.content)}</td><td>${money(row.amountKurus)}</td><td>${esc(formatYmd(row.remindOn))}<br><small>${row.lateDays === 0 ? "Bugün" : `${row.lateDays} gündür`}</small></td></tr>`).join("") || `<tr><td colspan="6">Vadesi gelen kayıt yok.</td></tr>`}
    </tbody></table>
    <div class="toolbar">
      <button class="btn" type="button" data-act="close-modal">Kapat</button>
      ${auto ? `<button class="btn primary" type="button" data-act="hide-reminders">Bugün bir daha gösterme</button>` : ""}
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
  state.entry.autoRound = true;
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
    kayitli = (data.templates || []).map((item) => item.label).filter(Boolean);
  } catch { kayitli = []; }
  const sabit = VERESIYE_TITLES.filter((item) => item !== "Diğer");
  const ekstra = kayitli.filter((label) => !sabit.some((item) => fold(item) === fold(label)));
  const satirlar = [...sabit, ...ekstra, "Diğer"];
  state.modal = "templates";
  openModal(`
    <h3>Veresiye içeriği</h3>
    <div class="icerik-liste">
      ${satirlar.map((item) => `<div class="icerik-satir"><button class="picker-item" type="button" data-act="pick-template" data-label="${esc(item)}">${esc(item)}</button>${item === "Diğer" ? "" : `<input class="icerik-not" data-not="${esc(item)}" placeholder="Not">`}</div>`).join("")}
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
      <dt>Adres</dt><dd>${esc(customer.address || "—")}</dd>
      ${showNote ? `<div class="span"><dt>Hasta Hatırlama Notu</dt><dd>${esc(customer.note || "—")}</dd></div>` : ""}
    </dl>`;
}

function openNewPatient() {
  state.modal = "patient";
  openModal(`
    <h3>Yeni hasta</h3>
    <p class="muted">İsim, soyisim ve telefon zorunludur. Adres ve hasta hatırlama notu boş bırakılabilir.</p>
    <label><span>İsim</span><input id="new-given" autofocus></label>
    <label><span>Soyisim</span><input id="new-surname"></label>
    <label><span>Telefon numarası</span><input id="new-phone" data-phone placeholder="(5xx)xxx xx xx"></label>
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
    <label><span>Adres</span><input id="edit-address" value="${esc(customer.address || "")}" placeholder="Mahalle, sokak, no"></label>
    <label><span>Hasta Hatırlama Notu</span><input id="edit-note" value="${esc(customer.note || "")}" placeholder="örnek: mahalle bakkalı"></label>
    ${customer.pasif ? (state.me?.ownerDesk ? `<button class="btn" type="button" data-act="aktif-et">Kartı yeniden aç</button>` : `<p class="muted">Bu kart pasif. Yeniden açmak ana makinaya aittir.</p>`) : `<div class="choices" id="pasif-secim"><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Vefat">Pasif et · Vefat</button><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Adres değişikliği">Pasif et · Adres değişikliği</button><button class="btn" type="button" data-act="pasif-sebep" data-sebep="Diğer">Pasif et · Diğer</button></div><label id="pasif-not-wrap" hidden><span>Diğer notu</span><input id="pasif-not"></label>`}
    <p class="error" id="form-error"></p>
    <button class="btn danger" type="button" data-act="sil-hasta">Kartı sil</button>
    <button class="btn primary" type="button" data-act="save-edit-patient">Kaydet (Enter)</button>
  `, [["Enter", "Kaydet"], ["Esc", "Vazgeç"]]);
  $("#edit-phone")?.focus();
}

function uyariRozeti(home) {
  const rozet = $("#geriye-badge");
  if (!rozet || !home) return;
  const sayi = Number(home.geriyeSayisi || 0) + Number(home.pasifSayisi || 0);
  rozet.hidden = sayi < 1;
  rozet.textContent = String(sayi);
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
    const body = { note, address };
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
      <label><span>İçerik</span><input id="edit-content" value="${esc(row.content)}"></label>
      <label><span>Tutar</span><input id="edit-amount" value="${money(row.amountKurus)}"></label>
      <label><span>Yuvarlanmış tutar</span><input id="edit-rounded" value="${money(row.roundedKurus)}"></label>
      <label><span>Hatırlatma tarihi</span><input id="edit-remind" type="date" value="${esc(row.remindOn || "")}"></label>
    ` : `<label><span>Tutar</span><input id="edit-amount" value="${money(row.amountKurus)}"></label>`}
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
    state.entry.autoRound = true;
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
  const amount = parseMoney($("#tutar")?.value);
  const roundedInput = $("#yuvarlanmis");
  if (!roundedInput) return;
  if (state.entry.autoRound) roundedInput.value = $("#tutar").value;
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
  const tahsilat = parseMoney($("#tahsilat")?.value) || 0;
  const writeoffInput = $("#writeoff");
  if (writeoffInput && state.payMode && document.activeElement !== writeoffInput) {
    writeoffInput.value = money(Math.max(0, balance - tahsilat)).replaceAll(".", "");
  }
  const writeoff = writeoffInput && state.payChannel !== "iade" && state.payMode ? (parseMoney(writeoffInput.value) || 0) : 0;
  const after = state.payChannel === "iade" ? balance + tahsilat : balance - tahsilat - writeoff;
  const line = $("#pay-after");
  if (line) line.textContent = `İşlem sonrası kalan: ${money(after)} TL`;
}

function linkBar() {
  return `<div id="link-bar" hidden></div>`;
}

let announcedOffline = false;

function setLink(online) {
  const restored = announcedOffline && online;
  state.online = online;
  announcedOffline = !online;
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
  if (restored) toast("Ana makineye bağlantı kuruldu.");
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
      if (!state.online) {
        setLink(true);
        if (!state.me) await boot();
        else await refreshAfterReconnect();
      }
    } catch {
      if (state.online) setLink(false);
    } finally {
      watchLink.busy = false;
    }
  }, 2000);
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
    const recover = linkWasDown;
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

document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-act]");
  if (!target) return;
  const act = target.dataset.act;
  try {
    if (act === "machine") {
      document.querySelectorAll(".machine").forEach((button) => button.classList.toggle("active", button === target));
      $("input[name=machine]").value = target.dataset.machine;
    } else if (act === "nav") await showView(target.dataset.view);
    else if (act === "logout") {
      await api("/api/logout", { method: "POST" });
      sessionStorage.removeItem("customerId");
      renderLogin();
    } else if (act === "gunsonu") await showView("gunsonu");
    else if (act === "reminders") openReminders(await api("/api/reminders"), false);
    else if (act === "pick-alarm") {
      const id = ALARM_SOUNDS.some((sound) => sound.id === target.dataset.sound) ? target.dataset.sound : "zil";
      localStorage.setItem(`veresiye-alarm-sound-${state.me.id}`, id);
      document.querySelectorAll("[data-act='pick-alarm']").forEach((button) => button.classList.toggle("active", button.dataset.sound === id));
      previewAlarm();
    } else if (act === "preview-alarm") previewAlarm();
    else if (act === "change-password") openPasswordForm();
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
    } else if (act === "snooze-alarm") {
      await dismissAlarmPopup("snooze");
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
        $("#view").innerHTML = ekstreView();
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
    else if (act === "hide-reminders") {
      await api("/api/reminders/hide", { method: "POST" });
      closeModal();
    } else if (act === "open-customer-picker") await openCustomerPicker();
    else if (act === "pick-customer") await chooseCustomer(target.dataset.id);
    else if (act === "open-customer") await chooseCustomer(target.dataset.id);
    else if (act === "print-statement") openStatement();
    else if (act === "save-statement-pdf" || act === "print-statement-page" || act === "save-day-pdf" || act === "print-day-page" || act === "save-ledger-pdf" || act === "print-ledger-page") window.print();
    else if (act === "ledger-kind") {
      state.ledgerKind = target.dataset.kind || "";
      await showView("islem");
    }
    else if (act === "report-kind") {
      state.reportKind = state.reportKind === target.dataset.kind ? "" : target.dataset.kind;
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
    } else if (act === "geriye-goruldu" || act === "pasif-goruldu") {
      const yol = act === "pasif-goruldu" ? "/api/pasif/goruldu" : "/api/geriye/goruldu";
      const sonuc = await api(yol, { method: "POST", body: { id: Number(target.dataset.id) } });
      uyariRozeti(sonuc);
      await showView("islem");
    }
    else if (act === "save-edit-patient") await saveEditPatient();
    else if (act === "save-note") await saveNote();
    else if (act === "add-member-form") openMemberForm();
    else if (act === "save-member") await saveMember();
    else if (act === "open-member-picker") openMemberPicker();
    else if (act === "pick-member") {
      state.entry.memberId = target.dataset.id ? Number(target.dataset.id) : null;
      closeModal();
      $("#view").innerHTML = ekstreView();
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
      $("#view").innerHTML = ekstreView();
      $("#tutar")?.focus();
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
      $("#view").innerHTML = ekstreView();
      $("#tutar")?.focus();
    } else if (act === "add-template-form") openTemplatePicker();
    else if (act === "save-veresiye") await saveVeresiye();
    else if (act === "sheet") {
      state.sheet = state.sheet === target.dataset.sheet ? "" : target.dataset.sheet;
      $("#view").innerHTML = ekstreView();
      if (state.sheet === "veresiye") $("#tutar")?.focus();
      if (state.sheet === "tahsilat") $("#tahsilat")?.focus();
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
      $("#view").innerHTML = ekstreView();
      $("#tahsilat")?.focus();
    } else if (act === "pay-mode") {
      state.payMode = target.dataset.mode;
      document.querySelectorAll("[data-act='pay-mode']").forEach((button) => button.classList.toggle("active", button.dataset.mode === state.payMode));
      if (!state.payMode) $("#writeoff").value = "0";
      syncPay();
    } else if (act === "page") {
      state.page += Number(target.dataset.dir || 0);
      $("#view").innerHTML = ekstreView();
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
    else if (act === "backup-now") {
      const result = await api("/api/backup", { method: "POST" });
      toast(`Yedek alındı: ${result.name}`);
      await showView("ayar");
    } else if (act === "restore-ask") {
      const when = `${formatYmd(target.dataset.date)} ${target.dataset.time || ""}`.trim();
      openModal(`
        <h3>Yedekten geri yükle</h3>
        <p><strong>${esc(when || target.dataset.name || "")}</strong> tarihli yedek, şu anki verilerin yerine geçecek.</p>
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

document.addEventListener("input", async (event) => {
  const target = event.target;
  if (target?.dataset?.phone != null || target?.id === "new-phone" || target?.id === "edit-phone") {
    const formatted = formatPhone(target.value);
    target.value = formatted;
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
    const data = await api(`/api/customers?q=${encodeURIComponent(target.value)}`);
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
    $("#view").innerHTML = ekstreView();
    return openTemplatePicker();
  }
  if (event.key === "F2") {
    if (state.view !== "ekstre") {
      await showView("liste");
      $("#ledger-search")?.focus();
      return;
    }
    state.sheet = "veresiye";
    $("#view").innerHTML = ekstreView();
    $("#tutar")?.focus();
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
  const relation = relationText($("#relation").value, $("#relation-custom")?.value);
  if (!relation) throw new Error("Yakınlık yazın.");
  await api(`/api/customers/${state.card.customer.id}/members`, {
    method: "POST",
    body: { name: $("#member-name").value, relation },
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
  const fields = row.type === "veresiye"
    ? {
      content: $("#edit-content").value,
      amount: $("#edit-amount").value,
      rounded: $("#edit-rounded").value,
      remindOn: $("#edit-remind").value || row.remindOn,
    }
    : { amount: $("#edit-amount").value };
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
  const renames = [];
  document.querySelectorAll("input[data-machine-name]").forEach((input) => {
    const to = input.value.trim();
    if (to && to !== input.dataset.machineName) renames.push({ from: input.dataset.machineName, to });
  });
  askGate("password", "Bilgisayarlar", async (extra) => {
    await api("/api/machines", { method: "POST", body: { machines, renames, ...extra } });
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

watchLink();
boot().catch((error) => {
  document.body.className = "auth";
  setLink(false);
  $("#app").innerHTML = `<p class="error">${esc(error.message)}</p>`;
});
