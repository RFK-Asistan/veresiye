/** Yeni lisans kayıtlarının bellekteki hali. Worker bunu D1 ile aynı sözleşmeyle kullanır. */

import { bilgiYaz, durumYaz, girisHazirla, girisTemizle, gunGecerli, kayitHazirla, numaraUygun, tcBilir, tcDuzelt, tcEslesir } from "./cekirdek.js";

export class LisansDeposu {
  constructor() {
    this.kayitlar = new Map();
  }

  async ekle(girdi, simdi) {
    let no = "";
    for (let deneme = 0; deneme < 5; deneme += 1) {
      const hazir = kayitHazirla(girdi, simdi, no);
      if (hazir.hata) return hazir;
      if (!this.kayitlar.has(hazir.kayit.numara)) {
        this.kayitlar.set(hazir.kayit.numara, hazir.kayit);
        return hazir;
      }
      no = "";
    }
    return { hata: "Lisans numarası üretilemedi." };
  }

  async getir(numara) {
    const no = numaraUygun(numara);
    if (!no) return null;
    return this.kayitlar.get(no) || null;
  }

  async liste() {
    return [...this.kayitlar.values()];
  }

  async iptal(numara, simdi) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    const sonraki = { ...kayit, durum: "iptal", guncelleme: simdi };
    this.kayitlar.set(kayit.numara, sonraki);
    return { kayit: sonraki };
  }

  async sure(numara, bitis, simdi) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    if (kayit.durum === "iptal") return { hata: "İptal edilmiş lisansın süresi değişmez." };
    const gun = gunGecerli(bitis);
    if (!gun) return { hata: "Bitiş tarihi geçersiz." };
    if (gun < kayit.baslangic) return { hata: "Bitiş tarihi başlangıçtan önce." };
    const sonraki = { ...kayit, tur: "sureli", bitis: gun, durum: "aktif", guncelleme: simdi };
    this.kayitlar.set(kayit.numara, sonraki);
    return { kayit: sonraki };
  }

  async tc(numara, yeniTc, simdi) {
    const kayit = await this.getir(numara);
    const sonuc = tcDuzelt(kayit, yeniTc, simdi);
    if (sonuc.kayit) this.kayitlar.set(sonuc.kayit.numara, sonuc.kayit);
    return sonuc;
  }

  async tcDogru(numara, tc) {
    return tcEslesir(await this.getir(numara), tc);
  }

  async tcDurum(numara, tc) {
    const kayit = await this.getir(numara);
    if (!tcBilir(kayit, tc)) return null;
    return { tc: kayit.tc, oncekiTc: kayit.oncekiTc || "" };
  }

  async bilgi(numara, girdi, simdi) {
    const sonuc = bilgiYaz(await this.getir(numara), girdi, simdi);
    if (sonuc.kayit) this.kayitlar.set(sonuc.kayit.numara, sonuc.kayit);
    return sonuc;
  }

  async durum(numara, durum, simdi) {
    const sonuc = durumYaz(await this.getir(numara), durum, simdi);
    if (sonuc.kayit) this.kayitlar.set(sonuc.kayit.numara, sonuc.kayit);
    return sonuc;
  }

  async giris(numara, girdi, simdi) {
    const sonuc = girisHazirla(await this.getir(numara), girdi, simdi);
    if (sonuc.kayit) this.kayitlar.set(sonuc.kayit.numara, sonuc.kayit);
    return sonuc;
  }

  async girisOku(numara) {
    const kayit = await this.getir(numara);
    if (!kayit?.girisOzet) return { var: false };
    return { var: true, kullanici: kayit.girisKullanici, tuz: kayit.girisTuz, ozet: kayit.girisOzet };
  }

  async girisSil(numara, simdi) {
    const sonuc = girisTemizle(await this.getir(numara), simdi);
    if (sonuc.kayit) this.kayitlar.set(sonuc.kayit.numara, sonuc.kayit);
    return sonuc;
  }

  async yaz(kayit) {
    if (!kayit?.numara || !this.kayitlar.has(kayit.numara)) return kayit;
    this.kayitlar.set(kayit.numara, kayit);
    return kayit;
  }

  async sil(numara) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    this.kayitlar.delete(kayit.numara);
    return { tamam: true };
  }
}
