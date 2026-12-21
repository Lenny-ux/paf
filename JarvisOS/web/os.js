// Jarvis OS — la télécommande (iPhone en accès guidé)
"use strict";
const MOI = "telecommande";
const Etat = {
  ecran: "accueil", piece: null, batterie: { niveau: -1, en_charge: false },
  notifs: [], alerte20: false, alerte10: false, derniereActivite: Date.now(),
  fil: [], dernierVocal: null, vocalDe: "telephone", enregistrement: false, jarvisEcoute: false,
};
const PIECES_ICONES = {};

// ====================================================================== démarrage
async function demarrer() {
  await Reglages.charger();
  $$("[data-prenom]").forEach(e => e.textContent = Reglages.get("prenom").toUpperCase());
  Etat.batterie = await Natif.appel("batterie") || Etat.batterie;
  avancer(25, "Connexion à la maison…");

  HA.surStatut.push((s, detail) => {
    if (s === "connecte") avancer(100, "Prêt");
    if (s === "refuse" || s === "erreur") toast(detail);
    rendreEtatHA();
  });
  HA.surChange.push(id => planifierRendu(id));
  ecouterEvenements();
  HA.connecter();

  const debut = Date.now();
  const attendre = setInterval(() => {
    const t = Date.now() - debut;
    if (HA.statut !== "connecte") avancer(Math.min(90, 25 + t / 100), HA.statut === "a_configurer" ? "À configurer" : "Connexion à la maison…");
    if ((HA.statut === "connecte" && t > 2200) || t > 8000 || HA.statut === "a_configurer") {
      clearInterval(attendre);
      $("#demarrage").classList.add("part");
      $("#coque").classList.remove("cache");
      setTimeout(() => $("#demarrage").classList.add("cache"), 700);
      aller("accueil");
      if (!Reglages.pret()) ouvrirReglages();
      else if (HA.statut !== "connecte") toast("Home Assistant ne répond pas encore…");
    }
  }, 200);

  setInterval(horloges, 1000); horloges();
  setInterval(surveillerVeille, 5000);
  setInterval(envoyerStatut, 60000);
  Natif.sur("batterie", b => { Etat.batterie = b; verifierBatterie(); envoyerStatut(); });
  verifierBatterie();
}

function avancer(p, texte) { $("#demarrage-barre").style.width = p + "%"; $("#demarrage-texte").textContent = texte; }

// ====================================================================== navigation + rendu
function aller(ecran) {
  Etat.ecran = ecran;
  $$(".ecran").forEach(e => e.classList.toggle("actif", e.id === "ecran-" + ecran));
  $$(".dock button").forEach(b => b.classList.toggle("actif", b.dataset.aller === ecran));
  rendre();
}
$$(".dock button").forEach(b => b.addEventListener("click", () => aller(b.dataset.aller)));

let renduPrevu = null;
function planifierRendu(id) {
  if (Etat.ecran === "jarvis" && id) return;   // ne pas tout redessiner pendant une conversation
  clearTimeout(renduPrevu); renduPrevu = setTimeout(rendre, 250);
}
function rendre() {
  if (Etat.ecran === "accueil") rendreAccueil();
  if (Etat.ecran === "jarvis") rendreJarvis();
  if (Etat.ecran === "maison") rendreMaison();
  if (Etat.ecran === "musique") rendreMusique();
}
function horloges() {
  $$("[data-heure]").forEach(e => e.textContent = heure());
  $$("[data-date]").forEach(e => e.textContent = dateLongue());
  const m = meteo(); $$("[data-meteo]").forEach(e => e.textContent = m ? `${m.temp}° · ${m.texte}` : "");
  const h = $("#accueil-heure"); if (h) h.textContent = heure();
}

// ====================================================================== accueil
function meteo() {
  const e = Object.values(HA.etats).find(x => x.entity_id.startsWith("weather."));
  if (!e) return null;
  const tr = { sunny: "ensoleillé", "clear-night": "nuit claire", cloudy: "nuageux", partlycloudy: "éclaircies", rainy: "pluie", pouring: "averses",
    lightning: "orage", "lightning-rainy": "orage", fog: "brouillard", windy: "venteux", snowy: "neige" };
  return { temp: Math.round(e.attributes.temperature ?? 0), texte: tr[e.state] || e.state };
}
function entitesPiece(motCle) {
  const cle = sansAccents(motCle);
  const z = Object.keys(HA.zones || {}).find(id => sansAccents((HA.nomsZones || {})[id]).includes(cle) || sansAccents(id).includes(cle));
  let ids = z ? HA.zones[z] : Object.keys(HA.etats).filter(id => sansAccents(id + " " + HA.nom(id)).includes(cle));
  return ids.filter(id => HA.etats[id] && DOMAINES_PILOTABLES.includes(id.split(".")[0]) && !/^(scene|script)\./.test(id));
}
function tuile(id) {
  const e = HA.etat(id), d = id.split(".")[0], on = e && ALLUME.has(e.state);
  return `<button class="tuile ${on ? "on" : ""}" data-basculer="${echapper(id)}">${icone(d)}<span><b>${echapper(HA.nom(id))}</b><small>${echapper(texteEtat(e))}</small></span></button>`;
}
function rendreAccueil() {
  const m = meteo(), allumes = Object.values(HA.etats).filter(e => /^light\./.test(e.entity_id) && e.state === "on").length;
  const lecteur = HA.etat(Reglages.get("lecteur_musique"));
  const piece = Reglages.get("piece_favorite") || "chambre";
  const ids = entitesPiece(piece).slice(0, 6);
  const nonLues = Etat.notifs.filter(n => !n.lue).length;
  const h = new Date().getHours(), salut = h < 5 ? "Bonne nuit" : h < 18 ? "Bonjour" : "Bonsoir";
  $("#ecran-accueil").innerHTML = `
    <button class="cloche" id="ouvrir-notifs" aria-label="Notifications">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#F3EEF8" stroke-width="1.8" stroke-linecap="round"><path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2ZM18 16V11a6 6 0 0 0-12 0v5l-2 2h16Z"/></svg>
      ${nonLues ? `<span class="pastille">${nonLues}</span>` : ""}</button>
    <div class="tete">
      <div><div class="grosse-heure" id="accueil-heure">${heure()}</div><div class="date">${dateLongue()}</div></div>
      ${m ? `<div class="meteo"><b>${m.temp}°</b><small>${echapper(m.texte)}</small></div>` : ""}
    </div>
    <h1 class="salut">${salut} ${echapper(Reglages.get("prenom"))}</h1>
    <button class="carte-jarvis" data-aller-vers="jarvis">
      <div class="orbe" style="--t:64px"><div class="coeur"></div></div>
      <div style="flex:1"><div class="nom">JARVIS</div><div class="phrase">« Que puis-je faire pour toi ? »</div></div>
      <svg aria-hidden="true" width="40" height="40" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#F3EEF8"/><path d="M12 7a2 2 0 0 1 2 2v3a2 2 0 0 1-4 0V9a2 2 0 0 1 2-2Zm-4 5h1.3a2.7 2.7 0 0 0 5.4 0H16a4 4 0 0 1-3.3 3.9V17h-1.4v-1.1A4 4 0 0 1 8 12Z" fill="#2A1030"/></svg>
    </button>
    <button class="carte-appel" id="appeler-telephone"><span aria-hidden="true">📞</span><span><b>Appeler ${echapper(Reglages.get("prenom"))}</b><small>Appel vidéo sur son téléphone</small></span></button>
    <div class="duo">
      <button class="carte-raccourci bleu" data-aller-vers="maison">${icone("autre", 30).replace("currentColor", "#18BCF2").replace("currentColor", "#18BCF2")}
        <span><b>Maison</b><small>${allumes} lumière${allumes > 1 ? "s" : ""} allumée${allumes > 1 ? "s" : ""}</small></span></button>
      <button class="carte-raccourci" data-aller-vers="musique"><span style="color:#EE8CD6">${icone("media_player", 30)}</span>
        <span><b>Musique</b><small>${lecteur ? echapper(texteEtat(lecteur)) + " · " + echapper(HA.nom(lecteur.entity_id)) : "Choisis une enceinte"}</small></span></button>
    </div>
    <h2 class="titre-section">Ma ${echapper(piece)}</h2>
    ${ids.length ? `<div class="tuiles">${ids.map(tuile).join("")}</div>` : `<div class="vide">${HA.statut === "connecte" ? "Aucun appareil trouvé pour cette pièce." : "Connexion à Home Assistant…"}</div>`}`;
  $("#appeler-telephone").onclick = () => Appel.appeler("telephone");
  const heureEl = $("#accueil-heure");
  appuiLong(heureEl, 3000, ouvrirReglages);
}

// ====================================================================== jarvis
function rendreJarvis() {
  const el = $("#ecran-jarvis");
  if (!el.dataset.pret) {
    el.dataset.pret = "1";
    el.innerHTML = `
      <div class="jarvis-tete"><h1>JARVIS</h1><button class="rond" id="jarvis-oublier" aria-label="Nouvelle conversation">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#A49CB4" stroke-width="2.2" stroke-linecap="round"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/></svg></button></div>
      <div class="orbe" id="jarvis-orbe" style="--t:180px"><div class="halo"></div><div class="coeur"></div><div class="reflet"></div></div>
      <p class="jarvis-statut" id="jarvis-statut">À ton service</p>
      <div class="fil" id="fil"></div>
      <div class="puces" id="puces">${["Éteins tout dans ma chambre", "Il fait combien dehors ?", "Mets de la musique", "Ferme les volets"].map(s => `<button class="puce">${s}</button>`).join("")}</div>
      <form class="saisie" id="jarvis-form" autocomplete="off">
        <label class="etiquette-cachee" for="jarvis-msg">Demande à Jarvis</label>
        <input class="champ" id="jarvis-msg" placeholder="Demande à Jarvis…" enterkeyhint="send">
        <button type="button" class="micro" id="jarvis-micro" aria-label="Parler à Jarvis"><svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="#2A1030"><path d="M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3Zm-7 9h2a5 5 0 0 0 10 0h2a7 7 0 0 1-6 6.9V21h3v2H8v-2h3v-3.1A7 7 0 0 1 5 11Z"/></svg></button>
      </form>`;
    $("#jarvis-form").addEventListener("submit", ev => { ev.preventDefault(); const v = $("#jarvis-msg").value.trim(); $("#jarvis-msg").value = ""; $("#jarvis-msg").blur(); if (v) demander(v); });
    $$("#puces .puce").forEach(p => p.addEventListener("click", () => demander(p.textContent)));
    $("#jarvis-oublier").addEventListener("click", () => { Gemini.historique = []; Etat.fil = []; dessinerFil(); });
    $("#jarvis-micro").addEventListener("click", basculerMicroJarvis);
  }
  dessinerFil();
}
function dessinerFil() {
  const f = $("#fil"); if (!f) return;
  f.innerHTML = Etat.fil.slice(-4).map(m => m.moi ? `<div class="bulle-moi">${echapper(m.texte)}</div>`
    : `<div class="bulle-jarvis ${m.erreur ? "erreur" : ""}">${echapper(m.texte)}</div>`).join("");
  $("#puces").classList.toggle("cache", Etat.fil.length > 2);
}
function statutJarvis(t, classe) {
  const ecran = $("#ecran-jarvis");
  ecran.classList.remove("reflechit", "parle", "ecoute"); if (classe) ecran.classList.add(classe);
  $("#jarvis-statut").textContent = t;
}
async function demander(texte) {
  activite();
  Etat.fil.push({ moi: true, texte }); dessinerFil();
  statutJarvis("Je réfléchis…", "reflechit");
  try {
    const r = await Gemini.discuter(texte);
    Etat.fil.push({ texte: r }); dessinerFil();
    statutJarvis("À ton service", "parle"); Natif.appel("parler", { texte: r });
    setTimeout(() => $("#ecran-jarvis").classList.remove("parle"), Math.min(8000, 400 + r.length * 55));
  } catch (e) {
    Etat.fil.push({ texte: e.message, erreur: true }); dessinerFil(); statutJarvis("Petit souci");
  }
}
async function basculerMicroJarvis() {
  activite();
  const b = $("#jarvis-micro");
  if (!Etat.jarvisEcoute) {
    const r = await Natif.appel("enreg_debut", { format: "wav" });
    if (r && r.erreur) { toast(r.erreur); return; }
    Etat.jarvisEcoute = true; b.classList.add("ecoute"); statutJarvis("Je t'écoute… (touche pour finir)", "ecoute");
    Etat.minuteurMicro = setTimeout(() => Etat.jarvisEcoute && basculerMicroJarvis(), 12000);
  } else {
    clearTimeout(Etat.minuteurMicro);
    Etat.jarvisEcoute = false; b.classList.remove("ecoute");
    const r = await Natif.appel("enreg_fin");
    if (!r || r.erreur) { statutJarvis(r ? r.erreur : "Rien entendu"); return; }
    statutJarvis("Je réfléchis…", "reflechit");
    try {
      const texte = await Gemini.transcrire(r.audio, r.mime);
      if (!texte) { statutJarvis("Je n'ai rien entendu"); return; }
      demander(texte);
    } catch (e) { statutJarvis(e.message); }
  }
}

// ====================================================================== maison
function rendreMaison() {
  const zones = Object.entries(HA.zones || {}).map(([id, ids]) => ({ id, nom: (HA.nomsZones || {})[id] || id,
    ids: ids.filter(x => HA.etats[x] && DOMAINES_PILOTABLES.includes(x.split(".")[0]) && !/^(scene|script)\./.test(x)) })).filter(z => z.ids.length);
  if (!zones.length) {
    const tous = Object.keys(HA.etats).filter(x => DOMAINES_PILOTABLES.includes(x.split(".")[0]) && !/^(scene|script)\./.test(x));
    zones.push({ id: "_tout", nom: "Tout", ids: tous });
  }
  if (!Etat.piece || !zones.find(z => z.id === Etat.piece)) {
    const fav = sansAccents(Reglages.get("piece_favorite"));
    Etat.piece = (zones.find(z => sansAccents(z.nom).includes(fav)) || zones[0]).id;
  }
  const z = zones.find(x => x.id === Etat.piece);
  const scenes = Object.keys(HA.etats).filter(x => /^scene\./.test(x)).slice(0, 6);
  const ok = HA.statut === "connecte";
  $("#ecran-maison").innerHTML = `
    <div class="maison-tete"><h1>Maison</h1><span class="etat-ha ${ok ? "" : "ko"}"><i></i>${ok ? "Home Assistant" : "Hors ligne"}</span></div>
    <div class="onglets" role="tablist">${zones.map(x => `<button role="tab" aria-selected="${x.id === Etat.piece}" class="onglet ${x.id === Etat.piece ? "actif" : ""}" data-piece="${echapper(x.id)}">${echapper(x.nom)}</button>`).join("")}</div>
    <div class="grille">${z.ids.map(appareil).join("") || `<div class="vide" style="grid-column:1/-1">Rien à piloter ici.</div>`}</div>
    ${scenes.length ? `<h2 class="titre-section">Scènes</h2><div class="scenes">${scenes.map(s => `<button data-basculer="${echapper(s)}">${icone("scene", 18)}${echapper(HA.nom(s))}</button>`).join("")}</div>` : ""}`;
}
function appareil(id) {
  const e = HA.etat(id), d = id.split(".")[0], a = e.attributes, on = ALLUME.has(e.state);
  const nom = echapper(HA.nom(id)), etat = echapper(texteEtat(e));
  if (d === "light") {
    const reglable = (a.supported_color_modes || []).some(m => m !== "onoff") || a.brightness != null;
    const p = on && a.brightness ? Math.round(a.brightness / 2.55) : 0;
    return `<div class="appareil large ${on ? "on" : ""}"><div class="ligne">${icone("light", 28)}<span style="flex:1"><b>${nom}</b><br><small>${etat}</small></span>
      <button class="interrupteur ${on ? "on" : ""}" role="switch" aria-checked="${on}" aria-label="${nom}" data-basculer="${echapper(id)}"></button></div>
      ${reglable ? `<input type="range" min="1" max="100" value="${p || 50}" style="--p:${p}%" aria-label="Luminosité de ${nom}" data-luminosite="${echapper(id)}">` : ""}</div>`;
  }
  if (d === "cover") return `<div class="appareil">${icone("cover", 26)}<b>${nom}</b><small>${etat}</small>
      <div class="boutons3"><button aria-label="Ouvrir ${nom}" data-service="cover.open_cover" data-id="${echapper(id)}">▲</button>
      <button aria-label="Arrêter ${nom}" data-service="cover.stop_cover" data-id="${echapper(id)}">■</button>
      <button aria-label="Fermer ${nom}" data-service="cover.close_cover" data-id="${echapper(id)}">▼</button></div></div>`;
  if (d === "climate") return `<div class="appareil ${e.state !== "off" ? "clim-on" : ""}"><button style="text-align:left;color:inherit" data-basculer="${echapper(id)}">${icone("climate", 26)}<br><b>${nom}</b><br><small>${etat}</small></button>
      <div class="temp"><button aria-label="Baisser" data-temp="${echapper(id)}" data-pas="-1">−</button><span>${a.temperature ?? "–"}°</span><button aria-label="Monter" data-temp="${echapper(id)}" data-pas="1">+</button></div></div>`;
  return `<button class="appareil ${on ? "on" : ""}" data-basculer="${echapper(id)}">${icone(d, 26)}<b>${nom}</b><small>${etat}</small></button>`;
}

// ====================================================================== musique
function rendreMusique() {
  const id = Reglages.get("lecteur_musique"), e = HA.etat(id);
  const lecteurs = Object.keys(HA.etats).filter(x => /^media_player\./.test(x));
  if (!e) {
    $("#ecran-musique").innerHTML = `<div class="maison-tete"><h1>Musique</h1></div>
      <h2 class="titre-section">Choisis ton enceinte</h2>
      <div class="tuiles">${lecteurs.map(x => `<button class="tuile" data-lecteur="${echapper(x)}">${icone("media_player")}<span><b>${echapper(HA.nom(x))}</b><small>${echapper(texteEtat(HA.etat(x)))}</small></span></button>`).join("") || `<div class="vide">Aucune enceinte trouvée.</div>`}</div>`;
    return;
  }
  const a = e.attributes, joue = e.state === "playing";
  const image = a.entity_picture ? (a.entity_picture.startsWith("http") ? a.entity_picture : Reglages.get("ha_url").replace(/\/+$/, "") + a.entity_picture) : "";
  $("#ecran-musique").innerHTML = `
    <div class="maison-tete"><h1>Musique</h1><button class="bouton" data-changer-lecteur style="height:44px;border-radius:22px">${echapper(HA.nom(id))} ▾</button></div>
    <div class="pochette" style="${image ? `background-image:url('${echapper(image)}')` : ""}" role="img" aria-label="Pochette"></div>
    <div class="morceau"><b>${echapper(a.media_title || (joue ? "En lecture" : "Rien en cours"))}</b><span>${echapper(a.media_artist || a.media_album_name || "")}</span></div>
    <div class="commandes">
      <button class="petit" aria-label="Précédent" data-service="media_player.media_previous_track" data-id="${echapper(id)}"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#F3EEF8"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg></button>
      <button class="lecture" aria-label="${joue ? "Pause" : "Lecture"}" data-service="media_player.media_play_pause" data-id="${echapper(id)}">${joue
        ? '<svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#2A1030"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'
        : '<svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="#2A1030"><path d="M7 4v16l13-8z"/></svg>'}</button>
      <button class="petit" aria-label="Suivant" data-service="media_player.media_next_track" data-id="${echapper(id)}"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="#F3EEF8"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg></button>
    </div>
    <input type="range" min="0" max="100" value="${Math.round((a.volume_level ?? 0.4) * 100)}" style="--p:${Math.round((a.volume_level ?? 0.4) * 100)}%" aria-label="Volume" data-volume="${echapper(id)}">
    <form class="recherche-musique" id="musique-form" autocomplete="off">
      <label class="etiquette-cachee" for="musique-q">Que veux-tu écouter ?</label>
      <input class="champ" id="musique-q" placeholder="Que veux-tu écouter ?" enterkeyhint="search">
      <button class="bouton principal">Jouer</button>
    </form>`;
  $("#musique-form").addEventListener("submit", async ev => {
    ev.preventDefault(); const q = $("#musique-q").value.trim(); if (!q) return; $("#musique-q").blur();
    try { await HA.service("music_assistant", "play_media", { entity_id: id, media_id: q, media_type: "track", enqueue: "replace", radio_mode: true }); toast("C'est parti 🎵"); }
    catch (e) { toast(e.message); }
  });
}

// ====================================================================== clics (délégués)
document.addEventListener("click", async ev => {
  const c = ev.target.closest("[data-basculer],[data-service],[data-temp],[data-aller-vers],[data-piece],[data-lecteur],[data-changer-lecteur],#ouvrir-notifs");
  if (!c) return;
  activite();
  try {
    if (c.dataset.basculer) { c.classList.toggle("on"); await HA.basculer(c.dataset.basculer); }
    else if (c.dataset.service) { const [d, s] = c.dataset.service.split("."); await HA.service(d, s, { entity_id: c.dataset.id }); }
    else if (c.dataset.temp) { const e = HA.etat(c.dataset.temp); await HA.service("climate", "set_temperature", { entity_id: c.dataset.temp, temperature: (e.attributes.temperature || 22) + Number(c.dataset.pas) }); }
    else if (c.dataset.allerVers) aller(c.dataset.allerVers);
    else if (c.dataset.piece) { Etat.piece = c.dataset.piece; rendreMaison(); }
    else if (c.dataset.lecteur) { await Reglages.enregistrer({ lecteur_musique: c.dataset.lecteur }); rendreMusique(); }
    else if (c.hasAttribute("data-changer-lecteur")) { await Reglages.enregistrer({ lecteur_musique: "" }); rendreMusique(); }
    else if (c.id === "ouvrir-notifs") ouvrirNotifs();
  } catch (e) { toast(e.message); }
});
document.addEventListener("input", ev => {
  const r = ev.target; if (r.type !== "range") return;
  r.style.setProperty("--p", r.value + "%");
});
document.addEventListener("change", async ev => {
  const r = ev.target;
  try {
    if (r.dataset.luminosite) await HA.service("light", "turn_on", { entity_id: r.dataset.luminosite, brightness_pct: Number(r.value) });
    if (r.dataset.volume) await HA.service("media_player", "volume_set", { entity_id: r.dataset.volume, volume_level: Number(r.value) / 100 });
  } catch (e) { toast(e.message); }
});

// ====================================================================== veille + charge
function activite() {
  Etat.derniereActivite = Date.now();
  if (!$("#veille").classList.contains("cache") || !$("#charge").classList.contains("cache")) {
    $("#veille").classList.add("cache"); $("#charge").classList.add("cache"); Natif.appel("luminosite", { valeur: 0.8 });
  }
}
["pointerdown", "keydown"].forEach(t => document.addEventListener(t, ev => {
  const endormi = !$("#veille").classList.contains("cache") || !$("#charge").classList.contains("cache");
  if (endormi && t === "pointerdown") { ev.preventDefault(); ev.stopPropagation(); }
  activite();
}, true));
window.peutRecharger = () => {
  const dort = !$("#veille").classList.contains("cache") || !$("#charge").classList.contains("cache");
  const occupe = !$("#sonnerie").classList.contains("cache") || !$("#talkie").classList.contains("cache") ||
    !$("#reglages").classList.contains("cache") || !$("#repondre").classList.contains("cache") || Etat.camera || Etat.enregistrement ||
    (typeof Appel !== "undefined" && Appel.enCours());
  return !occupe && (dort || Date.now() - Etat.derniereActivite > 60000);
};
function surveillerVeille() {
  if (window.__majEnAttente && window.peutRecharger()) { window.__majEnAttente = false; Natif.appel("recharger"); return; }
  const min = Number(Reglages.get("veille_minutes")) || 0;
  if (!min || Etat.enregistrement || !$("#sonnerie").classList.contains("cache") || (typeof Appel !== "undefined" && Appel.enCours())) return;
  if (Date.now() - Etat.derniereActivite < min * 60000) return;
  if (!$("#veille").classList.contains("cache") || !$("#charge").classList.contains("cache")) { rendreCharge(); return; }
  if (Etat.batterie.en_charge) { rendreCharge(); $("#charge").classList.remove("cache"); }
  else { $("#veille").classList.remove("cache"); Natif.appel("luminosite", { valeur: 0.15 }); }
  $("#reglages").classList.add("cache"); $("#notifs").classList.add("cache");
}
function rendreCharge() {
  const n = Etat.batterie.niveau;
  $("#charge-niveau").textContent = n < 0 ? "–" : n + " %";
  $("#anneau-niveau").setAttribute("stroke-dasharray", `${(Math.max(0, n) / 100) * 722.6} 723`);
  $("#charge-texte").textContent = Etat.batterie.en_charge ? (n >= 100 ? "Chargée" : "En charge") : "Sur batterie";
}

// ====================================================================== batterie
function verifierBatterie() {
  const { niveau, en_charge } = Etat.batterie;
  if (en_charge) {
    Etat.alerte20 = Etat.alerte10 = false;
    Etat.notifs = Etat.notifs.filter(n => n.type !== "batterie"); $$("#bannieres .notif.batterie").forEach(b => b.remove());
    if (!$("#veille").classList.contains("cache")) { $("#veille").classList.add("cache"); rendreCharge(); $("#charge").classList.remove("cache"); }
    return;
  }
  if (niveau < 0) return;
  if (niveau <= 10 && !Etat.alerte10) { Etat.alerte10 = Etat.alerte20 = true; alerteBatterie(niveau, true); }
  else if (niveau <= 20 && !Etat.alerte20) { Etat.alerte20 = true; alerteBatterie(niveau, false); }
}
function alerteBatterie(niveau, critique) {
  notifier({ type: "batterie", titre: `Batterie ${critique ? "très faible" : "faible"} · ${niveau} %`,
    texte: critique ? "Branche la télécommande maintenant !" : "Pense à brancher la télécommande.", son: true, garder: true });
  telephone(`🔋 Télécommande à ${niveau} %`, "Pense à la brancher.");
}

// ====================================================================== notifications
function notifier(n) {
  n.id = n.id || Date.now() + Math.random(); n.quand = Date.now(); n.lue = false;
  Etat.notifs.unshift(n); Etat.notifs = Etat.notifs.slice(0, 30);
  activite();
  if (n.son) Natif.appel("jouer", { audio: sonNotification() });
  Natif.appel("vibrer");
  const b = carteNotif(n, true);
  $("#bannieres").prepend(b);
  setTimeout(() => b.remove(), n.garder ? 20000 : 9000);
  if (Etat.ecran === "accueil") rendreAccueil();
}
function carteNotif(n, banniere) {
  const d = document.createElement("div");
  d.className = "notif " + (n.type === "batterie" ? "batterie" : n.type === "ha" ? "ha" : "");
  const icone = n.type === "batterie"
    ? '<svg aria-hidden="true" width="34" height="34" viewBox="0 0 40 40"><rect x="3" y="11" width="30" height="18" rx="5" fill="none" stroke="#FF7A8A" stroke-width="2.4"/><rect x="34.5" y="16" width="3" height="8" rx="1.5" fill="#FF7A8A"/><rect x="6.5" y="14.5" width="5" height="11" rx="2" fill="#FF7A8A"/></svg>'
    : n.type === "ha" ? icone_maison() : '<span style="width:30px;height:30px;border-radius:50%;background:var(--degrade);flex:none"></span>';
  d.innerHTML = `<div class="haut">${icone}<div class="qui"><b>${echapper(n.titre)}</b>${n.de ? " · " + echapper(n.de) : ""}</div><span class="quand">${ilYa(n.quand)}</span></div>
    ${n.texte ? `<p>${echapper(n.texte)}</p>` : ""}
    ${n.repondre ? `<div class="actions"><button class="bouton principal" data-a="arrive">J'arrive</button><button class="bouton" data-a="repondre">Répondre…</button></div>` : ""}`;
  d.addEventListener("click", ev => {
    const a = ev.target.closest("[data-a]"); n.lue = true;
    if (a && a.dataset.a === "arrive") { repondre("J'arrive !", n); d.remove(); }
    else if (a && a.dataset.a === "repondre") { ouvrirReponse(n); d.remove(); }
    else if (banniere) d.remove();
  });
  return d;
}
function icone_maison() { return '<svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#18BCF2" stroke-width="1.8" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5V20H3Z"/><path d="M10 20v-5h4v5"/></svg>'; }
function ouvrirNotifs() {
  Etat.notifs.forEach(n => n.lue = true);
  const l = $("#notifs-liste"); l.innerHTML = "";
  if (!Etat.notifs.length) l.innerHTML = '<div class="vide">Aucune notification</div>';
  Etat.notifs.forEach(n => l.appendChild(carteNotif(n, false)));
  $("#notifs").classList.remove("cache");
}
$("#notifs-fermer").addEventListener("click", () => { $("#notifs").classList.add("cache"); rendreAccueil(); });
$("#notifs-effacer").addEventListener("click", () => { Etat.notifs = []; $("#notifs").classList.add("cache"); rendreAccueil(); });

// ====================================================================== messages, sonnerie, talkie (via Home Assistant)
const pourMoi = d => !d.vers || d.vers === MOI || d.vers === "tous";
function ecouterEvenements() {
  HA.ecouter("jarvis_message", d => {
    if (!pourMoi(d)) return;
    const n = { type: d.de === "Home Assistant" ? "ha" : "message", titre: d.titre || (d.de === "Home Assistant" ? "Home Assistant" : `Message de ${d.de_nom || Reglages.get("prenom")}`),
      de: d.de === "Home Assistant" ? "" : "depuis son téléphone", texte: d.texte || "", repondre: !!d.reponse, son: true };
    notifier(n);
    if (d.parler) setTimeout(() => Natif.appel("parler", { texte: d.texte }), 600);
  });
  HA.ecouter("jarvis_sonner", d => {
    if (!pourMoi(d)) return;
    if (d.stop) return arreterSonnerie(false);
    activite(); $("#veille").classList.add("cache"); $("#charge").classList.add("cache");
    $("#sonnerie-de").textContent = `${d.de_nom || Reglages.get("prenom")} te cherche`;
    $("#sonnerie").classList.remove("cache");
    Natif.appel("luminosite", { valeur: 1 }); Natif.appel("alarme", { on: true });
    clearTimeout(Etat.finSonnerie); Etat.finSonnerie = setTimeout(() => arreterSonnerie(false), 60000);
  });
  HA.ecouter("jarvis_vocal", d => {
    if (!pourMoi(d) || !d.audio) return;
    activite(); $("#veille").classList.add("cache"); $("#charge").classList.add("cache");
    Etat.dernierVocal = d.audio; Etat.vocalDe = d.de || "telephone";
    $("#talkie-de").textContent = `Message vocal de ${d.de_nom || Reglages.get("prenom")}`;
    $("#talkie-onde").innerHTML = Array.from({ length: 22 }, (_, i) => `<i style="height:${12 + Math.round(Math.abs(Math.sin(i * 1.7)) * 44)}px;animation-delay:${(i % 7) * 0.1}s"></i>`).join("");
    $("#talkie").classList.remove("cache");
    Natif.appel("jouer", { audio: d.audio });
  });
  HA.ecouter("jarvis_ping", d => { if (pourMoi(d)) envoyerStatut(); });
  HA.ecouter("jarvis_camera", async d => {
    if (!pourMoi(d)) return;
    if (d.stop) { Natif.appel("camera", { on: false }); cameraCoupee(); return; }
    const r = await Natif.appel("camera", { on: true, arriere: !!d.arriere }) || {};
    if (r.erreur) { cameraCoupee(); HA.declencher("jarvis_camera_pret", { de: MOI, vers: d.de || "telephone", erreur: r.erreur }).catch(() => {}); return; }
    Etat.camera = true;
    $("#camera-texte").textContent = `Caméra regardée par ${d.de_nom || Reglages.get("prenom")}`;
    $("#camera-on").classList.remove("cache");
    HA.declencher("jarvis_camera_pret", { de: MOI, vers: d.de || "telephone", url: r.url, photo: r.photo, arriere: r.arriere }).catch(() => {});
  });
}
async function envoyerStatut() {
  if (HA.statut !== "connecte") return;
  try { await HA.declencher("jarvis_statut", { appareil: MOI, batterie: Etat.batterie.niveau, en_charge: Etat.batterie.en_charge, ecran: Etat.ecran, heure: Date.now() }); } catch (e) {}
}
// Appel vidéo : réveille l'écran, coupe le direct caméra, prévient le téléphone si c'est nous qui appelons
window.addEventListener("jarvis-appel", ev => {
  if (ev.detail.phase === "libre") return;
  activite(); $("#veille").classList.add("cache"); $("#charge").classList.add("cache");
  if (Etat.camera) { cameraCoupee(); HA.declencher("jarvis_camera_pret", { de: MOI, vers: "telephone", coupe: true }).catch(() => {}); }
});
window.surAppelSortant = () => telephone("📞 La télécommande t'appelle", "Ouvre l'appli Jarvis pour répondre");
function cameraCoupee() { Etat.camera = false; $("#camera-on").classList.add("cache"); }
Natif.sur("camera", v => { if (!v || !v.on) cameraCoupee(); });
$("#camera-couper").addEventListener("click", () => {
  Natif.appel("camera", { on: false }); cameraCoupee();
  HA.declencher("jarvis_camera_pret", { de: MOI, vers: "telephone", coupe: true }).catch(() => {});
});
function arreterSonnerie(trouvee) {
  clearTimeout(Etat.finSonnerie);
  Natif.appel("alarme", { on: false }); $("#sonnerie").classList.add("cache");
  if (trouvee) repondre("Télécommande trouvée ✅");
}
$("#sonnerie-stop").addEventListener("click", () => arreterSonnerie(true));

async function repondre(texte, a) {
  try {
    await HA.declencher("jarvis_reponse", { de: MOI, vers: "telephone", texte, a_propos: a ? a.texte : "", heure: Date.now() });
    telephone("Télécommande", texte);
    toast("Réponse envoyée ✓");
  } catch (e) { toast(e.message); }
}
/** Vraie notification sur le téléphone, via l'appli Home Assistant (si le service est réglé). */
function telephone(titre, message) {
  const s = (Reglages.get("notify_telephone") || "").replace(/^notify\./, "").trim();
  if (s && HA.statut === "connecte") HA.service("notify", s, { title: titre, message }).catch(() => {});
}
function ouvrirReponse(n) {
  $("#repondre-a").textContent = n ? `À : « ${n.texte} »` : ""; Etat.reponseA = n;
  $("#repondre-texte").value = ""; $("#repondre").classList.remove("cache"); setTimeout(() => $("#repondre-texte").focus(), 300);
}
$("#repondre-annuler").addEventListener("click", () => $("#repondre").classList.add("cache"));
$("#repondre-envoyer").addEventListener("click", () => {
  const t = $("#repondre-texte").value.trim(); if (!t) return;
  $("#repondre").classList.add("cache"); repondre(t, Etat.reponseA);
});

// talkie : réécouter / répondre en restant appuyé
$("#talkie-reecouter").addEventListener("click", () => Etat.dernierVocal && Natif.appel("jouer", { audio: Etat.dernierVocal }));
$("#talkie-fermer").addEventListener("click", () => $("#talkie").classList.add("cache"));
const boutonTalkie = $("#talkie-parler");
boutonTalkie.addEventListener("pointerdown", async ev => {
  ev.preventDefault();
  const r = await Natif.appel("enreg_debut", { format: "m4a" });
  if (r && r.erreur) { toast(r.erreur); return; }
  Etat.enregistrement = true; Etat.debutVocal = Date.now();
  $(".talkie-bouton").classList.add("enreg"); $("#talkie-aide").textContent = "Je t'écoute… relâche pour envoyer";
});
const finTalkie = async () => {
  if (!Etat.enregistrement) return;
  Etat.enregistrement = false; $(".talkie-bouton").classList.remove("enreg"); $("#talkie-aide").textContent = "Reste appuyé pour répondre";
  const r = await Natif.appel("enreg_fin");
  if (!r || r.erreur) { toast(r ? r.erreur : "Rien enregistré"); return; }
  if (Date.now() - Etat.debutVocal < 600) { toast("Reste appuyé plus longtemps"); return; }
  try {
    await HA.declencher("jarvis_vocal", { de: MOI, de_nom: "Télécommande", vers: Etat.vocalDe || "telephone", audio: r.audio, mime: r.mime, duree: Math.round((Date.now() - Etat.debutVocal) / 1000), heure: Date.now() });
    toast("Message vocal envoyé ✓");
  } catch (e) { toast(e.message); }
};
boutonTalkie.addEventListener("pointerup", finTalkie);
boutonTalkie.addEventListener("pointercancel", finTalkie);
boutonTalkie.addEventListener("pointerleave", finTalkie);

// ====================================================================== réglages
function ouvrirReglages() {
  const v = Reglages.valeurs;
  ["ha_url", "ha_token", "gemini_cle", "prenom", "notify_telephone", "veille_minutes", "depot"].forEach(k => $("#r-" + k).value = v[k] ?? "");
  $("#r-maj-etat").textContent = ""; afficherVersion($("#r-version"));
  const lecteurs = Object.keys(HA.etats).filter(x => /^media_player\./.test(x));
  $("#r-lecteur_musique").innerHTML = `<option value="">— Aucune —</option>` + lecteurs.map(x => `<option value="${echapper(x)}">${echapper(HA.nom(x))}</option>`).join("");
  $("#r-lecteur_musique").value = v.lecteur_musique || "";
  const pieces = Object.entries(HA.nomsZones || {}).map(([, n]) => n);
  if (!pieces.length) pieces.push(v.piece_favorite || "chambre");
  $("#r-piece_favorite").innerHTML = pieces.map(n => `<option value="${echapper(n)}">${echapper(n)}</option>`).join("");
  $("#r-piece_favorite").value = pieces.find(n => sansAccents(n).includes(sansAccents(v.piece_favorite))) || pieces[0];
  $("#r-statut").textContent = { connecte: "✓ Connecté à Home Assistant", refuse: "✗ Jeton refusé", a_configurer: "Remplis l'adresse et le jeton.", connexion: "Connexion…" }[HA.statut] || "✗ Home Assistant injoignable";
  $("#reglages").classList.remove("cache");
}
$("#r-fermer").addEventListener("click", () => $("#reglages").classList.add("cache"));
$("#r-maj").addEventListener("click", async () => {
  await Reglages.enregistrer({ depot: $("#r-depot").value.trim() });
  verifierMaj($("#r-maj-etat"));
});
$("#r-enregistrer").addEventListener("click", async () => {
  const maj = {};
  ["ha_url", "ha_token", "gemini_cle", "prenom", "notify_telephone", "lecteur_musique", "piece_favorite", "depot"].forEach(k => maj[k] = $("#r-" + k).value.trim());
  maj.veille_minutes = Number($("#r-veille_minutes").value || 0);
  const reconnecter = maj.ha_url !== Reglages.get("ha_url") || maj.ha_token !== Reglages.get("ha_token");
  await Reglages.enregistrer(maj);
  $$("[data-prenom]").forEach(e => e.textContent = Reglages.get("prenom").toUpperCase());
  if (reconnecter || HA.statut !== "connecte") HA.connecter();
  $("#reglages").classList.add("cache"); toast("Réglages enregistrés ✓"); rendre();
});
function rendreEtatHA() { if (Etat.ecran === "maison") rendreMaison(); if (Etat.ecran === "accueil") rendreAccueil(); }

// ====================================================================== outils
function toast(t) {
  const e = $("#toast"); e.textContent = t; e.classList.add("visible");
  clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove("visible"), 3000);
}
function appuiLong(el, ms, f) {
  if (!el) return; let t;
  el.addEventListener("pointerdown", () => { t = setTimeout(f, ms); });
  ["pointerup", "pointerleave", "pointercancel"].forEach(ev => el.addEventListener(ev, () => clearTimeout(t)));
}
document.addEventListener("contextmenu", e => e.preventDefault());

demarrer();
