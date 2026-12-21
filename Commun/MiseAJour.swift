// JARVIS — mises à jour de l'interface sans réinstaller l'appli, directement depuis GitHub.
// L'appli regarde le dernier commit du dépôt (public) ; s'il est plus récent, elle télécharge
// Commun/web + <son appli>/web dans ses Documents et les garde (marche aussi hors ligne ensuite).
import Foundation

/// Petite boîte partagée entre les téléchargements (évite de modifier une variable locale depuis plusieurs fils).
final class Boite<T> {
    var v: T
    init(_ v: T) { self.v = v }
}

enum MiseAJour {
    static let dossier = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("web", isDirectory: true)
    private static let dossierNeuf = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("web-neuf", isDirectory: true)
    private static var enCours = false

    static var dossierEmbarque: URL? { Bundle.main.url(forResource: "web", withExtension: nil) }

    /// Version = date du commit GitHub (secondes depuis 1970), écrite dans web/version.txt.
    static func version(_ dir: URL?) -> Int64 {
        guard let dir = dir,
              let t = try? String(contentsOf: dir.appendingPathComponent("version.txt"), encoding: .utf8) else { return 0 }
        return Int64(t.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    }

    private static var telechargeeValide: Bool {
        FileManager.default.fileExists(atPath: dossier.appendingPathComponent("index.html").path)
    }

    /// La page à afficher : la version téléchargée si elle est plus récente que celle livrée avec l'appli.
    static func pageAccueil() -> URL? {
        if telechargeeValide && version(dossier) > version(dossierEmbarque) {
            return dossier.appendingPathComponent("index.html")
        }
        return dossierEmbarque?.appendingPathComponent("index.html")
    }

    static var versionActuelle: Int64 {
        telechargeeValide ? max(version(dossier), version(dossierEmbarque)) : version(dossierEmbarque)
    }

    /// Dépôt GitHub (réglable dans l'appli), par défaut Lenny-ux/paf.
    static func depot() -> String {
        let c = UserDefaults.standard.dictionary(forKey: "config")
        var d = ((c?["depot"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        d = d.replacingOccurrences(of: "https://github.com/", with: "")
        while d.hasSuffix("/") { d.removeLast() }
        return d.isEmpty ? "Lenny-ux/paf" : d
    }

    private static func requete(_ url: URL) -> URLRequest {
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        r.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        r.setValue("Jarvis-iPhone", forHTTPHeaderField: "User-Agent")
        return r
    }

    private static func json(_ url: URL, _ fini: @escaping (Any?, String?) -> Void) {
        URLSession.shared.dataTask(with: requete(url)) { data, rep, err in
            let code = (rep as? HTTPURLResponse)?.statusCode ?? 0
            guard let data = data, code == 200 else {
                let raison = code == 403 ? "GitHub limite les vérifications, réessaie dans une heure"
                    : code == 404 ? "Dépôt GitHub introuvable (il doit être public)"
                    : (err?.localizedDescription ?? "GitHub injoignable")
                return fini(nil, raison)
            }
            fini(try? JSONSerialization.jsonObject(with: data), nil)
        }.resume()
    }

    /// etat : « a_jour », « installee », « erreur ».
    static func verifier(mode: String, termine: @escaping (_ etat: String, _ detail: String) -> Void) {
        let fin: (String, String) -> Void = { e, d in DispatchQueue.main.async { enCours = false; termine(e, d) } }
        guard !enCours else { return termine("a_jour", "Vérification déjà en cours") }
        let nomDepot = depot()
        guard let urlCommit = URL(string: "https://api.github.com/repos/\(nomDepot)/commits/HEAD") else {
            return termine("erreur", "Nom de dépôt invalide")
        }
        enCours = true
        json(urlCommit) { obj, erreur in
            guard let c = obj as? [String: Any], let sha = c["sha"] as? String,
                  let date = ((c["commit"] as? [String: Any])?["committer"] as? [String: Any])?["date"] as? String,
                  let quand = ISO8601DateFormatter().date(from: date) else {
                return fin("erreur", erreur ?? "Réponse de GitHub illisible")
            }
            let v = Int64(quand.timeIntervalSince1970)
            guard v > versionActuelle else { return fin("a_jour", String(versionActuelle)) }

            // Liste des fichiers : d'abord la partie commune, puis celle de l'appli (qui l'emporte)
            let dossiers = ["Commun/web", mode == "os" ? "JarvisOS/web" : "JarvisApp/web"]
            let erreurListe = Boite<String?>(nil)
            let groupe = DispatchGroup()
            let listes = Boite<[Int: [[String: Any]]]>([:])
            let verrou = NSLock()
            for (i, d) in dossiers.enumerated() {
                guard let u = URL(string: "https://api.github.com/repos/\(nomDepot)/contents/\(d)?ref=\(sha)") else { continue }
                groupe.enter()
                json(u) { o, e in
                    verrou.lock()
                    if let l = o as? [[String: Any]] { listes.v[i] = l } else { erreurListe.v = e ?? "Dossier \(d) introuvable" }
                    verrou.unlock()
                    groupe.leave()
                }
            }
            groupe.notify(queue: .global()) {
                if let e = erreurListe.v { return fin("erreur", e) }
                var fichiers: [String: URL] = [:]
                for i in dossiers.indices {
                    for f in listes.v[i] ?? [] where (f["type"] as? String) == "file" {
                        guard let nom = f["name"] as? String, let lien = f["download_url"] as? String, let url = URL(string: lien),
                              nom.range(of: "^[A-Za-z0-9._-]+$", options: .regularExpression) != nil, !nom.hasPrefix(".") else { continue }
                        fichiers[nom] = url
                    }
                }
                guard fichiers["index.html"] != nil else { return fin("erreur", "Pas d'index.html dans le dépôt") }
                telecharger(fichiers, version: v, fin: fin)
            }
        }
    }

    private static func telecharger(_ fichiers: [String: URL], version v: Int64, fin: @escaping (String, String) -> Void) {
        let fm = FileManager.default
        try? fm.removeItem(at: dossierNeuf)
        try? fm.createDirectory(at: dossierNeuf, withIntermediateDirectories: true)
        let groupe = DispatchGroup()
        let echec = Boite<String?>(nil)
        let verrou = NSLock()
        for (nom, url) in fichiers {
            groupe.enter()
            URLSession.shared.dataTask(with: requete(url)) { d, r, e in
                defer { groupe.leave() }
                if let d = d, (r as? HTTPURLResponse)?.statusCode == 200 {
                    do { try d.write(to: dossierNeuf.appendingPathComponent(nom)) } catch {
                        verrou.lock(); echec.v = "Écriture impossible"; verrou.unlock()
                    }
                } else {
                    verrou.lock(); echec.v = "Téléchargement de \(nom) raté (\(e?.localizedDescription ?? "erreur"))"; verrou.unlock()
                }
            }.resume()
        }
        groupe.notify(queue: .global()) {
            if let echec = echec.v { try? fm.removeItem(at: dossierNeuf); return fin("erreur", echec) }
            try? "\(v)".write(to: dossierNeuf.appendingPathComponent("version.txt"), atomically: true, encoding: .utf8)
            try? fm.removeItem(at: dossier)
            do { try fm.moveItem(at: dossierNeuf, to: dossier) } catch { return fin("erreur", "Installation impossible") }
            fin("installee", "\(v)")
        }
    }
}
