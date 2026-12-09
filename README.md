# Baseline Club

**[Jouer à Baseline Club](https://tennis.arcadefleet.com/)**

Jeu de tennis rétro pour navigateur, avec entraînement contre le CPU et parties à deux sur invitation.

L’écran d’accueil propose **Play**, **Play with a friend**, et **🎮 Crew**. **Play** ouvre le court contre le CPU et active le plein écran si le navigateur le permet. Pour jouer avec un ami, ouvre la fenêtre d’invitation ArcadeFleet. Elle gère la connexion, le partage du lien et l’attente de ton adversaire. Ton ami peut rejoindre avec Espresso Cash ou choisir **Play as a guest**. [Guide des salons ArcadeFleet](https://docs.arcadefleet.com/llms.txt)

ArcadeFleet Rooms échange les informations de connexion. Dès que les deux navigateurs sont prêts, WebRTC transporte les échanges en direct. En fin de partie, **Rematch** lance un nouveau match quand vous êtes tous les deux prêts.

Chaque joueur transmet le résultat de la partie en ligne à ArcadeFleet. Le résultat compte pour le classement d’un défi quand les deux rapports concordent. Le bouton **🎮 Crew** du menu et de l’écran de résultat ouvre la carte ArcadeFleet. [Guide des résultats et des crews](https://docs.arcadefleet.com/llms.txt)

Le bouton **Store** est accessible depuis le court. Carlos et Yannick sont gratuits. Casper et Naomi coûtent 0,10 USDC chacun. Les achats ArcadeFleet et les réglages suivent le compte ArcadeFleet. Pour les anciens achats effectués directement via Espresso Connect, la restauration dépend d’une migration des reçus côté ArcadeFleet.

Le perdant d’un match sur invitation entre deux joueurs connectés peut envoyer un pourboire au gagnant. Dans **Menu → My tip**, choisir 0,50, 1, 2 ou 5 USDC, ou **Off**. Le montant proposé par défaut est de 1 USDC. Chaque pourboire se confirme dans Espresso Cash.

### Déploiement ArcadeFleet

Publier les fichiers du jeu sur ArcadeFleet sous le nom `tennis`. L’archive doit inclure `index.html`, `arcadefleet.json` et `cover.png` à la racine. Le catalogue utilise le `<title>`, la déclaration du jeu et la capture de la version publiée. Garder `cover.png` au format 1200 × 750 et sous 500 Ko. Vérifier l’archive avec `/api/v1/check` avant le déploiement. [Documentation ArcadeFleet](https://docs.arcadefleet.com/)

L’agent de publication demande via Espresso la permission `publisher` sur la ressource `tennis` pour le site `https://www.arcadefleet.com`. Le créateur l’approuve dans Espresso Cash. Une fois la permission active, inclure le jeton privé dans l’en-tête `X-Espresso-Permission` pour demander l’offre x402 et lors de l’envoi de l’archive avec le paiement. [Permissions Espresso](https://docs.espressocash.com/#agent-grants)

### Journaux de jeu

Sur le site public, le partage des statistiques de jeu est facultatif. Le réglage **Share anonymous gameplay** se trouve dans **Menu → Settings**. Le choix est conservé dans ce navigateur. Les journaux contiennent les résultats des points et de l’entraînement, le timing, la puissance, le bonus de vitesse et le type de commande. L’identifiant anonyme est propre au navigateur. Les pseudos, les wallets et les invitations restent hors de ces journaux. **Menu → Diagnostics** permet toujours d’exporter un journal local.

Pour analyser les échanges, lire le jeu `tennis.arcadefleet.com` via `POST https://api.arcadefleet.com/games/logs/read`, avec la clé `GAME_LOGS_KEY` émise au premier déploiement dans l’en-tête `X-Game-Logs-Key`. Filtrer par mode et type de commande avant de comparer les taux de retour, les durées de charge ou les motifs d’échec. [Documentation ArcadeFleet](https://docs.arcadefleet.com/llms.txt)

En quittant le score d’un match, ArcadeFleet peut afficher une carte de sponsor avant le retour sur le court. ArcadeFleet gère la diffusion, la fréquence et le bouton pour passer la carte. [Documentation des pauses sponsorisées](https://docs.arcadefleet.com/#sponsor-breaks)

Pour lancer le jeu en local, exécuter `python3 -m http.server 8000` depuis ce dossier et ouvrir `http://localhost:8000`.

Sur téléphone, les commandes se regroupent sous le court en portrait et se placent sur les côtés en paysage. En portrait, maintiens **Drive** ou **Lob** et glisse sur le bouton pour viser ou ajouter du lift. Relâche près du contact pour frapper. Au clavier, utilise les flèches ou WASD pour te déplacer, Z pour Drive et X pour Lob.

Le plein écran est demandé quand tu lances une partie ou un entraînement. Quand un lien rejoint le match automatiquement, le premier appui sur le court ou une commande lance la demande. Le bouton ⛶ permet de basculer manuellement sur les navigateurs compatibles.
