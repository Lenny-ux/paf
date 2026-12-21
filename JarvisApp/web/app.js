// Jarvis — appli du téléphone : parler à la télécommande et au HomePod via Home Assistant
"use strict";
const MOI = "telephone";
const RAPIDES = ["À table ! 🍽️", "Tu peux descendre ?", "J'arrive dans 10 min", "Bonne nuit 🌙", "Il faut sortir le chien 🐶"];
const App = {
  dest: "telecommande", voix: true, reponse: true,
  tc: null,                 // dernier statut reçu de la télécommande
  histo: [], enreg: false,
};

async function demarrer() {
  await Reglages.charger();
  try { App.histo = JSON.parse(localStorage.getItem("jarvis_historique") || "[]"); } catch (e) { App.histo = []; }
  $("#salut").textContent = "Salut " + Reglages.get("prenom");
  $("#rapides").innerHTML = RAPIDES.map(r => `<button class="puce">${echapper(r)}</button>`).join("");
  HA.surStatut.push(s => { if (s === "connecte") ping(); rendreAccueil(); });
  HA.surChange.push(id => { if (!id || id === Reglages.get("homepod")) rendreAccueil(); });
  ecouterEvenements();
  HA.connecter();
  rendreAccueil();
  if (!Reglages.pret()) aller("reglages");
  setInterval(rendreAccueil, 30000);
  setInterval(ping, 120000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (HA.statut !== "connecte") HA.connecter(); else ping(); } });
}

// ====================================================================== navigation
function aller(v) {
  $$(".vue").forEach(e => e.classList.toggle("actif", e.id === "v-" + v));
  if (v === "reglages") remplirReglages();
  if (v === "talkie") rendreTalkie();
  if (v === "camera") ouvrirCamera(); else if (Cam.ouverte) fermerCamera();
}
document.addEventListener("click", ev => { const b = ev.target.closest("[data-vue]"); if (b) aller(b.dataset.vue); });
$("#ouvrir-reglages").addEventListener("click", () => aller("reglages"));

// ====================================================================== accueil
function rendreAccueil() {
  const ok = HA.statut === "connecte";
  const tc = App.tc, el = $("#tc-etat"), bat = $("#tc-batterie");
  if (!ok) { el.textContent = HA.statut === "a_configurer" ? "Configure Home Assistant ⚙️" : "Home Assistant hors ligne"; el.className = "ko"; bat.innerHTML = ""; }
  else if (!tc) { el.textContent = "Pas de nouvelles…"; el.className = ""; bat.innerHTML = ""; }
  else {
    const enLigne = Date.now() - tc.recu < 150000;
    el.textContent = enLigne ? "En ligne · " + ilYa(tc.recu) : "Hors ligne · vue " + ilYa(tc.recu);
    el.className = enLigne ? "ok" : "ko";
    if (tc.batterie >= 0) {
      bat.className = "batterie" + (tc.en_charge ? " charge" : tc.batterie <= 20 ? " faible" : "");
      bat.innerHTML = `${tc.en_charge ? "⚡" : ""}<i><b style="right:${Math.round(100 - tc.batterie) * 0.24 + 1}px"></b></i>${tc.batterie}%`;
    }
  }
  const hp = HA.etat(Reglages.get("homepod"));
  $("#hp-nom").textContent = hp ? HA.nom(hp.entity_id) : "HomePod";
  $("#hp-etat").textContent = hp ? texteEtat(hp) + (hp.attributes.media_title ? " · " + hp.attributes.media_title : "") : "Choisis-le dans les réglages";
  $("#hp-etat").className = hp && hp.state !== "unavailable" ? "ok" : "";
  rendreHistorique();
}
function ajouterHisto(h) {
  h.quand = Date.now(); App.histo.unshift(h); App.histo = App.histo.slice(0, 40);
  try { localStorage.setItem("jarvis_historique", JSON.stringify(App.histo.map(x => Object.assign({}, x, { audio: undefined })))); } catch (e) {}
  rendreHistorique(); if ($("#v-talkie").classList.contains("actif")) rendreTalkie();
}
function ligneHisto(h, i) {
  const ic = { message: "✉️", vocal: "🎙️", sonner: "🔔", reponse: "💬", trouvee: "✅", appel: "📞" }[h.type] || "•";
  const titre = h.recu ? "Télécommande" : "Toi → " + ({ telecommande: "télécommande", homepod: "HomePod", tous: "toute la maison" })[h.vers || "telecommande"];
  return `<div class="histo ${h.recu ? "recu" : ""}"><span class="ic">${ic}</span><div class="corps"><b>${titre}</b><p>${echapper(h.texte)}</p><small>${ilYa(h.quand)}</small></div>
    ${h.audio ? `<button class="ecouter" data-ecouter="${i}">▶ Écouter</button>` : ""}</div>`;
}
function rendreHistorique() {
  $("#historique").innerHTML = App.histo.slice(0, 12).map(ligneHisto).join("") || `<div class="vide">Rien pour l'instant.</div>`;
}
document.addEventListener("click", ev => {
  const b = ev.target.closest("[data-ecouter]"); if (!b) return;
  const h = App.histo[Number(b.dataset.ecouter)]; if (h && h.audio) Natif.appel("jouer", { audio: h.audio });
});

// ====================================================================== évènements reçus
function ecouterEvenements() {
  HA.ecouter("jarvis_statut", d => {
    if (d.appareil !== "telecommande") return;
    App.tc = { batterie: d.batterie, en_charge: d.en_charge, recu: Date.now() }; rendreAccueil();
  });
  HA.ecouter("jarvis_reponse", d => {
    if (d.vers && d.vers !== MOI) return;
    const trouvee = /trouvée/i.test(d.texte || "");
    if (trouvee) fermerSonnerie();
    ajouterHisto({ type: trouvee ? "trouvee" : "reponse", recu: true, texte: d.texte });
    signaler("Télécommande", d.texte);
  });
  HA.ecouter("jarvis_camera_pret", d => {
    if (d.vers && d.vers !== MOI) return;
    if (!Cam.ouverte) return;
    clearTimeout(Cam.attente);
    if (d.coupe) return camEtat("La télécommande a coupé la caméra.");
    if (d.erreur) return camEtat(d.erreur);
    Cam.arriere = !!d.arriere;
    $("#cam-tourner").textContent = Cam.arriere ? "🔄 Caméra avant" : "🔄 Caméra arrière";
    camEtat("Réception de l'image…");
    const img = $("#cam-image");
    img.onload = () => { $("#cam-voile").classList.add("cache"); $("#cam-direct").classList.remove("cache"); };
    img.onerror = () => camEtat("Image impossible à recevoir. Ton téléphone est bien sur le même Wi-Fi ?");
    img.src = d.url + "&t=" + Date.now();
  });
  HA.ecouter("jarvis_vocal", d => {
    if (d.vers !== MOI || !d.audio) return;
    ajouterHisto({ type: "vocal", recu: true, texte: `Message vocal (${d.duree || "?"} s)`, audio: d.audio });
    if (document.hidden) signaler("Télécommande", "🎙️ Nouveau message vocal");
    else { Natif.appel("jouer", { audio: d.audio }); toast("🎙️ Message vocal de la télécommande"); }
  });
}
function signaler(titre, texte) {
  Natif.appel("vibrer");
  if (document.hidden) Natif.appel("notifier", { titre, texte });
  else toast(`${titre} : ${texte}`);
}
function ping() { if (HA.statut === "connecte") HA.declencher("jarvis_ping", { de: MOI, vers: "telecommande" }).catch(() => {}); }

// ====================================================================== message
$$("#destinations button").forEach(b => b.addEventListener("click", () => {
  App.dest = b.dataset.dest;
  $$("#destinations button").forEach(x => { x.classList.toggle("choisi", x === b); x.setAttribute("aria-checked", x === b); });
}));
$("#rapides").addEventListener("click", ev => { const p = ev.target.closest(".puce"); if (p) $("#msg-texte").value = p.textContent; });
[["#opt-voix", "voix"], ["#opt-reponse", "reponse"]].forEach(([s, k]) => $(s).addEventListener("click", () => {
  App[k] = !App[k]; $(s).classList.toggle("on", App[k]); $(s).setAttribute("aria-checked", App[k]);
}));
$("#envoyer").addEventListener("click", async () => {
  const texte = $("#msg-texte").value.trim();
  if (!texte) { toast("Écris un message d'abord"); return; }
  const b = $("#envoyer"); b.disabled = true;
  try {
    if (App.dest === "telecommande" || App.dest === "tous")
      await HA.declencher("jarvis_message", { de: MOI, de_nom: Reglages.get("prenom"), vers: "telecommande", texte, parler: App.voix, reponse: App.reponse, heure: Date.now() });
    if (App.dest === "homepod" || App.dest === "tous") await direHomePod(texte);
    ajouterHisto({ type: "message", vers: App.dest, texte });
    $("#msg-texte").value = ""; toast("Envoyé ✓"); aller("accueil");
  } catch (e) { toast(e.message); }
  b.disabled = false;
});
async function direHomePod(texte) {
  const hp = Reglages.get("homepod");
  if (!hp) throw new Error("Choisis ton HomePod dans les réglages.");
  let tts = Reglages.get("tts_entite");
  if (!tts) tts = Object.keys(HA.etats).find(id => id.startsWith("tts."));
  if (!tts) throw new Error("Aucune voix (tts.) trouvée dans Home Assistant.");
  await HA.service("tts", "speak", { entity_id: tts, media_player_entity_id: hp, message: texte, cache: false });
}

// ====================================================================== faire sonner
$("#faire-sonner").addEventListener("click", async () => {
  try {
    await HA.declencher("jarvis_sonner", { de: MOI, de_nom: Reglages.get("prenom"), vers: "telecommande", heure: Date.now() });
    ajouterHisto({ type: "sonner", vers: "telecommande", texte: "Faire sonner la télécommande" });
    $("#sonne").classList.remove("cache");
    clearTimeout(App.finSonne); App.finSonne = setTimeout(fermerSonnerie, 60000);
  } catch (e) { toast(e.message); }
});
$("#arreter-sonner").addEventListener("click", () => {
  HA.declencher("jarvis_sonner", { de: MOI, vers: "telecommande", stop: true }).catch(() => {});
  fermerSonnerie();
});
function fermerSonnerie() { clearTimeout(App.finSonne); $("#sonne").classList.add("cache"); }

// ====================================================================== talkie
function rendreTalkie() {
  const vocaux = App.histo.filter(h => h.type === "vocal").slice(0, 5);
  $("#talkie-fil").innerHTML = vocaux.map(h => ligneHisto(h, App.histo.indexOf(h))).join("") || `<div class="vide">Aucun message vocal pour l'instant.</div>`;
}
const parler = $("#talkie-parler");
parler.addEventListener("pointerdown", async ev => {
  ev.preventDefault();
  const r = await Natif.appel("enreg_debut", { format: "m4a" });
  if (r && r.erreur) { toast(r.erreur); return; }
  App.enreg = true; App.debut = Date.now();
  $("#talkie-cercle").classList.add("enreg"); $("#talkie-aide").textContent = "Je t'écoute… relâche pour envoyer";
});
async function finParler() {
  if (!App.enreg) return;
  App.enreg = false; $("#talkie-cercle").classList.remove("enreg"); $("#talkie-aide").textContent = "Reste appuyé pour parler";
  const r = await Natif.appel("enreg_fin");
  if (!r || r.erreur) { toast(r ? r.erreur : "Rien enregistré"); return; }
  const duree = Math.round((Date.now() - App.debut) / 1000);
  if (Date.now() - App.debut < 600) { toast("Reste appuyé plus longtemps"); return; }
  try {
    await HA.declencher("jarvis_vocal", { de: MOI, de_nom: Reglages.get("prenom"), vers: "telecommande", audio: r.audio, mime: r.mime, duree, heure: Date.now() });
    ajouterHisto({ type: "vocal", vers: "telecommande", texte: `Message vocal (${duree} s)`, audio: r.audio });
    toast("Envoyé ✓");
  } catch (e) { toast(e.message); }
}
["pointerup", "pointercancel", "pointerleave"].forEach(t => parler.addEventListener(t, finParler));

// ====================================================================== caméra de la télécommande
const Cam = { ouverte: false, arriere: false, attente: null };
function camEtat(t) {
  $("#cam-etat").textContent = t;
  $("#cam-voile").classList.remove("cache"); $("#cam-direct").classList.add("cache");
}
function demanderCamera() {
  $("#cam-image").removeAttribute("src");
  camEtat("Connexion à la télécommande…");
  clearTimeout(Cam.attente);
  Cam.attente = setTimeout(() => camEtat("La télécommande ne répond pas. Elle est allumée, avec Jarvis OS ouvert ?"), 12000);
  HA.declencher("jarvis_camera", { de: MOI, de_nom: Reglages.get("prenom"), vers: "telecommande", arriere: Cam.arriere })
    .catch(e => { clearTimeout(Cam.attente); camEtat(e.message); });
}
function ouvrirCamera() { Cam.ouverte = true; demanderCamera(); }
function fermerCamera() {
  Cam.ouverte = false; clearTimeout(Cam.attente);
  $("#cam-image").removeAttribute("src");
  if (HA.statut === "connecte") HA.declencher("jarvis_camera", { de: MOI, vers: "telecommande", stop: true }).catch(() => {});
}
$("#cam-tourner").addEventListener("click", () => { Cam.arriere = !Cam.arriere; demanderCamera(); });
$("#cam-relancer").addEventListener("click", demanderCamera);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && Cam.ouverte) fermerCamera();
  else if (!document.hidden && $("#v-camera").classList.contains("actif") && !Cam.ouverte) ouvrirCamera();
});

// ====================================================================== réglages
function remplirReglages() {
  ["ha_url", "ha_token", "prenom", "depot"].forEach(k => $("#r-" + k).value = Reglages.get(k) || "");
  $("#r-maj-etat").textContent = ""; afficherVersion($("#r-version"));
  const lecteurs = Object.keys(HA.etats).filter(x => x.startsWith("media_player."));
  $("#r-homepod").innerHTML = `<option value="">— Aucun —</option>` + lecteurs.map(x => `<option value="${echapper(x)}">${echapper(HA.nom(x))}</option>`).join("");
  $("#r-homepod").value = Reglages.get("homepod") || "";
  const voix = Object.keys(HA.etats).filter(x => x.startsWith("tts."));
  $("#r-tts_entite").innerHTML = `<option value="">Automatique</option>` + voix.map(x => `<option value="${echapper(x)}">${echapper(HA.nom(x))}</option>`).join("");
  $("#r-tts_entite").value = Reglages.get("tts_entite") || "";
  $("#r-statut").textContent = { connecte: "✓ Connecté à Home Assistant", refuse: "✗ Jeton refusé", a_configurer: "Remplis l'adresse et le jeton, puis Enregistrer.", connexion: "Connexion…" }[HA.statut] || "✗ Home Assistant injoignable";
}
$("#r-enregistrer").addEventListener("click", async () => {
  const maj = {}; ["ha_url", "ha_token", "prenom", "homepod", "tts_entite", "depot"].forEach(k => maj[k] = $("#r-" + k).value.trim());
  const reco = maj.ha_url !== Reglages.get("ha_url") || maj.ha_token !== Reglages.get("ha_token");
  await Reglages.enregistrer(maj);
  $("#salut").textContent = "Salut " + Reglages.get("prenom");
  if (reco || HA.statut !== "connecte") HA.connecter();
  toast("Enregistré ✓"); aller("accueil"); rendreAccueil();
});
HA.surStatut.push(s => { if (s === "connecte" && $("#v-reglages").classList.contains("actif") && !$("#r-homepod").value) remplirReglages(); });

$("#r-maj").addEventListener("click", async () => {
  await Reglages.enregistrer({ depot: $("#r-depot").value.trim() });
  verifierMaj($("#r-maj-etat"));
});
window.peutRecharger = () => $("#v-accueil").classList.contains("actif") && !Cam.ouverte && !App.enreg && !Appel.enCours();
$("#lancer-appel").addEventListener("click", () => { if (Cam.ouverte) aller("accueil"); Appel.appeler("telecommande"); });
window.addEventListener("jarvis-appel", ev => {
  if (["sonne", "appelle"].includes(ev.detail.phase) && Cam.ouverte) aller("accueil");
  if (ev.detail.phase === "libre") ajouterHisto({ type: "appel", vers: "telecommande", texte: "Appel vidéo" });
});

function toast(t) {
  const e = $("#toast"); e.textContent = t; e.classList.add("visible");
  clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove("visible"), 3000);
}
demarrer();
