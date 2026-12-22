# Netzwerk Labor

von Robert Marić

Interaktiver Lernkurs Netzwerktechnik für Fachinformatiker:innen (Systemintegration): 45 Lektionen mit 3D-Netzwerken, Lernpfad mit Einstufungstest, Ladezeit-Labor, Abfragen, Übungen mit Fehler-Schwerpunkten, Spickzettel, Glossar, Protokoll-Explorer (21 Protokolle) und interaktivem Netzwerk-Simulator mit 19"-Rack-Planer und 21 geführten FISI-Labs.

## Funktionen im Überblick

- **45 Lektionen** mit interaktiven 3D-Netzwerken, Geräte-Inspektor, Schritt-für-Schritt-Erklärungen und Wissensabfragen.
- **Lernpfad mit Einstufungstest & aktiven Vorhersagen**: 9-Fragen-Quickcheck empfiehlt die passende Start-Etappe und markiert Wissenslücken; jede Etappe kombiniert aktive Vorhersagen (*erst festlegen, dann prüfen*), typische Denkfehler, Feynman-Selbsttest und direkten Fortschritt über Lektionen, Checkliste und Labs.
- **Ladezeit-Labor mit 2-Minuten-Experimenten**: Interaktiver Ablauf einer Webseiten-Anfrage (DNS → TCP → TLS 1.2/1.3 → HTTP/Keep-Alive) mit 4 geführten 2-Minuten-Experimenten, Vorhersagefragen und direkt anklickbarem Segment-Empfangsfach für gezielten Paketverlust.
- **Übungsbereich & Fehler-Schwerpunkte**: Spaced Repetition (*Fällig*), **Endlos-Rechnen** (unbegrenzte Binär- und Subnetting-Aufgaben), Üben nach Modul, gemischter Modus sowie eine **Fehler-Schwerpunkte**-Übersicht auf Startseite und Übungsseite, die schwache Themen gezielt hervorhebt.
- **Protokoll-Explorer** für 21 Protokolle mit 3D-Topologie, Sequenzdiagramm, Paketmitschnitt, Byte-Ansicht und Aufgaben.
- **Netzwerk-Simulator** mit logischer 2D-Topologie und physischem **19"-Rack-Planer** (Front-/Rückansicht), realistischen Kabel- und Port-Typen (RJ-45, Glasfaser SFP/SFP+, Konsole RS-232, Seriell WAN), Paket-Inspektor mit Byte-/Hex-Ansicht und **PCAP-Export** (Wireshark-kompatibel), Link-Fehlerinjektion (Latenz, Verlust, MTU, Kabelbruch), **Fehlersuche-Drills** (*Absichtlich kaputt machen*) sowie **21 geführten FISI-Labs** in sechs Themen, jeweils vom Einstieg bis prüfungsnah (inkl. **Layer-1 & 19"-Rack-Fehlersuche** mit Stromversorgung, Glasfaser-Uplink und serieller Konsole) mit fokussiertem Lab-Modus und automatischer Auswertung.
- **Glossar-Suche** mit Sofortfilter sowie globale Suche über Lektionen, Begriffe, Protokolle, Simulator-Vorlagen und Labs.
- **JSON-Export und -Import** zum Sichern oder Übertragen des eigenen Lernfortschritts (inkl. Einstufung) und eigener Topologien zwischen Geräten (rein lokal im Browser).

## Installation auf dem Webserver

Es ist eine rein statische Webseite: kein PHP, keine Datenbank, kein Build-Schritt.

1. Den kompletten Ordner `netzwerk-labor/` auf den Webserver kopieren, zum Beispiel nach `/var/www/html/netzwerk-labor/`.
2. Im Browser `https://<server>/netzwerk-labor/` öffnen. Fertig.

Hinweise für die Administration:

- Die Seite muss über HTTP oder HTTPS ausgeliefert werden. Ein Doppelklick auf `index.html` (`file://`) funktioniert nicht, weil der Browser JavaScript-Module dort blockiert.
- `.js`-Dateien müssen mit dem MIME-Typ `text/javascript` ausgeliefert werden (bei Apache, nginx und IIS Standard). Für `.woff2` sollte `font/woff2` eingetragen sein.
- Die Seite funktioniert in jedem Unterordner, alle Pfade sind relativ.
- Kurz testen geht auch lokal: im Ordner `python3 -m http.server 8000` starten und `http://localhost:8000/` öffnen.

## Datenschutz

- Beim Laden werden **keine externen Server** kontaktiert. Schrift und 3D-Bibliothek liegen im Ordner.
- Es gibt **keine Cookies, kein Tracking, keine Analyse** und keine Anmeldung.
- Der Lernfortschritt wird nur im Browser der Lernenden gespeichert (`localStorage`, Schlüssel `netzwerk-labor-v1` für Lektionen/Übungen, `netzwerk-labor-pe` für Aufgaben im Protokoll-Explorer und `netzwerk-labor-sim` für Simulator-Topologien, Einstellungen und gelöste FISI-Labs). Er wird nirgends übertragen, lässt sich lokal als JSON exportieren/importieren und jederzeit über die Browserdaten löschen.
- Externe Links (kostenlose Lernvideos auf YouTube, Wikibooks, Coddy) öffnen sich erst nach einem Klick in einem neuen Tab.
- Impressum und Datenschutzerklärung richten sich nach dem Webauftritt der Schule.

## Simulator-Engine (Quellcode)

Der Ordner `sim-engine/` enthält den TypeScript-Quellcode der Simulations-Engine. Die fertig übersetzten Dateien liegen bereits in `js/sim/engine/`, für den Betrieb der Webseite ist also kein Build nötig.

```bash
cd sim-engine
npm ci
npm test        # Tests gegen js/sim/engine
npm run build   # TypeScript nach js/sim/engine übersetzen
```

## Lizenzen

- Autor: **Robert Marić**. Inhalte und Code: Lernprojekt eines Auszubildenden, kostenlos zur Nutzung im Unterricht.
- three.js: MIT-Lizenz, siehe `vendor/three/LICENSE`.
- Schrift Geist und Geist Mono: SIL Open Font License 1.1, siehe `fonts/OFL-Geist.txt`.
- Icons Lucide: ISC-Lizenz, siehe `vendor/lucide/LICENSE`. Gestaltung angelehnt an shadcn/ui (MIT-Lizenz).
- Unabhängiges Lernprojekt, nicht verbunden mit Herstellern, Zertifizierungsanbietern oder Prüfungsstellen. Beispieladressen stammen meist aus Dokumentationsbereichen (RFC 5737, RFC 3849) oder privaten Netzen.
