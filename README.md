# Tesettür Mode : état du site et travaux à prévoir

## Situation actuelle

- Le site est déjà accessible publiquement : https://julienlasecuriteelectrique-a11y.github.io/tesettur-mode/
- Il fonctionne actuellement comme vitrine : catalogue, recherche, favoris, fiches produits et panier sont disponibles.
- Les commandes et les paiements ne sont pas encore disponibles. Le panier ne réserve pas les articles.
- L'inscription des comptes clients est ouverte et les URL de redirection Supabase ont été corrigées. Le parcours complet reste à tester.
- La table des profils clients `customer_profiles` manque dans le projet Supabase de production : le chargement et l'enregistrement des coordonnées ne sont pas opérationnels.
- Des modifications préparatoires existent seulement en local ; elles ne sont pas toutes publiées. Ne pas supposer qu'une fonction est active sur le site en ligne.

## Priorités avant l'ouverture des ventes

### 1. Comptes clients et confidentialité

- [ ] Compléter et faire vérifier les mentions légales et la politique de confidentialité avant de recueillir davantage de données clients.
- [ ] Vérifier et tester le script de profils dans une base de test séparée, puis planifier son installation sur le bon projet Supabase.
- [ ] Tester l'inscription, l'e-mail de confirmation, la connexion, la modification du profil, le mot de passe oublié et la déconnexion.
- [ ] Vérifier les droits d'accès : chaque cliente ne doit voir et modifier que ses propres informations ; l'accès à l'administration reste réservé aux personnes autorisées.
- [ ] Créer le formulaire d'inscription demandé : prénom, nom, téléphone, adresse, code postal et ville obligatoires, en plus de l'e-mail et du mot de passe.
- [ ] Faire vérifier le stockage des coordonnées après confirmation de l'e-mail, y compris si celle-ci est ouverte sur un autre appareil.

La cliente a choisi de saisir la carte uniquement au paiement, sans l'enregistrer pour les achats suivants.

### 2. Paiement, commandes et stock

- [ ] La boutique crée son compte Stripe et donne les accès nécessaires à la personne chargée du site.
- [ ] Développer et tester l'intégration Stripe : calcul des prix côté serveur, création de session de paiement, confirmation sécurisée, création de commande et gestion des erreurs.
- [ ] Ajouter le paiement par virement, avec une référence de commande et un suivi des paiements reçus. La boutique souhaite réserver les articles jusqu'à réception du virement ; définir aussi la gestion des annulations et des virements non reçus.
- [ ] Mettre en place une réservation de stock fiable, une confirmation après paiement et une gestion des commandes simultanées.
- [ ] Prévoir le suivi des commandes, les confirmations et la gestion des annulations et remboursements.
- [ ] Tester les parcours avec et sans compte avant d'activer les ventes.

Ne jamais placer de mots de passe ou de clés secrètes dans les fichiers du site ou une conversation. Les scripts de réservation et de finalisation marqués **TEST ONLY** ne doivent pas être exécutés sur la base de production.

### 3. Livraison

- [ ] La boutique transmet les accès ou informations nécessaires à Mondial Relay et ses tarifs.
- [ ] Définir les modes de livraison réellement proposés, les zones desservies et le prix de chaque mode.
- [ ] Intégrer la sélection d'un vrai point relais et vérifier la disponibilité et les frais côté serveur.
- [ ] Afficher le montant total, livraison comprise, avant paiement.

La boutique ne prévoit **pas de livraison gratuite pour le moment**. Le calcul préparatoire local a été adapté ; il n'active pas les commandes.

## Structure et expérience du site

- [ ] Étudier le déplacement de la présentation de la boutique avant les catégories sur la page d'accueil.
- [ ] Améliorer la lisibilité et la taille de certains textes et boutons sur mobile ; tester aussi la navigation au clavier et l'accessibilité.
- [ ] Ajouter des adresses propres aux produits pour faciliter leur partage et leur référencement.
- [ ] Compléter les fiches produits : descriptions, composition, entretien, photos, mesures et disponibilités réelles.
- [ ] Compléter le guide des tailles avec les mesures fournies par la boutique.
- [ ] Ajouter les horaires et les informations de livraison et de retour au pied de page.
- [ ] Améliorer le référencement et optimiser le poids des images.

## Nouveautés WhatsApp

- [x] Recevoir le lien d'invitation du groupe.
- [x] Remplacer la newsletter désactivée par un bouton vers le groupe et un avertissement sur la visibilité possible des numéros ; le lien est publié sur le site.

## Stock et administration

- [ ] Vérifier les quantités physiques et les tailles avec la boutique : l'indication actuelle est « stock à confirmer ».
- [ ] Tester la gestion des produits et des stocks avec les comptes administrateurs et vérifier qu'un compte client n'y a pas accès.
- [ ] Prévoir la formation de la boutique à l'ajout d'articles, aux mises à jour du stock et au suivi des commandes.

## Vérifications avant publication des ventes

- [ ] Utiliser un projet ou une base de test isolés, sans données clients réelles.
- [ ] Tester les scripts SQL, les droits d'accès et les opérations simultanées ; les tests SQL n'ont pas encore été exécutés dans cet environnement.
- [ ] Effectuer des paiements fictifs Stripe, puis vérifier les échecs, annulations et confirmations répétées.
- [ ] Tester les parcours sur ordinateur et téléphone, y compris les e-mails et les livraisons.
- [ ] Faire valider les textes légaux, les tarifs et les parcours par la boutique avant l'ouverture.

Les tests JavaScript disponibles ont été exécutés : **32 tests réussis**. Ils ne remplacent pas les tests complets sur une base isolée et avec Stripe.

Pour les détails techniques et les précautions d'installation, voir [le guide d'administration](ADMIN-GUIDE.md).
