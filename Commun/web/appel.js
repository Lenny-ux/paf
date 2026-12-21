// JARVIS — appel vidéo « à la FaceTime » entre le téléphone et la télécommande.
// Image et son en direct, d'appareil à appareil sur le Wi-Fi (WebRTC, chiffré), sans serveur extérieur.
// Home Assistant ne sert qu'à « faire sonner » et à échanger les infos de connexion (évènements jarvis_appel).
"use strict";

const Appel = (() => {
  const NOMS = { telephone: () => Reglages.get("prenom") || "Lenny", telecommande: () => "Télécommande" };
  const etat = { id: null, avec: null, role: null, phase: "libre", pc: null, local: null, arriere: false,
    micro: true, camera: true, minuteur: null, debut: 0, chrono: null };
  let ui = null;

  // ------------------------------------------------------------------ interface
  function construire() {
    ui = document.createElement("section");
    ui.id = "appel"; ui.className = "appel cache"; ui.setAttribute("role", "dialog"); ui.setAttribute("aria-label", "Appel vidéo");
    ui.innerHTML = `
      <video id="appel-distant" autoplay playsinline></video>
      <div class="appel-fond" id="appel-fond"><div class="orbe" style="--t:150px"><div class="halo"></div><div class="coeur"></div><div class="reflet"></div></div></div>
      <video id="appel-local" autoplay playsinline muted></video>
      <div class="appel-haut"><b id="appel-nom"></b><span id="appel-etat"></span></div>
      <div class="appel-entrant" id="appel-entrant">
        <button class="appel-rond refuser" id="appel-refuser" aria-label="Refuser"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#fff"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85a1 1 0 0 1-1.41-.02L.29 13.08a1 1 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67a1 1 0 0 1 0 1.41l-2.48 2.47a1 1 0 0 1-1.41.02 11.8 11.8 0 0 0-2.67-1.85 1 1 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9Z"/></svg><span>Refuser</span></button>
        <button class="appel-rond decrocher" id="appel-decrocher" aria-label="Décrocher"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#fff"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4Z"/></svg><span>Décrocher</span></button>
      </div>
      <div class="appel-commandes" id="appel-commandes">
        <button class="appel-rond petit" id="appel-micro" aria-label="Couper le micro" aria-pressed="false">🎙️</button>
        <button class="appel-rond petit" id="appel-cam" aria-label="Couper la caméra" aria-pressed="false">📷</button>
        <button class="appel-rond petit" id="appel-tourner" aria-label="Changer de caméra">🔄</button>
        <button class="appel-rond refuser" id="appel-raccrocher" aria-label="Raccrocher"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#fff"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85a1 1 0 0 1-1.41-.02L.29 13.08a1 1 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67a1 1 0 0 1 0 1.41l-2.48 2.47a1 1 0 0 1-1.41.02 11.8 11.8 0 0 0-2.67-1.85 1 1 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9Z"/></svg></button>
      </div>`;
    document.body.appendChild(ui);
    const $a = id => ui.querySelector("#" + id);
    $a("appel-decrocher").onclick = decrocher;
    $a("appel-refuser").onclick = () => { envoyer("refuse"); finir("Appel refusé"); };
    $a("appel-raccrocher").onclick = () => { envoyer(etat.phase === "appelle" ? "annule" : "raccroche"); finir("Appel terminé"); };
    $a("appel-micro").onclick = () => basculerPiste("audio");
    $a("appel-cam").onclick = () => basculerPiste("video");
    $a("appel-tourner").onclick = tournerCamera;
  }
  const el = id => ui.querySelector("#" + id);

  function afficher(phase, texte) {
    etat.phase = phase;
    ui.classList.remove("cache");
    ui.dataset.phase = phase;
    el("appel-nom").textContent = etat.avec ? NOMS[etat.avec]() : "";
    el("appel-etat").textContent = texte || "";
    window.dispatchEvent(new CustomEvent("jarvis-appel", { detail: { phase } }));
  }

  // ------------------------------------------------------------------ signalisation (Home Assistant)
  function envoyer(type, extra = {}) {
    if (!etat.id) return Promise.resolve();
    return HA.declencher("jarvis_appel", Object.assign({ id: etat.id, type, de: MOI, de_nom: Reglages.get("prenom"), vers: etat.avec }, extra))
      .catch(e => { if (type === "sonne") finir(e.message); });
  }

  function recevoir(d) {
    if (d.vers !== MOI || d.de === MOI) return;
    if (d.type === "sonne") {
      if (etat.phase !== "libre") { HA.declencher("jarvis_appel", { id: d.id, type: "occupe", de: MOI, vers: d.de }).catch(() => {}); return; }
      compatible().then(ok => {
        if (!ok) HA.declencher("jarvis_appel", { id: d.id, type: "ancienne", de: MOI, vers: d.de }).catch(() => {});
        else sonneEntrant(d);
      });
      return;
    }
    if (d.id !== etat.id) return;
    if (d.type === "ancienne") return finir(d.de === "telecommande" ? "La télécommande doit être réinstallée pour les appels vidéo" : "L'appli du téléphone doit être réinstallée pour les appels vidéo");
    if (d.type === "annule") return finir("Appel manqué");
    if (d.type === "refuse") return finir("Appel refusé");
    if (d.type === "occupe") return finir("Déjà en appel");
    if (d.type === "raccroche") return finir("Appel terminé");
    if (d.type === "decroche" && etat.role === "appelant") return demarrerConnexion();
    if (d.type === "offre" && etat.role === "appele") return repondreOffre(d.sdp);
    if (d.type === "reponse" && etat.role === "appelant" && etat.pc) {
      etat.pc.setRemoteDescription({ type: "answer", sdp: d.sdp }).catch(e => finir("Connexion impossible : " + e.message));
    }
  }

  // L'appli installée doit être assez récente (permissions caméra/micro côté iPhone)
  async function compatible() {
    const c = await Natif.appel("capacites");
    return Array.isArray(c) && c.includes("appel");
  }

  function sonneEntrant(d) {
    if (etat.phase !== "libre") return;
    etat.id = d.id; etat.avec = d.de; etat.role = "appele";
    afficher("sonne", d.de === "telephone" ? "Appel vidéo…" : "Appel vidéo de la télécommande…");
    sonnerie(true);
    Natif.appel("vibrer");
    etat.minuteur = setTimeout(() => finir("Appel manqué"), 45000);
  }

  // ------------------------------------------------------------------ appeler / décrocher
  async function appeler(qui) {
    if (etat.phase !== "libre") return;
    if (!(await compatible())) { alerte("Réinstalle cette appli (dernière version GitHub) pour avoir les appels vidéo."); return; }
    if (HA.statut !== "connecte") { alerte("Home Assistant n'est pas connecté."); return; }
    etat.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    etat.avec = qui; etat.role = "appelant";
    afficher("appelle", "Appel en cours…");
    if (!(await ouvrirCamera())) return;
    envoyer("sonne");
    if (typeof window.surAppelSortant === "function") window.surAppelSortant(qui);
    etat.minuteur = setTimeout(() => { envoyer("annule"); finir("Pas de réponse"); }, 45000);
  }

  async function decrocher() {
    sonnerie(false); clearTimeout(etat.minuteur);
    afficher("connexion", "Connexion…");
    if (!(await ouvrirCamera())) { envoyer("raccroche"); return; }
    envoyer("decroche");
    etat.minuteur = setTimeout(() => { if (etat.phase !== "en_appel") { envoyer("raccroche"); finir("Connexion impossible. Vous êtes bien sur le même Wi-Fi ?"); } }, 20000);
  }

  async function ouvrirCamera() {
    await Natif.appel("camera", { on: false });   // libère la caméra si le direct tournait
    try {
      etat.local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: { facingMode: etat.arriere ? "environment" : "user", width: { ideal: 640 }, height: { ideal: 480 } } });
      const v = el("appel-local"); v.srcObject = etat.local; v.classList.toggle("miroir", !etat.arriere);
      return true;
    } catch (e) {
      envoyer(etat.role === "appelant" ? "annule" : "raccroche");
      finir("Caméra ou micro refusé : " + (e.message || e.name));
      return false;
    }
  }

  // ------------------------------------------------------------------ WebRTC (d'appareil à appareil, sans serveur)
  function creerConnexion() {
    const pc = new RTCPeerConnection({ iceServers: [] });   // aucun serveur extérieur : uniquement le Wi-Fi de la maison
    etat.local.getTracks().forEach(t => pc.addTrack(t, etat.local));
    pc.ontrack = ev => { const v = el("appel-distant"); if (v.srcObject !== ev.streams[0]) v.srcObject = ev.streams[0]; };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") enAppel();
      if (pc.connectionState === "failed") { envoyer("raccroche"); finir("Connexion perdue"); }
    };
    etat.pc = pc;
    return pc;
  }
  // On attend d'avoir toutes les adresses locales avant d'envoyer (plus simple, et rapide sur un Wi-Fi local)
  function attendreAdresses(pc) {
    return new Promise(ok => {
      if (pc.iceGatheringState === "complete") return ok();
      const fini = () => { if (pc.iceGatheringState === "complete") { pc.removeEventListener("icegatheringstatechange", fini); ok(); } };
      pc.addEventListener("icegatheringstatechange", fini);
      setTimeout(ok, 2500);
    });
  }
  async function demarrerConnexion() {
    clearTimeout(etat.minuteur);
    afficher("connexion", "Connexion…");
    try {
      const pc = creerConnexion();
      await pc.setLocalDescription(await pc.createOffer());
      await attendreAdresses(pc);
      envoyer("offre", { sdp: pc.localDescription.sdp });
      etat.minuteur = setTimeout(() => { if (etat.phase !== "en_appel") { envoyer("raccroche"); finir("Connexion impossible. Vous êtes bien sur le même Wi-Fi ?"); } }, 20000);
    } catch (e) { envoyer("raccroche"); finir("Connexion impossible : " + e.message); }
  }
  async function repondreOffre(sdp) {
    try {
      const pc = creerConnexion();
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await attendreAdresses(pc);
      envoyer("reponse", { sdp: pc.localDescription.sdp });
    } catch (e) { envoyer("raccroche"); finir("Connexion impossible : " + e.message); }
  }
  function enAppel() {
    clearTimeout(etat.minuteur);
    etat.debut = Date.now();
    afficher("en_appel", "00:00");
    clearInterval(etat.chrono);
    etat.chrono = setInterval(() => {
      const s = Math.floor((Date.now() - etat.debut) / 1000);
      el("appel-etat").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    }, 1000);
  }

  // ------------------------------------------------------------------ pendant l'appel
  function basculerPiste(genre) {
    if (!etat.local) return;
    const pistes = genre === "audio" ? etat.local.getAudioTracks() : etat.local.getVideoTracks();
    const actif = !pistes.every(t => !t.enabled);
    pistes.forEach(t => t.enabled = !actif);
    const b = el(genre === "audio" ? "appel-micro" : "appel-cam");
    b.classList.toggle("coupe", actif); b.setAttribute("aria-pressed", String(actif));
    if (genre === "video") el("appel-local").classList.toggle("eteinte", actif);
  }
  async function tournerCamera() {
    if (!etat.local) return;
    etat.arriere = !etat.arriere;
    try {
      const flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: etat.arriere ? "environment" : "user", width: { ideal: 640 }, height: { ideal: 480 } } });
      const nouvelle = flux.getVideoTracks()[0], ancienne = etat.local.getVideoTracks()[0];
      if (etat.pc) { const s = etat.pc.getSenders().find(x => x.track && x.track.kind === "video"); if (s) await s.replaceTrack(nouvelle); }
      if (ancienne) { etat.local.removeTrack(ancienne); ancienne.stop(); }
      etat.local.addTrack(nouvelle);
      el("appel-local").srcObject = etat.local;
      el("appel-local").classList.toggle("miroir", !etat.arriere);
    } catch (e) { etat.arriere = !etat.arriere; }
  }

  function finir(message) {
    sonnerie(false);
    clearTimeout(etat.minuteur); clearInterval(etat.chrono);
    if (etat.pc) { try { etat.pc.close(); } catch (e) {} }
    if (etat.local) etat.local.getTracks().forEach(t => t.stop());
    ["appel-distant", "appel-local"].forEach(id => { const v = el(id); if (v) v.srcObject = null; });
    Object.assign(etat, { id: null, avec: null, role: null, pc: null, local: null, arriere: false });
    ["appel-micro", "appel-cam"].forEach(id => { el(id).classList.remove("coupe"); el(id).setAttribute("aria-pressed", "false"); });
    el("appel-local").classList.remove("eteinte");
    afficher("fin", message || "Appel terminé");
    setTimeout(() => { if (etat.phase === "fin") { etat.phase = "libre"; ui.classList.add("cache"); window.dispatchEvent(new CustomEvent("jarvis-appel", { detail: { phase: "libre" } })); } }, 1800);
  }

  function sonnerie(on) { Natif.appel("alarme", { on, son: "appel" }); }
  function alerte(t) { if (typeof toast === "function") toast(t); }

  // ------------------------------------------------------------------ démarrage
  function initialiser() {
    construire();
    HA.ecouter("jarvis_appel", recevoir);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialiser); else initialiser();

  return { appeler, enCours: () => etat.phase !== "libre" };
})();
