# Rad + Bahn

Eigene Handy-App (Web-App) für Verbindungen mit ÖPNV, Fernverkehr/Fernbus, Leihrad (MyRadl) und eigenem Fahrrad.
Die Routen berechnet [Transitous](https://transitous.org) im Hintergrund; Ergebnisse, Details und Karte zeigt die App selbst.

- Eigene Orte als Favoriten, „Mein Standort“ wird bei jeder Suche neu ermittelt
- Abfahrt/Ankunft mit Tagesauswahl, Schalter für Leihrad, eigenes Rad, Deutschlandticket
- Karte mit Route, Live-Standort und Blickrichtung (Kompass)
- Navigation über die ganze Kette (zu Fuß, Leihrad, Bahn) mit Sprachansagen, Umsteige-/Aussteige-Hinweisen und Neuberechnung bei Abweichung (`nav.js`)

Gespeicherte Orte bleiben nur im Browser des eigenen Geräts.

Karte: [MapLibre GL JS](https://maplibre.org) (BSD-3, `vendor/`), Kartendaten [OpenFreeMap](https://openfreemap.org) / © OpenStreetMap.
