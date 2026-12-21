# Jarvis — les 2 applis iPhone

- **Jarvis OS** : transforme ton vieil iPhone 12 en télécommande de la maison (à utiliser en *Accès guidé*).
- **Jarvis** : l'appli pour ton téléphone (messages, talkie-walkie, faire sonner la télécommande).

Les deux se parlent **à travers Home Assistant** (évènements `jarvis_message`, `jarvis_reponse`,
`jarvis_sonner`, `jarvis_vocal`, `jarvis_statut`, `jarvis_ping`). Ça ne marche donc qu'à la maison,
sur ton Wi-Fi (ou avec un accès à distance à Home Assistant).

## 1. Construire les applis
1. Onglet **Actions** du dépôt : la construction démarre toute seule à chaque modification (≈ 5 min).
   Pour la relancer : *Construire les applis iPhone* > **Run workflow**.
2. Quand c'est vert ✅, va dans **Releases** (colonne de droite) : tu y trouves **JarvisOS.ipa** et **Jarvis.ipa**.

## 2. Installer avec Sideloadly
1. Branche l'iPhone au PC, ouvre **Sideloadly**, glisse le `.ipa`, mets ton identifiant Apple, **Start**.
2. Sur l'iPhone : **Réglages > Général > VPN et gestion de l'appareil** → fais confiance à ton identifiant.
3. iOS 16 et + : **Réglages > Confidentialité et sécurité > Mode développeur** → activé (redémarrage).
4. Compte Apple gratuit : il faut **réinstaller tous les 7 jours** (Sideloadly peut le faire en Wi-Fi :
   coche « Automatic refresh »), et 3 applis maximum par appareil.

## 3. Premier lancement
Remplis l'adresse de Home Assistant et un **jeton longue durée** (profil HA > Sécurité), créé
avec ton compte **administrateur** (nécessaire pour envoyer les évènements). Sur la télécommande, ajoute aussi la clé Gemini.
Pour rouvrir les réglages de la télécommande : **reste appuyé 3 s sur l'heure** de l'accueil.

## 4. Accès guidé (télécommande)
Réglages > Accessibilité > **Accès guidé** → activé, code. Ouvre Jarvis OS, **triple-clic** sur le bouton latéral → Démarrer.
Pas besoin de toucher au verrouillage auto : l'appli garde l'écran allumé et passe en veille toute seule.

## 5. Bonus Home Assistant (facultatif)
**Notifs HA sur la télécommande**, ex. dans une automatisation :
```yaml
action: event
event: jarvis_message
event_data:
  de: Home Assistant
  vers: telecommande
  titre: Machine à laver
  texte: Le linge est prêt
  parler: true
```
**Éviter les avertissements** (les messages vocaux sont gros) — dans `configuration.yaml` :
```yaml
recorder:
  exclude:
    event_types:
      - jarvis_vocal
      - jarvis_statut
```
**Être prévenu même appli fermée** : dans les réglages de la télécommande, mets le service de
l'appli Home Assistant de ton téléphone (ex. `mobile_app_iphone_de_lenny`). Batterie faible et
réponses arriveront alors en vraie notification.
