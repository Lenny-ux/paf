// JARVIS — caméra de la télécommande, regardable en direct depuis le téléphone.
// Petit serveur vidéo (MJPEG) sur le port 8081, protégé par une clé secrète.
// Il ne tourne QUE quand on le demande, et s'arrête tout seul quand plus personne ne regarde.
import Foundation
import AVFoundation
import CoreImage
import ImageIO
import Network

final class Camera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    static let shared = Camera()
    static let port: UInt16 = 8081

    /// Appelé (sur le fil principal) quand la caméra s'arrête toute seule.
    var surArret: (() -> Void)?
    private(set) var active = false

    private let file = DispatchQueue(label: "jarvis.camera")
    private var ecouteur: NWListener?
    private var session: AVCaptureSession?
    private var clients: [ObjectIdentifier: Client] = [:]
    private var derniereImage: Data?
    private var dernierEnvoi = Date.distantPast
    private var dernierSpectateur = Date()
    private var minuteur: DispatchSourceTimer?
    private var position: AVCaptureDevice.Position = .front
    private let contexte = CIContext()

    private final class Client {
        let connexion: NWConnection
        var occupe = false
        init(_ c: NWConnection) { connexion = c }
    }

    /// Clé secrète, créée une fois et gardée : sans elle, impossible de voir la caméra.
    let cle: String = {
        if let c = UserDefaults.standard.string(forKey: "camera_cle") { return c }
        let c = (0..<24).map { _ in String("abcdefghijkmnpqrstuvwxyz23456789".randomElement()!) }.joined()
        UserDefaults.standard.set(c, forKey: "camera_cle")
        return c
    }()

    // MARK: - Démarrer / arrêter
    func demarrer(arriere: Bool, termine: @escaping (_ infos: [String: Any]) -> Void) {
        let reponse: ([String: Any]) -> Void = { r in DispatchQueue.main.async { termine(r) } }
        AVCaptureDevice.requestAccess(for: .video) { ok in
            guard ok else { return reponse(["erreur": "Caméra refusée (Réglages > Jarvis OS > Caméra)."]) }
            self.file.async {
                let voulue: AVCaptureDevice.Position = arriere ? .back : .front
                if self.session == nil || voulue != self.position {
                    self.position = voulue
                    if let erreur = self.configurerSession() { return reponse(["erreur": erreur]) }
                }
                if self.ecouteur == nil, let erreur = self.ouvrirServeur() { return reponse(["erreur": erreur]) }
                if self.session?.isRunning == false { self.session?.startRunning() }
                self.active = true
                self.dernierSpectateur = Date()
                self.lancerMinuteur()
                guard let ip = Camera.ipLocale() else { return reponse(["erreur": "Pas de Wi-Fi."]) }
                let base = "http://\(ip):\(Camera.port)"
                reponse(["url": "\(base)/flux.mjpg?cle=\(self.cle)", "photo": "\(base)/photo.jpg?cle=\(self.cle)",
                         "ip": ip, "arriere": arriere])
            }
        }
    }

    func arreter() {
        file.async { self.arreterSurFile() }
    }

    private func arreterSurFile() {
        guard active || ecouteur != nil || session != nil else { return }
        active = false
        minuteur?.cancel(); minuteur = nil
        session?.stopRunning(); session = nil
        clients.values.forEach { $0.connexion.cancel() }
        clients.removeAll()
        ecouteur?.cancel(); ecouteur = nil
        derniereImage = nil
    }

    /// S'arrête si plus personne ne regarde depuis 30 s (ou au bout de 10 min sans arrêt explicite, par sécurité).
    private func lancerMinuteur() {
        minuteur?.cancel()
        let debut = Date()
        let t = DispatchSource.makeTimerSource(queue: file)
        t.schedule(deadline: .now() + 5, repeating: 5)
        t.setEventHandler { [weak self] in
            guard let self = self else { return }
            if !self.clients.isEmpty { self.dernierSpectateur = Date() }
            if Date().timeIntervalSince(self.dernierSpectateur) > 30 || Date().timeIntervalSince(debut) > 600 {
                self.arreterSurFile()
                DispatchQueue.main.async { self.surArret?() }
            }
        }
        t.resume()
        minuteur = t
    }

    // MARK: - Capture vidéo
    private func configurerSession() -> String? {
        session?.stopRunning()
        let s = AVCaptureSession()
        s.beginConfiguration()
        s.sessionPreset = s.canSetSessionPreset(.vga640x480) ? .vga640x480 : .medium
        guard let appareil = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
              let entree = try? AVCaptureDeviceInput(device: appareil), s.canAddInput(entree) else {
            s.commitConfiguration()
            return "Caméra introuvable."
        }
        s.addInput(entree)
        let sortie = AVCaptureVideoDataOutput()
        sortie.alwaysDiscardsLateVideoFrames = true
        sortie.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        sortie.setSampleBufferDelegate(self, queue: file)
        guard s.canAddOutput(sortie) else { s.commitConfiguration(); return "Caméra indisponible." }
        s.addOutput(sortie)
        if let c = sortie.connection(with: .video) {
            if c.isVideoOrientationSupported { c.videoOrientation = .portrait }
            if position == .front && c.isVideoMirroringSupported { c.isVideoMirrored = true }
        }
        s.commitConfiguration()
        session = s
        return nil
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard Date().timeIntervalSince(dernierEnvoi) > 0.1, let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        dernierEnvoi = Date()
        let image = CIImage(cvPixelBuffer: pb)
        guard let jpeg = contexte.jpegRepresentation(of: image, colorSpace: CGColorSpaceCreateDeviceRGB(),
                                                     options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.5])
        else { return }
        derniereImage = jpeg
        let entete = "--jarvisimg\r\nContent-Type: image/jpeg\r\nContent-Length: \(jpeg.count)\r\n\r\n".data(using: .utf8)!
        var morceau = entete; morceau.append(jpeg); morceau.append("\r\n".data(using: .utf8)!)
        for (cleClient, client) in clients where !client.occupe {
            client.occupe = true
            client.connexion.send(content: morceau, completion: .contentProcessed { [weak self] erreur in
                self?.file.async {
                    if erreur != nil { client.connexion.cancel(); self?.clients.removeValue(forKey: cleClient) }
                    else { client.occupe = false }
                }
            })
        }
    }

    // MARK: - Mini serveur HTTP
    private func ouvrirServeur() -> String? {
        do {
            let p = NWParameters.tcp
            p.allowLocalEndpointReuse = true
            let l = try NWListener(using: p, on: NWEndpoint.Port(rawValue: Camera.port)!)
            l.newConnectionHandler = { [weak self] c in self?.accueillir(c) }
            l.start(queue: file)
            ecouteur = l
            return nil
        } catch {
            return "Serveur caméra impossible : \(error.localizedDescription)"
        }
    }

    private func accueillir(_ c: NWConnection) {
        c.start(queue: file)
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, _, _ in
            guard let self = self, let data = data, let requete = String(data: data, encoding: .utf8),
                  let ligne = requete.components(separatedBy: "\r\n").first else { c.cancel(); return }
            let morceaux = ligne.split(separator: " ")
            let cible = morceaux.count > 1 ? String(morceaux[1]) : "/"
            let comp = URLComponents(string: cible)
            let cleRecue = comp?.queryItems?.first(where: { $0.name == "cle" })?.value
            guard cleRecue == self.cle else { return self.repondreSimple(c, "403 Forbidden", "Clé incorrecte") }
            switch comp?.path ?? "/" {
            case "/flux.mjpg":
                let entete = "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=jarvisimg\r\n" +
                    "Cache-Control: no-cache\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
                c.send(content: entete.data(using: .utf8), completion: .contentProcessed { _ in })
                self.clients[ObjectIdentifier(c)] = Client(c)
                self.dernierSpectateur = Date()
                c.stateUpdateHandler = { [weak self] etat in
                    if case .failed = etat { self?.file.async { self?.clients.removeValue(forKey: ObjectIdentifier(c)) } }
                    if case .cancelled = etat { self?.file.async { self?.clients.removeValue(forKey: ObjectIdentifier(c)) } }
                }
            case "/photo.jpg":
                guard let img = self.derniereImage else { return self.repondreSimple(c, "503 Service Unavailable", "Pas encore d'image") }
                var d = "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: \(img.count)\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n".data(using: .utf8)!
                d.append(img)
                self.dernierSpectateur = Date()
                c.send(content: d, completion: .contentProcessed { _ in c.cancel() })
            default:
                self.repondreSimple(c, "404 Not Found", "Introuvable")
            }
        }
    }

    private func repondreSimple(_ c: NWConnection, _ statut: String, _ texte: String) {
        let corps = texte.data(using: .utf8)!
        var d = "HTTP/1.1 \(statut)\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: \(corps.count)\r\nConnection: close\r\n\r\n".data(using: .utf8)!
        d.append(corps)
        c.send(content: d, completion: .contentProcessed { _ in c.cancel() })
    }

    // MARK: - Adresse IP Wi-Fi de l'iPhone
    static func ipLocale() -> String? {
        var adresse: String?
        var liste: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&liste) == 0, let premier = liste else { return nil }
        defer { freeifaddrs(liste) }
        for p in sequence(first: premier, next: { $0.pointee.ifa_next }) {
            let i = p.pointee
            guard let a = i.ifa_addr, a.pointee.sa_family == UInt8(AF_INET) else { continue }
            let nom = String(cString: i.ifa_name)
            guard nom == "en0" || (adresse == nil && nom.hasPrefix("en")) else { continue }
            var hote = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(a, socklen_t(a.pointee.sa_len), &hote, socklen_t(hote.count), nil, 0, NI_NUMERICHOST) == 0 {
                adresse = String(cString: hote)
                if nom == "en0" { break }
            }
        }
        return adresse
    }
}
