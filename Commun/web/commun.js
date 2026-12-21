// JARVIS — bibliothèque commune aux deux applis (Jarvis OS et Jarvis).
// Pont natif · client Home Assistant (WebSocket, temps réel) · client Gemini.
"use strict";

// ====================================================================== pont natif
const Natif = (() => {
  const attente = new Map();
  let suivant = 1;
  const ecouteurs = {};
  const dispo = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.natif);
  window.natifRetour = (id, v) => { const f = attente.get(id); if (f) { attente.delete(id); f(v); } };
  window.natifEvenement = (type, v) => (ecouteurs[type] || []).forEach(f => f(v));

  // Hors iPhone (navigateur de test) : des remplaçants simples
  const remplacant = {
    mode: () => (window.JARVIS_MODE || "app"),
    config_lire: () => { try { return JSON.parse(localStorage.getItem("jarvis_config") || "{}"); } catch (e) { return {}; } },
    config_ecrire: d => { localStorage.setItem("jarvis_config", JSON.stringify(d.valeur || {})); return true; },
    batterie: () => ({ niveau: window.__batterie ?? 76, en_charge: !!window.__enCharge }),
    parler: d => { try { const u = new SpeechSynthesisUtterance(d.texte); u.lang = "fr-FR"; speechSynthesis.speak(u); } catch (e) {} return true; },
    enreg_debut: () => ({ erreur: "Le micro marche seulement dans l'appli iPhone." }),
    enreg_fin: () => ({ erreur: "Rien n'a été enregistré." }),
    jouer: () => true, alarme: () => true, vibrer: () => true, luminosite: () => true,
    notifier: d => { console.log("[notification]", d.titre, d.texte); return true; },
    version: () => ({ version: 0, depot: "" }),
    maj_verifier: () => ({ etat: "erreur", detail: "Seulement dans l'appli iPhone" }),
    recharger: () => { location.reload(); return true; },
    camera: d => d.on ? { erreur: "La caméra marche seulement dans l'appli iPhone." } : true,
    reseau: () => ({ ip: "" }),
    capacites: () => ["appel"],
  };

  return {
    dispo,
    appel(action, donnees = {}) {
      if (!dispo) return Promise.resolve((remplacant[action] || (() => null))(donnees));
      return new Promise(ok => {
        const id = suivant++;
        attente.set(id, ok);
        window.webkit.messageHandlers.natif.postMessage(Object.assign({ id, action }, donnees));
      });
    },
    sur(type, f) { (ecouteurs[type] = ecouteurs[type] || []).push(f); },
  };
})();

// Nouvelle version téléchargée depuis GitHub : on recharge dès que ça ne dérange pas.
Natif.sur("maj_prete", () => {
  if (!window.peutRecharger || window.peutRecharger()) Natif.appel("recharger");
  else window.__majEnAttente = true;
});
async function verifierMaj(sortie) {
  sortie.textContent = "Vérification…";
  const r = await Natif.appel("maj_verifier") || {};
  const textes = { a_jour: "✓ Déjà à jour", installee: "✓ Nouvelle version installée, rechargement…",
    erreur: "✗ " + (r.detail || "GitHub injoignable") };
  sortie.textContent = textes[r.etat] || "";
  if (r.etat === "installee") setTimeout(() => Natif.appel("recharger"), 1200);
}
async function afficherVersion(el) {
  const v = await Natif.appel("version") || {};
  const d = new Date(Number(v.version || 0) * 1000);
  el.textContent = v.version ? "Version du " + d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Version d'origine";
}

// ====================================================================== réglages
const Reglages = {
  valeurs: {},
  defauts: {
    ha_url: "http://192.168.1.96:8123", ha_token: "", gemini_cle: "", modele: "gemini-3.5-flash",
    prenom: "Lenny", lecteur_musique: "", homepod: "", tts_entite: "", notify_telephone: "",
    veille_minutes: 2, piece_favorite: "chambre", depot: "Lenny-ux/paf",
  },
  async charger() { this.valeurs = Object.assign({}, this.defauts, await Natif.appel("config_lire") || {}); return this.valeurs; },
  async enregistrer(maj) { Object.assign(this.valeurs, maj); await Natif.appel("config_ecrire", { valeur: this.valeurs }); },
  get(k) { return this.valeurs[k] ?? this.defauts[k]; },
  pret() { return !!(this.valeurs.ha_url && this.valeurs.ha_token); },
};

// ====================================================================== Home Assistant
class MaisonHA {
  constructor() {
    this.ws = null; this.id = 1; this.attente = new Map(); this.abonnements = new Map();
    this.etats = {}; this.zones = {}; this.statut = "deconnecte";
    this.surChange = []; this.surStatut = []; this.reconnexion = null;
  }
  urlWs() {
    const u = Reglages.get("ha_url").trim().replace(/\/+$/, "");
    return u.replace(/^http/, "ws") + "/api/websocket";
  }
  definirStatut(s, detail = "") { this.statut = s; this.surStatut.forEach(f => f(s, detail)); }

  connecter() {
    clearTimeout(this.reconnexion);
    if (this.ws) { try { this.ws.onclose = null; this.ws.close(); } catch (e) {} }
    if (!Reglages.pret()) { this.definirStatut("a_configurer"); return; }
    this.definirStatut("connexion");
    let ws;
    try { ws = new WebSocket(this.urlWs()); } catch (e) { this.definirStatut("erreur", "Adresse de Home Assistant invalide."); return; }
    this.ws = ws;
    ws.onmessage = ev => this.recevoir(JSON.parse(ev.data));
    ws.onclose = () => {
      this.attente.forEach(p => p.non(new Error("Connexion à Home Assistant perdue.")));
      this.attente.clear();
      if (this.statut !== "refuse") { this.definirStatut("deconnecte"); this.reconnexion = setTimeout(() => this.connecter(), 4000); }
    };
    ws.onerror = () => {};
  }

  async recevoir(m) {
    if (m.type === "auth_required") {
      this.ws.send(JSON.stringify({ type: "auth", access_token: Reglages.get("ha_token") }));
    } else if (m.type === "auth_invalid") {
      this.definirStatut("refuse", "Jeton Home Assistant refusé.");
      this.ws.close();
    } else if (m.type === "auth_ok") {
      await this.demarrer();
    } else if (m.type === "result") {
      const p = this.attente.get(m.id); if (!p) return;
      this.attente.delete(m.id);
      m.success ? p.ok(m.result) : p.non(new Error((m.error && m.error.message) || "Erreur Home Assistant"));
    } else if (m.type === "event") {
      const f = this.abonnements.get(m.id); if (f) f(m.event);
    }
  }

  envoyer(type, donnees = {}) {
    return new Promise((ok, non) => {
      if (!this.ws || this.ws.readyState !== 1) return non(new Error("Home Assistant n'est pas connecté."));
      const id = this.id++;
      this.attente.set(id, { ok, non });
      this.ws.send(JSON.stringify(Object.assign({ id, type }, donnees)));
      setTimeout(() => { if (this.attente.has(id)) { this.attente.delete(id); non(new Error("Home Assistant ne répond pas.")); } }, 15000);
    });
  }

  async sAbonner(donnees, f) {
    const id = this.id;
    this.abonnements.set(id, f);
    await this.envoyer("subscribe_events", donnees);
  }

  async demarrer() {
    this.abonnements.clear();
    const etats = await this.envoyer("get_states");
    this.etats = {}; etats.forEach(e => this.etats[e.entity_id] = e);
    await this.chargerZones().catch(() => {});
    await this.sAbonner({ event_type: "state_changed" }, ev => {
      const n = ev.data.new_state;
      if (n) this.etats[n.entity_id] = n; else delete this.etats[ev.data.entity_id];
      this.surChange.forEach(f => f(ev.data.entity_id));
    });
    for (const [type, fs] of Object.entries(this.ecouteursEvenements || {})) {
      await this.sAbonner({ event_type: type }, ev => fs.forEach(f => f(ev.data || {}, ev)));
    }
    this.definirStatut("connecte");
    this.surChange.forEach(f => f(null));
  }

  /** Écoute un évènement personnalisé (jarvis_message, jarvis_sonner...) ; tient après une reconnexion. */
  ecouter(type, f) {
    this.ecouteursEvenements = this.ecouteursEvenements || {};
    const nouveau = !this.ecouteursEvenements[type];
    (this.ecouteursEvenements[type] = this.ecouteursEvenements[type] || []).push(f);
    if (nouveau && this.statut === "connecte") this.sAbonner({ event_type: type }, ev => this.ecouteursEvenements[type].forEach(g => g(ev.data || {}, ev)));
  }

  async chargerZones() {
    const [zones, appareils, entites] = await Promise.all([
      this.envoyer("config/area_registry/list"), this.envoyer("config/device_registry/list"), this.envoyer("config/entity_registry/list")]);
    const zoneAppareil = {}; appareils.forEach(a => zoneAppareil[a.id] = a.area_id);
    const noms = {}; zones.forEach(z => noms[z.area_id] = z.name);
    this.zones = {}; this.nomsZones = noms;
    entites.forEach(e => {
      const z = e.area_id || zoneAppareil[e.device_id];
      if (z && !e.hidden_by && !e.disabled_by) (this.zones[z] = this.zones[z] || []).push(e.entity_id);
    });
  }

  service(domaine, service, donnees = {}) {
    return this.envoyer("call_service", { domain: domaine, service, service_data: donnees });
  }
  declencher(type, donnees = {}) { return this.envoyer("fire_event", { event_type: type, event_data: donnees }); }

  nom(id) { const e = this.etats[id]; return (e && e.attributes.friendly_name) || id; }
  etat(id) { return this.etats[id]; }

  basculer(id) {
    const d = id.split(".")[0], e = this.etats[id];
    if (d === "cover") return this.service("cover", "toggle", { entity_id: id });
    if (d === "lock") return this.service("lock", e && e.state === "locked" ? "unlock" : "lock", { entity_id: id });
    if (d === "media_player") return this.service("media_player", "media_play_pause", { entity_id: id });
    if (d === "scene" || d === "script") return this.service(d, "turn_on", { entity_id: id });
    if (d === "climate") return this.service("climate", e && e.state === "off" ? "turn_on" : "turn_off", { entity_id: id });
    return this.service("homeassistant", "toggle", { entity_id: id });
  }
}
const HA = new MaisonHA();

const DOMAINES_PILOTABLES = ["light", "switch", "cover", "climate", "media_player", "fan", "lock", "scene", "script", "input_boolean", "vacuum"];
const ALLUME = new Set(["on", "open", "opening", "playing", "heat", "cool", "auto", "heat_cool", "dry", "fan_only", "unlocked", "cleaning"]);
const sansAccents = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// ====================================================================== Gemini
const Gemini = {
  historique: [],
  outils: [{ functionDeclarations: [
    { name: "lister_appareils", description: "Liste des appareils/capteurs de la maison (Home Assistant). 'recherche' filtre par mot.",
      parameters: { type: "OBJECT", properties: { domaine: { type: "STRING" }, recherche: { type: "STRING" } } } },
    { name: "commander", description: "Pilote un appareil : turn_on, turn_off, toggle ; volets open_cover/close_cover/stop_cover ; médias media_play, media_pause, media_next_track, volume_set ; clim set_temperature.",
      parameters: { type: "OBJECT", properties: {
        entity_id: { type: "STRING" }, service: { type: "STRING" },
        luminosite: { type: "INTEGER" }, temperature: { type: "NUMBER" }, position: { type: "INTEGER" }, volume: { type: "NUMBER" } },
        required: ["entity_id", "service"] } },
    { name: "jouer_musique", description: "Lance de la musique (Apple Music via Music Assistant) : morceau, album, artiste ou playlist.",
      parameters: { type: "OBJECT", properties: { recherche: { type: "STRING" }, type_media: { type: "STRING" }, radio: { type: "BOOLEAN" } }, required: ["recherche"] } },
  ] }],

  consigne() {
    const lignes = Object.values(HA.etats).filter(e => DOMAINES_PILOTABLES.includes(e.entity_id.split(".")[0]) || /^(person|weather)\./.test(e.entity_id))
      .slice(0, 180).map(e => `${e.entity_id} | ${e.attributes.friendly_name || ""} | ${e.state}`).join("\n");
    const d = new Date().toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    return `Tu es JARVIS, l'IA de la maison de ${Reglages.get("prenom")}, sur sa télécommande. Ton ton : poli, efficace, une pointe d'humour. Tu tutoies. ` +
      `Réponds en français, en une ou deux phrases courtes, sans markdown ni emoji. Pilote la maison avec l'outil commander, en utilisant DIRECTEMENT ` +
      `les identifiants ci-dessous ; plusieurs appareils = plusieurs appels en même temps. Pour la musique, jouer_musique. N'invente jamais d'identifiant. ` +
      `Nous sommes ${d}.\n\nAPPAREILS (id | nom | état) :\n${lignes}`;
  },

  async requete(chemin, corps) {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/" + chemin, {
      method: corps ? "POST" : "GET", headers: { "Content-Type": "application/json", "x-goog-api-key": Reglages.get("gemini_cle") },
      body: corps ? JSON.stringify(corps) : undefined });
    const texte = await r.text();
    let d = {}; try { d = JSON.parse(texte); } catch (e) {}
    if (!r.ok) { const err = new Error((d.error && d.error.message) || ("Gemini " + r.status)); err.code = r.status; throw err; }
    return d;
  },

  async appel(contenus, { outils = true, systeme = true } = {}) {
    if (!Reglages.get("gemini_cle")) throw new Error("Ajoute ta clé Gemini dans les réglages.");
    const base = { contents: contenus, generationConfig: { temperature: 0.6, maxOutputTokens: 600 } };
    if (systeme) base.systemInstruction = { parts: [{ text: this.consigne() }] };
    if (outils) base.tools = this.outils;
    const modele = Reglages.get("modele");
    const niveaux = this.reflexion || [{ thinkingLevel: "minimal" }, { thinkingLevel: "low" }, { thinkingBudget: 0 }, null];
    let derniere;
    for (const n of niveaux) {
      const corps = JSON.parse(JSON.stringify(base));
      if (n) corps.generationConfig.thinkingConfig = n;
      try {
        const r = await this.requete(`models/${modele}:generateContent`, corps);
        this.reflexion = [n, null];
        return r;
      } catch (e) {
        derniere = e;
        if (e.code === 400 && /thinking/i.test(e.message) && n) continue;
        if (e.code === 404) { if (await this.changerModele()) return this.appel(contenus, { outils, systeme }); }
        if (e.code === 429) throw new Error("Quota Gemini dépassé, réessaie dans un instant.");
        if (e.code === 400 || e.code === 403) throw new Error("Gemini refuse la demande : vérifie ta clé.");
        throw e;
      }
    }
    throw derniere;
  },

  async changerModele() {
    try {
      const r = await this.requete("models?pageSize=200");
      const exclus = /(lite|image|tts|live|audio|embedding|preview|exp|thinking)/;
      const c = (r.models || []).map(m => m.name.split("/").pop())
        .filter(n => n.includes("flash") && !exclus.test(n))
        .sort((a, b) => (b.match(/\d+(\.\d+)?/) || [0])[0] - (a.match(/\d+(\.\d+)?/) || [0])[0]);
      if (c[0] && c[0] !== Reglages.get("modele")) { await Reglages.enregistrer({ modele: c[0] }); this.reflexion = null; return true; }
    } catch (e) {}
    return false;
  },

  async executer(nom, a) {
    try {
      if (nom === "lister_appareils") {
        const q = a.recherche ? sansAccents(a.recherche).split(" ") : [];
        return Object.values(HA.etats).filter(e => (!a.domaine || e.entity_id.startsWith(a.domaine + "."))
          && q.every(m => sansAccents(e.entity_id + " " + (e.attributes.friendly_name || "")).includes(m)))
          .slice(0, 120).map(e => ({ id: e.entity_id, nom: e.attributes.friendly_name, etat: e.state, unite: e.attributes.unit_of_measurement }));
      }
      if (nom === "commander") {
        const d = a.entity_id.split(".")[0];
        let s = a.service;
        if (d === "cover") s = { turn_on: "open_cover", turn_off: "close_cover", open: "open_cover", close: "close_cover", stop: "stop_cover" }[s] || s;
        const data = { entity_id: a.entity_id };
        if (a.luminosite != null) data.brightness_pct = Math.max(0, Math.min(100, a.luminosite));
        if (a.temperature != null) data.temperature = a.temperature;
        if (a.position != null) data.position = a.position;
        if (a.volume != null) data.volume_level = a.volume > 1 ? a.volume / 100 : a.volume;
        await HA.service(d, s, data);
        return { ok: true };
      }
      if (nom === "jouer_musique") {
        const lecteur = Reglages.get("lecteur_musique");
        if (!lecteur) return { erreur: "Aucune enceinte choisie dans les réglages." };
        await HA.service("music_assistant", "play_media", { entity_id: lecteur, media_id: a.recherche,
          media_type: ({ morceau: "track", artiste: "artist" })[a.type_media] || a.type_media || "track", enqueue: "replace", radio_mode: !!a.radio });
        return { ok: true, joue: a.recherche };
      }
    } catch (e) { return { erreur: e.message }; }
    return { erreur: "outil inconnu" };
  },

  async discuter(message) {
    const contenus = this.historique.slice(-12).concat([{ role: "user", parts: [{ text: message }] }]);
    let texte = "", actions = 0;
    for (let tour = 0; tour < 6; tour++) {
      const r = await this.appel(contenus);
      const parts = (((r.candidates || [])[0] || {}).content || {}).parts || [];
      const appels = parts.filter(p => p.functionCall).map(p => p.functionCall);
      if (!appels.length) { texte = parts.map(p => p.text || "").join(" "); break; }
      contenus.push({ role: "model", parts });
      const res = await Promise.all(appels.map(async a => {
        if (a.name !== "lister_appareils") actions++;
        return { functionResponse: { name: a.name, response: { resultat: await this.executer(a.name, a.args || {}) } } };
      }));
      contenus.push({ role: "user", parts: res });
    }
    texte = texte.replace(/[*_#`>]+/g, "").replace(/\s+/g, " ").trim() || (actions ? "C'est fait." : "Je n'ai pas de réponse, désolé.");
    this.historique.push({ role: "user", parts: [{ text: message }] }, { role: "model", parts: [{ text: texte }] });
    this.historique = this.historique.slice(-12);
    return texte;
  },

  async transcrire(audio, mime) {
    const r = await this.appel([{ role: "user", parts: [{ inlineData: { mimeType: mime, data: audio } },
      { text: "Transcris exactement ce que dit la personne, en français. Réponds uniquement par la transcription. Si on n'entend rien : (rien)" }] }],
      { outils: false, systeme: false });
    const t = ((((r.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || "").join(" ").trim();
    return /^\(?rien\)?\.?$/i.test(t) ? "" : t;
  },
};

// ====================================================================== petits outils d'interface
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
function echapper(t) { return String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
function heure(d = new Date()) { return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); }
function dateLongue(d = new Date()) { const t = `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`; return t[0].toUpperCase() + t.slice(1); }
function ilYa(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "à l'instant"; if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`; return `il y a ${Math.round(s / 86400)} j`;
}
const ICONES = {
  light: '<path fill="currentColor" d="M12 2a7 7 0 0 0-4 12.7V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.3A7 7 0 0 0 12 2Zm-3 18h6v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1Z"/>',
  switch: '<rect x="7" y="2" width="10" height="20" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11 18h2" stroke="currentColor" stroke-width="1.8"/>',
  cover: '<path d="M4 4h16M5 4v16h14V4M5 9h14M5 14h14" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  climate: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  media_player: '<path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="16" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  fan: '<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 10c0-4 1-7 4-7s2 6-4 7Zm2 2c4 0 7 1 7 4s-6 2-7-4Zm-2 2c0 4-1 7-4 7s-2-6 4-7Zm-2-2c-4 0-7-1-7-4s6-2 7 4Z" fill="currentColor"/>',
  scene: '<path d="m12 2 2.4 6.6L21 9l-5.2 4.3L17.6 20 12 16.3 6.4 20l1.8-6.7L3 9l6.6-.4Z" fill="currentColor"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  autre: '<path d="M4 11 12 4l8 7v9H4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
};
function icone(domaine, taille = 24) {
  const d = { script: "scene", input_boolean: "switch", vacuum: "autre" }[domaine] || domaine;
  return `<svg aria-hidden="true" width="${taille}" height="${taille}" viewBox="0 0 24 24">${ICONES[d] || ICONES.autre}</svg>`;
}
function texteEtat(e) {
  if (!e) return "";
  const d = e.entity_id.split(".")[0], a = e.attributes;
  if (d === "scene" || d === "script") return "Lancer";
  if (d === "light" && e.state === "on" && a.brightness) return `Allumée · ${Math.round(a.brightness / 2.55)} %`;
  if (d === "climate") return e.state === "off" ? "Éteinte" : `${a.temperature ?? "–"} °C · ${({ cool: "froid", heat: "chaud", auto: "auto", dry: "sec", fan_only: "ventilation" })[e.state] || e.state}`;
  if (d === "cover" && a.current_position != null) return e.state === "closed" ? "Fermé" : `Ouvert · ${a.current_position} %`;
  const tr = { on: "Allumé", off: "Éteint", open: "Ouvert", closed: "Fermé", opening: "Ouverture…", closing: "Fermeture…", playing: "Lecture",
    paused: "En pause", idle: "Inactif", unavailable: "Indisponible", locked: "Verrouillé", unlocked: "Ouvert", unknown: "—" };
  return tr[e.state] ?? (e.state + (a.unit_of_measurement ? " " + a.unit_of_measurement : ""));
}

// Fabrique un petit son « bip » (WAV en base64) pour les notifications
function sonNotification() {
  const taux = 16000, n = taux * 0.35, pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) { const f = i < n / 2 ? 880 : 1320, env = Math.min(1, i / 300, (n - i) / 300); pcm[i] = Math.sin(2 * Math.PI * f * i / taux) * 0.5 * env * 32767; }
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf), ecr = (p, s) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  ecr(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); ecr(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, taux, true); v.setUint32(28, taux * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); ecr(36, "data"); v.setUint32(40, n * 2, true);
  new Int16Array(buf, 44).set(pcm);
  let s = ""; new Uint8Array(buf).forEach(b => s += String.fromCharCode(b)); return btoa(s);
}
