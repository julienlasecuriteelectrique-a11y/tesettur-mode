# Mise en place de l’administration

L’administration est accessible à `admin.html`. Elle ne permet pas de créer des comptes depuis la page publique : les comptes sont créés depuis Supabase et autorisés explicitement en base.

## 1. Installer la base et le catalogue

1. Ouvrir le projet Tesettur Mode dans Supabase.
2. Ouvrir **SQL Editor**, puis créer une nouvelle requête.
3. Copier tout le contenu de `supabase/setup.sql`, le coller dans l’éditeur et cliquer sur **Run**.

Le script crée les tables, les règles d’accès et le stockage des photos. Il importe également le catalogue actuellement codé dans le site. Ne pas le relancer sans vérifier ses effets : il pourrait réimporter des articles supprimés.

## 2. Créer et autoriser les comptes

Dans Supabase, ouvrir **Authentication → Users → Add user → Create new user** et créer les comptes nécessaires. Le parcours de création ou de réinitialisation de mot de passe par invitation n’est pas encore disponible dans l’administration.

Après la création, ouvrir une nouvelle requête SQL et remplacer l’exemple par l’adresse e-mail exacte :

```sql
insert into public.store_admins (user_id)
select id
from auth.users
where lower(email) = lower('adresse@example.com')
on conflict (user_id) do nothing
returning user_id;
```

Répéter pour chaque compte, puis vérifier le nombre d’accès autorisés :

```sql
select count(*) from public.store_admins;
```

## 3. Finir la mise en ligne

La lecture du catalogue Supabase est déjà activée dans `supabase-config.js`. Tester l’intégration après toute modification avant de publier le site. La clé déjà configurée est une clé **publishable** prévue pour le navigateur. Ne jamais mettre une clé secrète Supabase ou un mot de passe de base de données dans le code du site.

La page publique chargera alors le catalogue depuis Supabase. L’espace de gestion se trouvera à `admin.html`.

Sur la boutique ouverte, le catalogue est vérifié automatiquement toutes les 15 secondes lorsque l’onglet est visible, et au retour sur cet onglet. Une fiche produit ou un panier ouvert reporte la mise à jour pour éviter d’interrompre la consultation. Une erreur de connexion laisse la dernière version affichée et entraîne une nouvelle tentative automatique.

## 4. Préparer les comptes clients

La rubrique **Compte** mène à une connexion commune : les comptes autorisés dans `store_admins` accèdent à l’administration. La création des comptes clients et l’accès à leur profil restent fermés tant que `customerAccountsEnabled` est désactivé. L’accès administrateur reste vérifié par Supabase et ne dépend pas de la page affichée.

Avant de publier les comptes clients :

1. Dans le **SQL Editor** du bon projet Supabase, exécuter une seule fois `supabase/customer-profiles.sql`. Ne pas relancer `setup.sql` pour cette étape.
2. Dans **Authentication**, autoriser l’inscription par e-mail, activer la confirmation des adresses et autoriser l’URL complète de `account.html` dans les URL de redirection. Configurer l’envoi des e-mails de confirmation et de réinitialisation pour le site.
3. Compléter et faire vérifier la politique de confidentialité et les informations légales avant de recueillir les données des clients. Prévoir la gestion des demandes de suppression de compte et de données.
4. Tester dans un projet isolé une inscription, la confirmation par e-mail, la connexion, la réinitialisation du mot de passe, la modification du profil, la déconnexion et les deux comptes administrateurs. Vérifier qu’un client ne peut pas accéder au profil d’un autre client ni modifier les articles.
5. Après ces vérifications et la validation des informations légales par la boutique, activer `customerAccountsEnabled`. Cette option masque les fonctions côté site ; elle ne remplace pas les réglages d’inscription Supabase ni les règles d’accès en base.

Les profils sont stockés dans `customer_profiles` et chaque client ne peut accéder qu’au sien.

## 5. Préparer les commandes

L’historique client et le suivi administrateur sont préparés, mais `ordersEnabled` reste désactivé dans `supabase-config.js`. Aucune commande ne peut être envoyée depuis le site et aucun paiement n’est effectué.

Le panier et la recherche du catalogue sont disponibles dans la version locale. Le bouton de commande reste désactivé, même si le panier contient des articles : le parcours de paiement n’est pas opérationnel et doit être terminé et testé avant son activation.

Pour tester ces écrans uniquement dans un projet Supabase de test isolé, exécuter `supabase/orders.sql` après `setup.sql`, puis activer `ordersEnabled` dans la copie de test. Vérifier avec deux clients et un administrateur que chaque client ne lit que ses commandes, que seul un administrateur peut modifier le suivi, et qu’aucun utilisateur navigateur ne peut créer de commande ou modifier les montants. Vérifier également l’accès aux articles de commande et les changements de session. Ne pas utiliser de données clients réelles pour ces essais.

La boutique souhaite permettre la commande **avec ou sans compte**, à domicile ou en point relais. L’identité temporaire des invités est préparée pour les connexions anonymes Supabase ; elle n’est ni activée ni intégrée au parcours. Avant activation, configurer la protection contre les abus, revoir les règles d’accès pour ces sessions et définir leur suppression ainsi que la conservation des données. Une commande invitée n’apparaît pas dans un compte client. Aucun e-mail de confirmation n’est encore envoyé.

Les transporteurs et les tarifs ne sont pas encore choisis. Le point relais affiché dans la maquette est fictif : il faudra connecter un fournisseur réel, vérifier le relais et l’adresse côté serveur et appliquer le tarif correspondant avant de permettre le paiement. La livraison doit être limitée à la France métropolitaine.

Le changement de statut ou de suivi n’envoie pas d’e-mail et ne déclenche aucun remboursement. Les commandes ne peuvent pas encore être créées : il faut développer un serveur de commande et un paiement sécurisé, vérifier côté serveur les prix, stocks, frais de livraison et confirmations de paiement, et gérer notamment les événements répétés, erreurs, annulations et remboursements. Les frais de livraison, les conditions de vente et la politique de confidentialité doivent aussi être finalisés. Tester l’ensemble avant toute ouverture des commandes ; la clé secrète de paiement doit rester sur le serveur, jamais dans le navigateur.

Le calcul préparatoire dans `supabase/functions/_shared/checkout-pricing.mjs` utilise les prix et les stocks fournis par le serveur, pas les prix du panier navigateur. La livraison est prévue en France métropolitaine, offerte dès 40 € d’articles ; le tarif en dessous de ce seuil reste à fixer et doit être fourni par le serveur, même pour les paniers bénéficiant de la livraison offerte. La vérification de la zone de livraison n’est pas encore développée. Ce calcul ne réserve pas les articles : il ne doit pas être utilisé pour accepter un paiement avant la mise en place d’une réservation de stock atomique, de l’intégration Stripe et de la confirmation sécurisée du paiement. Il n’existe pas encore de fonction de paiement déployable.

## 6. Préparer les stocks

La boutique a choisi de renseigner **1 article par taille** pour les produits existants. `supabase/product-inventory.sql` crée la table des stocks et initialise ces quantités lors de son exécution ; pour un produit sans tailles, il crée une entrée « Taille unique ». Ce script a été exécuté sur le projet Tesettur Mode : ne pas le relancer sur cette base. Les quantités physiques restent à vérifier.

La gestion du stock est publiée dans l’administration. La lecture a été vérifiée en ligne avec un compte administrateur ; le test d’accès avec un compte client réel reste à effectuer. Une case vide indique un stock non renseigné et 0 une rupture ; les nouveaux articles ne reçoivent pas automatiquement de quantité. Pour d’autres essais, utiliser un projet Supabase de test isolé et exécuter le script sur cette copie seulement.

Pour décompter une vente manuelle, sélectionner l’article, puis cliquer sur « Décompter une vente » à côté de la taille et confirmer : une unité est retirée du stock enregistré. Enregistrer d’abord toute modification en cours. Si le décompte n’est pas confirmé, sélectionner à nouveau l’article et vérifier la quantité avant de réessayer. Cette action ne crée pas de commande ni d’historique de vente.

`supabase/stock-reservations.sql` prépare une réservation de 30 minutes et un décompte atomique avec contrôle des tentatives répétées. Ce script est **réservé aux essais isolés : ne pas l’exécuter sur le projet réel**. Les fonctions sont réservées au serveur et ne sont reliées à aucune commande ni à Stripe.

`supabase/checkout-order-finalization.sql` prépare un devis figé côté base, la liaison à une session et la création atomique d’une commande avec décompte unique. Il dépend des scripts de stock, de réservation et de commandes et est lui aussi **réservé aux essais isolés**. Il ne vérifie pas lui-même Stripe : le futur serveur devra authentifier le client ou son identité temporaire, vérifier la zone et le relais, créer la session avec une clé d’idempotence et vérifier la signature du webhook, le statut de paiement, la devise et le montant auprès de Stripe avant d’appeler ces fonctions.

Le délai ne libère pas automatiquement une réservation : le futur serveur devra vérifier l’état réel de la session de paiement avant de la libérer, notamment si une confirmation arrive en retard. Stripe impose au moins 30 minutes au moment de créer sa session : le serveur devra tenir compte du temps de création et ne jamais libérer le stock avant la fermeture effective de cette session. Il faudra aussi gérer les sessions dont la création a un résultat incertain et réconcilier les erreurs. Les devis contiennent des coordonnées : prévoir leur protection et leur durée de conservation avant activation. Il reste à afficher les réservations dans l’administration, à tester les accès et les opérations simultanées dans un projet Supabase de test, puis à effectuer des tests complets Stripe et livraison avant toute ouverture des commandes. Le stock ne se décrémente donc pas encore automatiquement lors d’un paiement.

## 7. Passage aux ventes en ligne

1. Les propriétaires créent le compte Stripe de la boutique et invitent la personne chargée du site avec les droits nécessaires. Les coordonnées bancaires, mots de passe et clés secrètes ne sont pas à transmettre dans une conversation ni à placer dans les fichiers du site.
2. La boutique choisit les transporteurs, les prix à domicile et en relais et confirme les conditions de livraison offerte. Elle complète les mentions légales, les conditions de vente et la politique de confidentialité.
3. Le développement restant comprend le serveur de paiement et son webhook vérifié, les sessions invitées protégées, la sélection d’un vrai relais, les e-mails et la réconciliation. Configurer les secrets uniquement dans l’environnement serveur sécurisé.
4. Tester d’abord dans des projets Supabase et Stripe de test : paiements réussis, refusés et abandonnés, événements répétés et tardifs, commandes invitées et connectées, deux achats simultanés du dernier article, livraison et confidentialité. Tester aussi les erreurs et la reprise.
5. Ne configurer l’environnement réel et n’activer les commandes qu’après validation des propriétaires et réussite de tous les tests. Les scripts actuellement marqués « TEST ONLY » ne sont pas prêts à être exécutés en production.
