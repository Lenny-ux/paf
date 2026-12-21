// JARVIS — coque native commune aux deux applis (Jarvis OS et Jarvis).
// Elle affiche l'interface web embarquée (dossier « web ») et lui donne accès
// à ce que le web ne sait pas faire seul : batterie, voix, micro, son, alarme, réglages.
import UIKit
import WebKit
import AVFoundation
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.backgroundColor = .black
        window?.rootViewController = JarvisViewController()
        window?.makeKeyAndVisible()
        UNUserNotificationCenter.current().delegate = NotificationsDelegate.shared
        return true
    }
}

/// Affiche les notifications locales même quand l'appli est ouverte.
final class NotificationsDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationsDelegate()
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}

final class JarvisViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private var web: WKWebView!
    private let voix = AVSpeechSynthesizer()
    private var enregistreur: AVAudioRecorder?
    private var fichierEnregistrement: URL?
    private var lecteur: AVAudioPlayer?
    private var alarme: AVAudioPlayer?

    /// « os » pour la télécommande (plein écran, écran toujours allumé), « app » pour le téléphone.
    private let mode: String = (Bundle.main.object(forInfoDictionaryKey: "JarvisMode") as? String) ?? "app"
    private var estOS: Bool { mode == "os" }

    // MARK: - Mise en place
    override func loadView() {
        let conf = WKWebViewConfiguration()
        conf.allowsInlineMediaPlayback = true
        conf.mediaTypesRequiringUserActionForPlayback = []
        conf.userContentController.add(self, name: "natif")
        conf.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        web = WKWebView(frame: .zero, configuration: conf)
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.scrollView.isScrollEnabled = false
        web.navigationDelegate = self
        web.uiDelegate = self
        view = web
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        UIDevice.current.isBatteryMonitoringEnabled = true
        NotificationCenter.default.addObserver(self, selector: #selector(batterieChange),
                                               name: UIDevice.batteryLevelDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(batterieChange),
                                               name: UIDevice.batteryStateDidChangeNotification, object: nil)
        UIApplication.shared.isIdleTimerDisabled = estOS
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
        try? session.setActive(true)
        chargerPage()
        // Mises à jour depuis GitHub : au lancement, au retour dans l'appli, et toutes les 3 h.
        verifierMiseAJour()
        NotificationCenter.default.addObserver(self, selector: #selector(verifierMiseAJour),
                                               name: UIApplication.willEnterForegroundNotification, object: nil)
        Timer.scheduledTimer(withTimeInterval: 3 * 3600, repeats: true) { [weak self] _ in self?.verifierMiseAJour() }
        Camera.shared.surArret = { [weak self] in self?.evenement("camera", ["on": false]) }
    }

    private func chargerPage() {
        guard let url = MiseAJour.pageAccueil() else { return }
        let acces = url.deletingLastPathComponent()
        web.loadFileURL(url, allowingReadAccessTo: acces)
    }

    @objc private func verifierMiseAJour() {
        MiseAJour.verifier(mode: mode) { [weak self] etat, _ in
            if etat == "installee" { self?.evenement("maj_prete", ["version": MiseAJour.versionActuelle]) }
        }
    }

    override var prefersStatusBarHidden: Bool { estOS }
    override var prefersHomeIndicatorAutoHidden: Bool { estOS }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    // MARK: - Messages venant de l'interface web
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let d = message.body as? [String: Any], let action = d["action"] as? String else { return }
        let id = (d["id"] as? NSNumber)?.intValue ?? 0
        switch action {
        case "mode":
            repondre(id, mode)
        case "config_lire":
            repondre(id, UserDefaults.standard.dictionary(forKey: "config") ?? [:])
        case "config_ecrire":
            if let v = d["valeur"] as? [String: Any] {
                UserDefaults.standard.set(v.filter { !($0.value is NSNull) }, forKey: "config")
            }
            repondre(id, true)
        case "batterie":
            repondre(id, etatBatterie())
        case "parler":
            parler(d["texte"] as? String ?? "")
            repondre(id, true)
        case "enreg_debut":
            debutEnregistrement(id: id, format: d["format"] as? String ?? "m4a")
        case "enreg_fin":
            finEnregistrement(id: id)
        case "jouer":
            repondre(id, jouer(base64: d["audio"] as? String ?? ""))
        case "alarme":
            if (d["on"] as? Bool) == true { alarmeOn(appel: (d["son"] as? String) == "appel") } else { alarmeOff() }
            repondre(id, true)
        case "vibrer":
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            repondre(id, true)
        case "luminosite":
            if let v = (d["valeur"] as? NSNumber)?.doubleValue { UIScreen.main.brightness = CGFloat(max(0.02, min(1, v))) }
            repondre(id, true)
        case "version":
            repondre(id, ["version": NSNumber(value: MiseAJour.versionActuelle), "depot": MiseAJour.depot()] as [String: Any])
        case "maj_verifier":
            MiseAJour.verifier(mode: mode) { [weak self] etat, detail in
                self?.repondre(id, ["etat": etat, "detail": detail, "version": NSNumber(value: MiseAJour.versionActuelle)] as [String: Any])
            }
        case "recharger":
            Camera.shared.arreter()
            chargerPage()
        case "camera":
            if (d["on"] as? Bool) == true {
                Camera.shared.demarrer(arriere: (d["arriere"] as? Bool) == true) { [weak self] infos in self?.repondre(id, infos) }
            } else {
                Camera.shared.arreter()
                repondre(id, true)
            }
        case "capacites":
            repondre(id, ["appel", "camera", "maj"])
        case "reseau":
            repondre(id, ["ip": Camera.ipLocale() ?? ""])
        case "notifier":
            notifier(titre: d["titre"] as? String ?? "Jarvis", texte: d["texte"] as? String ?? "")
            repondre(id, true)
        default:
            repondre(id, NSNull())
        }
    }

    private func repondre(_ id: Int, _ valeur: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["v": valeur]),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { self.web.evaluateJavaScript("window.natifRetour && window.natifRetour(\(id), \(json).v)") }
    }

    private func evenement(_ type: String, _ donnees: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["v": donnees]),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.web.evaluateJavaScript("window.natifEvenement && window.natifEvenement('\(type)', \(json).v)")
        }
    }

    // MARK: - Batterie
    private func etatBatterie() -> [String: Any] {
        let d = UIDevice.current
        let niveau = d.batteryLevel < 0 ? -1 : Int((d.batteryLevel * 100).rounded())
        let enCharge = d.batteryState == .charging || d.batteryState == .full
        return ["niveau": niveau, "en_charge": enCharge]
    }

    @objc private func batterieChange() { evenement("batterie", etatBatterie()) }

    // MARK: - Voix de Jarvis
    private func parler(_ texte: String) {
        guard !texte.isEmpty else { return }
        voix.stopSpeaking(at: .immediate)
        let u = AVSpeechUtterance(string: texte)
        u.voice = AVSpeechSynthesisVoice(language: "fr-FR")
        u.rate = 0.5
        voix.speak(u)
    }

    // MARK: - Micro
    private func debutEnregistrement(id: Int, format: String) {
        AVAudioSession.sharedInstance().requestRecordPermission { ok in
            DispatchQueue.main.async {
                guard ok else { self.repondre(id, ["erreur": "Micro refusé (Réglages > Jarvis > Micro)."]); return }
                let wav = format == "wav"
                let url = FileManager.default.temporaryDirectory
                    .appendingPathComponent("jarvis-\(UUID().uuidString).\(wav ? "wav" : "m4a")")
                let reglages: [String: Any] = wav
                    ? [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
                       AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
                    : [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 22050, AVNumberOfChannelsKey: 1,
                       AVEncoderBitRateKey: 32000]
                do {
                    let r = try AVAudioRecorder(url: url, settings: reglages)
                    r.record(forDuration: 30)
                    self.enregistreur = r
                    self.fichierEnregistrement = url
                    self.repondre(id, ["ok": true])
                } catch {
                    self.repondre(id, ["erreur": "Enregistrement impossible."])
                }
            }
        }
    }

    private func finEnregistrement(id: Int) {
        enregistreur?.stop()
        enregistreur = nil
        guard let url = fichierEnregistrement, let data = try? Data(contentsOf: url) else {
            repondre(id, ["erreur": "Rien n'a été enregistré."]); return
        }
        try? FileManager.default.removeItem(at: url)
        fichierEnregistrement = nil
        let mime = url.pathExtension == "wav" ? "audio/wav" : "audio/mp4"
        repondre(id, ["audio": data.base64EncodedString(), "mime": mime])
    }

    // MARK: - Son
    private func jouer(base64: String) -> Bool {
        guard let data = Data(base64Encoded: base64) else { return false }
        lecteur = try? AVAudioPlayer(data: data)
        lecteur?.volume = 1
        return lecteur?.play() ?? false
    }

    /// Sonnerie « Faire sonner » : un bip fort qui tourne en boucle (fabriqué ici, pas de fichier).
    private func alarmeOn(appel: Bool = false) {
        alarme?.stop()
        // « Faire sonner » : bips aigus ; appel vidéo : sonnerie de téléphone plus douce
        let motif: [(Double, Double)] = appel
            ? [(880, 0.4), (0, 0.15), (880, 0.4), (0, 1.6)]
            : [(1318.5, 0.12), (0, 0.05), (1760, 0.12), (0, 0.05), (2093, 0.18), (0, 0.45)]
        alarme = try? AVAudioPlayer(data: Self.sonAlarme(motif))
        alarme?.numberOfLoops = -1
        alarme?.volume = 1
        alarme?.play()
    }

    private func alarmeOff() { alarme?.stop(); alarme?.currentTime = 0 }

    private static func sonAlarme(_ motif: [(Double, Double)]) -> Data {
        let taux = 22050
        var echantillons = [Int16]()
        for (freq, duree) in motif {
            let n = Int(Double(taux) * duree)
            for i in 0..<n {
                let enveloppe = min(1.0, Double(i) / 200.0, Double(n - i) / 200.0)
                let v = freq == 0 ? 0 : sin(2 * Double.pi * freq * Double(i) / Double(taux)) * 0.9 * enveloppe
                echantillons.append(Int16(v * Double(Int16.max)))
            }
        }
        var data = Data()
        func ajoute<T>(_ v: T) { var x = v; withUnsafeBytes(of: &x) { data.append(contentsOf: $0) } }
        let tailleDonnees = UInt32(echantillons.count * 2)
        data.append("RIFF".data(using: .ascii)!); ajoute(UInt32(36) + tailleDonnees)
        data.append("WAVEfmt ".data(using: .ascii)!); ajoute(UInt32(16)); ajoute(UInt16(1)); ajoute(UInt16(1))
        ajoute(UInt32(taux)); ajoute(UInt32(taux * 2)); ajoute(UInt16(2)); ajoute(UInt16(16))
        data.append("data".data(using: .ascii)!); ajoute(tailleDonnees)
        echantillons.forEach { ajoute($0.littleEndian) }
        return data
    }

    // MARK: - Notifications locales (téléphone)
    private func notifier(titre: String, texte: String) {
        let centre = UNUserNotificationCenter.current()
        centre.requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
            guard ok else { return }
            let c = UNMutableNotificationContent()
            c.title = titre
            c.body = texte
            c.sound = .default
            centre.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
        }
    }

    // MARK: - Liens externes : ouverts dans Safari, jamais dans l'appli
    // MARK: - Appel vidéo : la page de l'appli a le droit d'utiliser caméra et micro
    // (iOS demande quand même l'autorisation une première fois).
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, url.scheme == "http" || url.scheme == "https",
           navigationAction.navigationType == .linkActivated {
            if !estOS { UIApplication.shared.open(url) }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}
