# Baseline Club

**[Jouer à Baseline Club](https://tennis.arcadefleet.com/)**

Jeu de tennis rétro pour navigateur, avec entraînement contre le CPU et parties à deux sur invitation.

Le jeu ouvre directement le court contre le CPU. Clique sur **Invite friend** pour créer un lien. Le bouton **Copy** le copie dans le presse-papiers. **Share invite** utilise Espresso pour ouvrir le menu de partage sur téléphone ou copier le lien sur ordinateur. Ton ami peut rejoindre avec Espresso Cash ou choisir **Play now in your browser** pour jouer en invité, sans compte. À la fin du match, l’invité peut choisir **Get the app and rematch** pour retrouver l’invitation après l’installation, ou **Not now** pour passer. [Guide des invitations Espresso](https://docs.espressocash.com/#invites)

[Espresso Rooms](https://docs.espressocash.com/#rooms) transmet les informations de connexion entre les deux navigateurs. Le match démarre quand les deux joueurs sont en ligne, puis les échanges du jeu passent directement par WebRTC. Les invitations sont valables une heure. Espresso avertit l’invitant quand son ami rejoint la partie. La notification rouvre le match, même si l’onglet initial a été fermé.

Le bouton **Store** est accessible depuis le court. Carlos et Yannick sont gratuits. Casper et Naomi coûtent 0,10 USDC chacun. Espresso conserve les achats et vérifie les tenues payantes dans les parties en ligne. Les joueurs ont les mêmes caractéristiques de jeu. Les réglages de joueur et de son se synchronisent via Espresso. [Espresso Saves](https://docs.espressocash.com/#saves)

Après un match sur invitation entre deux joueurs connectés à Espresso, le perdant peut donner un pourboire au gagnant ou choisir **Not now**. Dans **Menu → Settings → My tip**, régler le montant proposé sur 0,50, 1, 2 ou 5 USDC, ou choisir **Off**. Le montant par défaut est de 1 USDC, le réglage suit le joueur connecté et chaque pourboire se confirme dans Espresso Cash. [Espresso Tips](https://docs.espressocash.com/#tips)

### Déploiement ArcadeFleet

Publier les fichiers du jeu sur ArcadeFleet sous le nom `tennis`. L’archive doit inclure `index.html` et `cover.png` à la racine, ainsi que `.well-known/espresso.json`, le fichier de preuve du domaine vérifié dans Espresso Connect. Le catalogue utilise le `<title>` de la page et la capture de jeu de la version publiée. Garder `cover.png` au format 1200 × 750 et sous 500 Ko. Vérifier l’archive avec `/api/v1/check` avant le déploiement. Les mises à jour sont publiées par le wallet qui a financé le premier déploiement. [Documentation ArcadeFleet](https://docs.arcadefleet.com/)

### Journaux de jeu

Sur le site public, le bouton **Accept & play** active le partage des statistiques de jeu et ouvre le court. Le choix est conservé dans ce navigateur. Dans **Menu → Settings**, désactiver **Share anonymous gameplay** termine la partie en cours et rouvre l’écran d’entrée. Les journaux contiennent les résultats des points et de l’entraînement, le timing, la puissance, le bonus de vitesse et le type de commande. L’identifiant anonyme est propre au navigateur. Les pseudos, les wallets et les invitations restent hors de ces journaux. **Menu → Diagnostics** permet toujours d’exporter un journal local.

Pour analyser les échanges, lire le jeu `tennis.arcadefleet.com` via `POST https://api.arcadefleet.com/games/logs/read`, avec la clé `GAME_LOGS_KEY` émise au premier déploiement dans l’en-tête `X-Game-Logs-Key`. Filtrer par mode et type de commande avant de comparer les taux de retour, les durées de charge ou les motifs d’échec. [Documentation ArcadeFleet](https://docs.arcadefleet.com/llms.txt)

Pour lancer le jeu en local, exécuter `python3 -m http.server 8000` depuis ce dossier et ouvrir `http://localhost:8000`.

Sur téléphone, jouer en paysage avec la manette à gauche. Tu peux charger Drive ou Lob avant la frappe adverse. Relâche le bouton près du contact pour frapper. Au clavier, utilise les flèches ou WASD pour te déplacer, Z pour Drive et X pour Lob.
