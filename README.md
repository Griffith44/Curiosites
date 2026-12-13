# Sandbox Platform

Plateforme web moderne avec :
- **Connexion utilisateur** (JWT, mots de passe hachés PBKDF2)
- **Sandbox personnelle** : import de fichiers par glisser-déposer, lancement des web apps HTML dans une fenêtre sécurisée
- **Copilot** intégré (proxy serveur, la clé d'API ne quitte jamais le serveur)
- **Panneau administrateur** : stats, gestion des utilisateurs (activer/désactiver, rôles), journaux d'activité
- **Tutoriels & exemples** et **FAQ**

## Architecture

```
sandbox-platform/
├── backend/
│   ├── app.py          # Noyau Python : API, sécurité, sauvegarde, Copilot
│   ├── static/         # Frontend (HTML/CSS/JS, aucune étape de build)
│   └── data/           # Créé automatiquement : SQLite + fichiers uploadés
├── deploy/
│   ├── sandbox-platform.service   # Service systemd
│   └── Caddyfile                  # Reverse proxy HTTPS
└── requirements.txt
```

**Noyau Python (FastAPI)** :
- Auth : `/api/auth/register`, `/api/auth/login`, `/api/me` (JWT HS256, expiration 12 h)
- Sandbox : `/api/sandbox/files` (liste), `/api/sandbox/upload` (20 Mo max, extensions filtrées), `/api/sandbox/files/{id}` (DELETE), `/api/sandbox/apps/{id}` (lancement)
- Copilot : `/api/copilot/chat` (proxy vers `COPILOT_ENDPOINT` avec `COPILOT_API_KEY`)
- Admin : `/api/admin/stats|users|logs` (protégé par rôle)
- Sécurité : hachage PBKDF2 (120 000 itérations), isolation des fichiers par dossier utilisateur, noms de fichiers assainis, rate limiting (60 req/min/IP), CORS configurable, SQLite en mode WAL

**Note importante sur le lancement des apps** : l'iframe d'une app appelle `/api/sandbox/apps/{id}?t=<token>`, ce qui authentifie la requête. Un fichier HTML est donc bien servi **après vérification de l'identité**.

## Démarrage rapide (local)

```bash
cd sandbox-platform
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn backend.app:app --reload
# → http://localhost:8000
```
Le **premier compte créé devient administrateur**.

## Déploiement : serveur Linux sur Mac Mini, derrière une Freebox

### 1. Préparer le serveur

```bash
sudo apt update && sudo apt install -y python3 python3-venv python3-pip caddy
sudo useradd -m -s /usr/sbin/nologin sandbox
sudo mkdir -p /opt/sandbox-platform && sudo cp -r . /opt/sandbox-platform/
sudo chown -R sandbox:sandbox /opt/sandbox-platform

cd /opt/sandbox-platform
sudo -u sandbox python3 -m venv venv
sudo -u sandbox ./venv/bin/pip install -r requirements.txt
```

### 2. Configurer les secrets

Éditez `deploy/sandbox-platform.service` :
- `SANDBOX_JWT_SECRET` : un secret long (`openssl rand -hex 32`)
- `COPILOT_API_KEY`, `COPILOT_ENDPOINT`, `COPILOT_MODEL` : votre intégration Copilot (endpoint compatible OpenAI)
- `--workers 2` : ajustez selon le nombre d'utilisateurs

```bash
sudo cp deploy/sandbox-platform.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sandbox-platform
curl http://127.0.0.1:8000   # doit renvoyer la page d'accueil
```

### 3. HTTPS avec Caddy

Il vous faut un **nom de domaine** (souvent ~5-10 €/an). Pointez son enregistrement A vers votre IP publique Freebox (ou utilisez un DynDNS, voir étape 4).

```bash
sudo cp deploy/Caddyfile /etc/caddy/
# éditez le nom de domaine dans /etc/caddy/Caddyfile
sudo systemctl reload caddy
```
Caddy obtient et renouvelle automatiquement le certificat Let's Encrypt. Gardez les **ports 80 et 443 ouverts** dans la Freebox.

### 4. Freebox : rendre le serveur joignable depuis Internet

1. **IP locale fixe** : Freebox OS → `Réseau local` → `Baux DHCP statiques` → ajoutez l'adresse MAC du Mac Mini avec une IP fixe (ex. `192.168.1.50`).
2. **Redirection de ports** : Freebox OS → `Pare-feu` → `Redirections de ports` :
   - TCP **80** → 192.168.1.50:80
   - TCP **443** → 192.168.1.50:443
3. **IP dynamique** : l'IP publique Free change. Deux options :
   - Le domaine registrar avec une API DynDNS, ou `ddclient` sur le serveur qui met à jour l'enregistrement DNS automatiquement ;
   - Ou un service de DNS dynamique (ex. DuckDNS) + `rediriger` Caddy vers ce nom.
4. **Optionnel, recommandé** : Free attribue un préfixe **IPv6 /64** statique à chaque abonné. Sur un serveur Linux, préférez IPv6 si possible : l'IP ne change pas et aucun NAT n'est nécessaire (ouvrez juste les ports 80/443 en IPv6 dans le pare-feu Freebox et sur le serveur).
5. **Sécurité** :
   - Exposez uniquement 80/443 (jamais le port 8000 d'uvicorn, qui écoute en local) ;
   - Activez le pare-feu du Mac Mini (`ufw allow 80,443/tcp`, puis `ufw enable`) ;
   - SSH : clés uniquement, `PasswordAuthentication no` ; idéalement accessible seulement via VPN (WireGuard sur la Freebox ou sur le serveur) ;
   - Sauvegardez `backend/data/` (SQLite + uploads) : `sqlite3 data/sandbox.db ".backup backup.db"` en cron, plus une copie externe.

### 5. Mise à jour de l'application

```bash
sudo systemctl stop sandbox-platform
# remplacez les fichiers dans /opt/sandbox-platform
sudo systemctl start sandbox-platform
```

## Limites et évolutions possibles

- La base SQLite convient jusqu'à quelques dizaines d'utilisateurs actifs ; passez à PostgreSQL au-delà.
- Les web apps tournent dans une iframe du même domaine. Pour une isolation renforcée, servez-les depuis un sous-domaine séparé avec en-têtes CSP strictes.
- Ajoutez un reset de mot de passe (email) selon vos besoins.
- Multi-fichier : les apps sont des fichiers HTML autonomes ; pour des projets multi-fichiers avec imports relatifs, faites précéder le HTML d'un bundler léger côté serveur (dossier zip à décompresser).
