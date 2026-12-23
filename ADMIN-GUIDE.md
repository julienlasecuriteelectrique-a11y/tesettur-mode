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

Une fois le SQL exécuté et les accès autorisés, demander au développeur de tester l’intégration avant d’activer la lecture Supabase dans `supabase-config.js` et de publier le site. La clé déjà configurée est une clé **publishable** prévue pour le navigateur. Ne jamais mettre une clé secrète Supabase ou un mot de passe de base de données dans le code du site.

La page publique chargera alors le catalogue depuis Supabase. L’espace de gestion se trouvera à `admin.html`.

Sur la boutique ouverte, le catalogue est vérifié automatiquement toutes les 15 secondes lorsque l’onglet est visible, et au retour sur cet onglet. Une fiche produit ou un panier ouvert reporte la mise à jour pour éviter d’interrompre la consultation. Une erreur de connexion laisse la dernière version affichée et entraîne une nouvelle tentative automatique.
