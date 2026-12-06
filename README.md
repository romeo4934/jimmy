# Baseline Club

**[Jouer à Baseline Club](https://tennis.arcadefleet.com/)**

Jeu de tennis rétro pour navigateur, avec entraînement contre le CPU et parties à deux sur invitation.

Le jeu ouvre directement le court contre le CPU. Clique sur **Invite friend** pour ouvrir la fenêtre Espresso. Elle crée le lien, propose **Copy** et **Share invite**, et permet de réinviter des joueurs récents depuis **Play again with**. Ton ami peut rejoindre avec Espresso Cash ou choisir **Play now in your browser** pour jouer en invité, sans compte. À la fin du match, Espresso propose à l’invité de télécharger l’app pour garder son compte et retrouver l’invitation. [Guide des invitations Espresso](https://docs.espressocash.com/#invites)

[Espresso Rooms](https://docs.espressocash.com/#rooms) transmet les informations de connexion entre les deux navigateurs. Le match démarre quand les deux joueurs sont en ligne, puis les échanges du jeu passent directement par WebRTC. Les invitations sont valables une heure. Espresso avertit l’invitant quand son ami rejoint la partie. La notification rouvre le match, même si l’onglet initial a été fermé.

Le bouton **Store** est accessible depuis le court. Carlos et Yannick sont gratuits. Casper et Naomi coûtent 0,10 USDC chacun. Connecte-toi au Store avec ton compte ArcadeFleet, puis confirme l’achat dans ArcadeFleet et approuve-le dans l’app Espresso Cash. Le Store déverrouille le joueur après confirmation du paiement. Les anciens achats sont accessibles via **Bought a player before? → Restore purchases**. Les joueurs ont les mêmes caractéristiques de jeu. Les réglages de joueur et de son se synchronisent via Espresso. [Comptes et paiements ArcadeFleet](https://docs.arcadefleet.com/llms.txt) · [Espresso Saves](https://docs.espressocash.com/#saves)

Après un match sur invitation entre deux joueurs connectés à Espresso, le perdant peut envoyer un pourboire au gagnant. Si le joueur utilise le même compte ArcadeFleet et que le gagnant figure parmi ses adversaires récents sur ArcadeFleet, le bouton du résultat ouvre l’approbation ArcadeFleet. La fenêtre Espresso propose le pourboire dans les autres cas. Dans **Menu → My tip**, régler le montant proposé sur 0,50, 1, 2 ou 5 USDC, ou choisir **Off**. Le montant par défaut est de 1 USDC, le réglage suit le joueur connecté et chaque pourboire se confirme dans Espresso Cash. [Guide ArcadeFleet](https://docs.arcadefleet.com/llms.txt) · [Guide de fin de match Espresso](https://docs.espressocash.com/#match-end)

### Déploiement ArcadeFleet

Publier les fichiers du jeu sur ArcadeFleet sous le nom `tennis`. L’archive doit inclure `index.html`, `arcadefleet.json` et `cover.png` à la racine, ainsi que `.well-known/espresso.json`, le fichier de preuve du domaine vérifié dans Espresso Connect. Le catalogue utilise le `<title>`, la déclaration du jeu et la capture de la version publiée. Garder `cover.png` au format 1200 × 750 et sous 500 Ko. Vérifier l’archive avec `/api/v1/check` avant le déploiement. [Documentation ArcadeFleet](https://docs.arcadefleet.com/)

L’agent de publication demande via Espresso la permission `publisher` sur la ressource `tennis` pour le site `https://www.arcadefleet.com`. Le créateur l’approuve dans Espresso Cash. Une fois la permission active, inclure le jeton privé dans l’en-tête `X-Espresso-Permission` pour demander l’offre x402 et lors de l’envoi de l’archive avec le paiement. [Permissions Espresso](https://docs.espressocash.com/#agent-grants)

### Journaux de jeu

Sur le site public, le bouton **Accept & play** active le partage des statistiques de jeu et ouvre le court. Le choix est conservé dans ce navigateur. Dans **Menu → Settings**, désactiver **Share anonymous gameplay** termine la partie en cours et rouvre l’écran d’entrée. Les journaux contiennent les résultats des points et de l’entraînement, le timing, la puissance, le bonus de vitesse et le type de commande. L’identifiant anonyme est propre au navigateur. Les pseudos, les wallets et les invitations restent hors de ces journaux. **Menu → Diagnostics** permet toujours d’exporter un journal local.

Pour analyser les échanges, lire le jeu `tennis.arcadefleet.com` via `POST https://api.arcadefleet.com/games/logs/read`, avec la clé `GAME_LOGS_KEY` émise au premier déploiement dans l’en-tête `X-Game-Logs-Key`. Filtrer par mode et type de commande avant de comparer les taux de retour, les durées de charge ou les motifs d’échec. [Documentation ArcadeFleet](https://docs.arcadefleet.com/llms.txt)

En quittant le score d’un match, ArcadeFleet peut afficher une carte de sponsor avant le retour sur le court. ArcadeFleet gère la diffusion, la fréquence et le bouton pour passer la carte. [Documentation des pauses sponsorisées](https://docs.arcadefleet.com/#sponsor-breaks)

Pour lancer le jeu en local, exécuter `python3 -m http.server 8000` depuis ce dossier et ouvrir `http://localhost:8000`.

Sur téléphone, jouer en paysage avec la manette à gauche. Tu peux charger Drive ou Lob avant la frappe adverse. Relâche le bouton près du contact pour frapper. Au clavier, utilise les flèches ou WASD pour te déplacer, Z pour Drive et X pour Lob.
