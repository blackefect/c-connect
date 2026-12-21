# Persönliche Bitwarden-Logins in C-Connect

1. Die [Bitwarden CLI](https://bitwarden.com/help/cli/) installieren. Unter macOS und Linux findet C-Connect das Programm in `~/.local/bin/bw`, `/opt/homebrew/bin/bw`, `/usr/local/bin/bw`, `/usr/bin/bw` oder `/snap/bin/bw`. Unter Windows kann die offizielle `bw.exe` unter `%USERPROFILE%\.local\bin` liegen. Das Plugin braucht direkten Zugriff auf die CLI. Eine Flatpak-Sandbox kann das verhindern. Android und iPadOS unterstützen das Plugin nicht.
2. Im Terminal für ein EU-Konto zuerst `bw config server https://vault.bitwarden.eu` ausführen. Für einen eigenen Server dessen HTTPS-Adresse verwenden. Für die US-Cloud gilt die Voreinstellung. Mit `bw login --quiet` anmelden und die Zwei-Faktor-Abfrage abschließen. Falls das Programm nicht im Suchpfad ist, den vollständigen Pfad verwenden.
3. Unter **Einstellungen → Plugins → Bitwarden** installieren und das Schloss öffnen. Konto und Server prüfen. Mit dem Bitwarden-Master-Passwort entsperren. Dadurch werden ältere CLI-Sitzungen ungültig.
4. **Synchronisieren** lädt Änderungen vom Server. Die Suche filtert die lokale CLI-Liste nach Namen und Benutzern. Favoriten stehen oben. **Neuer Login**, **Bearbeiten** und **Papierkorb** ändern den persönlichen Bitwarden-Tresor. Beim Bearbeiten bleibt ein leeres Passwortfeld unverändert. **Erzeugen** erstellt ein Passwort mit 24 Zeichen.
5. Mit **Übernehmen** einen C-Connect-Zugang anlegen oder im vorhandenen Zugang **Login auswählen** verwenden. Erst **Speichern** kopiert das Passwort in den C-Connect-Tresor oder den System-Schlüsselbund. Den Zugang wie gewohnt einer Verbindung oder einem Ordner zuweisen. Bei Passwortwechsel die Übernahme wiederholen.

## Daten und Grenzen

Die CLI liefert dem lokalen Rust-Prozess entschlüsselte Einträge. Die Liste in der Oberfläche enthält nur Metadaten. Organisationszugänge, gelöschte Einträge und Logins mit erneuter Master-Passwort-Abfrage sind ausgeschlossen. Passkeys, Karten, Identitäten, Einmalcodes und Notizen bitte in Bitwarden verwalten.

C-Connect gibt das Master-Passwort zum Entsperren und den Sitzungsschlüssel für weitere Befehle über die Umgebung des jeweiligen CLI-Prozesses weiter. Änderungen an Logins gehen über die Standardeingabe an die CLI. Beim Schließen des Dialogs oder spätestens nach fünf Minuten verfällt die Sitzung in C-Connect. Nach der Auswahl im Zugangsdialog bleibt die Sitzung bis zum Speichern oder Abbrechen innerhalb dieser Frist verfügbar. Mit `bw logout` meldest du die CLI ab.

Lokale Kopien bleiben auch nach Entfernen des Plugins oder Löschen in Bitwarden erhalten. Für diese Kopien gelten die üblichen Export- und Synchronisationseinstellungen von C-Connect. Name und Benutzer stehen in den Verbindungsdaten. Es gibt keinen automatischen Passwortabgleich.
