# Constats SEO — netforce-defense.com

Collecte du 30/11/2026 (≈ 08:51 UTC). Données complètes dans `docs/seo-donnees-brutes.json`.

**Méthode.** Le HTML a été récupéré avec curl et un script Python (requests + BeautifulSoup) tel que le serveur le renvoie, sans exécuter le JavaScript. Le crawl part de l'accueil et du sitemap, avec une limite de 25 pages : **8 URL HTML** ont été trouvées (7 dans le sitemap, plus `/index.html`). Les temps de réponse ont été mesurés depuis un conteneur cloud passant par un proxy. Ils indiquent un ordre de grandeur et ne représentent pas ce que vit un visiteur.

**Erratum (07/12/2026).** La première version de ce document indiquait à tort qu'aucune page ne déclarait de favicon : le filtre du script était erroné. Les constats sur le favicon ci-dessous sont corrigés.

**Limite.** Je n'ai pas pu vérifier les codes HTTP des liens externes. Le proxy de l'environnement n'autorise que `netforce-defense.com` et `www.netforce-defense.com` : toutes les autres requêtes ont reçu `403 no rule or network setting allows this host`.

---

## 1. Constats page par page

### 1.1 Accueil — `https://netforce-defense.com/`
| Élément | Valeur observée |
|---|---|
| Code HTTP / temps de réponse | 200 / 0,12 s |
| Poids HTML | 410 707 octets décompressés ; 123 317 octets transférés en gzip ; 99 606 octets en brotli |
| CSS et JS en ligne | 179 716 octets de `<style>` et 110 033 octets de `<script>` en ligne |
| `<html lang>` | `fr` |
| Title (56 car.) | « NETFORCE — Gant à impulsion électrique non létal (G.I.E) » |
| Meta description (165 car.) | « NETFORCE conçoit le G.I.E, gant à impulsion électrique non létal pour les forces de l'ordre, la sécurité et la défense. Technologie française brevetée dans 107 pays. » |
| Meta robots | absente (pas de X-Robots-Tag non plus) |
| Canonical | `https://netforce-defense.com/` (auto-référente) |
| Hreflang | aucun |
| Open Graph | complet : type, site_name, locale fr_FR, title, description, url, image 1200×630 avec alt |
| Twitter | summary_large_image, title, description, image |
| H1 (1) | « NETFORCE » |
| H2 (11) | Une doctrine d'emploi graduée et proportionnée. · Le G.I.E Gant à Impulsion électrique · G.I.E Version Militaire · Une innovation éprouvée, prête pour le terrain · Une technologie souveraine française · Cas d'usage · Nos partenaires · Devenez distributeur officiel NETFORCE · **Notre salle de presse** · **Notre salle de presse** (le même H2 apparaît deux fois) · NETFORCE en action |
| H3 (3) | Dialoguer · Dissuader · Agir seulement si nécessaire (et 3 H4) |
| Mots visibles | 1 256 dans le HTML statique |
| Images `<img>` | 45, toutes avec un attribut alt non vide (ex. « Norme EN », « EUIPO », « French Tech », « ISO 9001 », « Le gant G.I.E NETFORCE ») ; formats : 40 webp, 4 jpg, 1 svg ; 45/45 en `loading="lazy"` ; 1 seule avec width et height ; 11 `<source>` (picture) ; 30 images appelées en `url()` dans les CSS |
| 5 images les plus lourdes | situation.webp 111 984 o (incluse 2 fois) · souvtech.jpg 74 659 o (incluse 2 fois) · brevet.webp 57 010 o. Total des `<img>` mesurées : 1 361 924 o |
| Images cassées | aucune |
| Liens | 9 internes (6 uniques, tous en 200), 22 externes (15 uniques : Business Wire, GIFAS, Le Figaro, L'Essor, Les Echos, Instagram, YouTube, LinkedIn, Facebook, TikTok, hallia.ai), avec `rel="noopener"` ou `noopener noreferrer` |
| JSON-LD | aucun |
| Scripts | 36 au total (18 en ligne). Domaines tiers : cdnjs.cloudflare.com (3), unpkg.com (1). CSS tiers : fonts.googleapis.com, cdn.jsdelivr.net (Geist), unpkg.com (Leaflet 1.9.4) |
| CMS / générateur | aucune meta generator. Site statique en `.html`, servi par `o2switch-PowerBoost-v3`. Les pages 404 « Cannot GET » sont celles d'Express (Node.js). Le mot « vue » apparaît dans le HTML |
| Formulaire de contact | non |
| Bannière cookies | `cookie-consent.js` et `nf-cookie-consent-init.js`, plus un lien « Gérer mes cookies » |
| Favicon | `<link rel="icon">` et `apple-touch-icon` vers `assets/logo/favicon.png` (200, PNG, 24 487 o) ; `/favicon.ico` répond 404 |
| Mentions légales | liens « Mentions légales » et « Politique de confidentialité » en pied de page |
| Navigation | le menu n'est pas dans le HTML : `navbar-loader.js` l'injecte depuis `/components/navbar.html` |
| Langues | sélecteur FR / EN / ES / PT / AR / VI (dans le composant navbar), traduction faite par JavaScript (221 attributs `data-i18n`) sur la même URL |

### 1.2 `/investisseurs.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,12 s / 127 209 o (60 438 o de style en ligne, 26 292 o de script en ligne) |
| lang | fr |
| Title (45) | « Investir dans NETFORCE — Ouverture du capital » |
| Description (154) | « Ouverture du capital de NETFORCE : investissez dans le gant à impulsion électrique non létal, une technologie française de défense brevetée dans 107 pays. » |
| Robots / canonical / hreflang | absent / auto-référente / aucun |
| OG / Twitter | complets (même image OG que l'accueil) |
| H1 | « Ouverture du capital de NETFORCE » |
| H2 | Nos partenaires de la levée de fonds · Ils nous accompagnent · Ils structurent la levée · NETFORCE en action |
| H3 | SouvTech Invest · Vauban · Entrepreneurs |
| Mots visibles | 437 |
| Images | 4, toutes avec alt ; formats webp ×2, png ×1, svg ×1 ; la plus lourde est `les-entrepreteurs.png` (148 388 o) ; aucune n'a width et height |
| Liens | 11 internes (5 uniques, dont des ancres `index.html#…`) ; 8 externes (réseaux sociaux, `mailto:contact@netforce-defense.com`, hallia.ai) |
| JSON-LD | aucun |
| Scripts tiers | cdnjs.cloudflare.com (3). Le script `nf-tally-form.js` est chargé, mais le HTML statique ne contient aucun `<form>` |
| Favicon | `assets/logo/favicon.png` (icon et apple-touch-icon) |

### 1.3 `/formation.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,13 s / 11 876 o |
| Title (29) | « Formation au G.I.E — NETFORCE » |
| Description (162) | « Le G.I.E n'est jamais remis sans formation. Chaque agent autorisé est formé par NETFORCE avant toute utilisation opérationnelle, puis suit un rappel chaque année. » |
| Robots / canonical / hreflang | absent / auto-référente / aucun |
| H1 | « Former avant d'équiper » ; 1 H2 « Le parcours de formation » ; 4 H3 |
| Mots visibles | 212 |
| Images | 0 `<img>` (1 image appelée en CSS) |
| Liens | 4 internes, 0 externe |
| JSON-LD | aucun |
| Remarque | page absente du menu de navigation (`components/navbar.html`) ; elle est liée depuis l'accueil et `investisseurs.html` |

### 1.4 `/contact.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,14 s / 39 308 o |
| Title (18) | « Contact — NETFORCE » |
| Description (157) | « Contactez NETFORCE pour la distribution, un partenariat institutionnel, la presse ou l'investissement autour du G.I.E, gant à impulsion électrique non létal. » |
| Robots / canonical / hreflang | absent / auto-référente / aucun |
| H1 | « Parlons de votre projet » ; aucun H2 ni H3 |
| Mots visibles | 202 |
| Formulaire | oui (`#contactForm` : nom, e-mail, téléphone, sujets en cases à cocher, message, consentement) ; ni `action` ni `name` sur les champs : l'envoi passe par JS (`/api/contact` selon `nf-tracking.js`) |
| E-mail affiché | `mailto:contact@netforce.fr`, alors que les autres pages affichent `contact@netforce-defense.com` |
| JSON-LD | aucun |

### 1.5 `/distributeur.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,12 s / 35 854 o |
| Title (31) | « Devenir distributeur — NETFORCE » |
| Description (170) | « Devenez distributeur officiel du G.I.E, gant à impulsion électrique non létal de NETFORCE. Présentez votre structure et votre territoire : réponse sous 72 heures ouvrées. » |
| OG/Twitter description | plus courte que la meta description (seulement la 1ʳᵉ phrase) |
| H1 | « Devenir distributeur » ; aucun H2 ni H3 |
| Mots visibles | 189 |
| Formulaire | oui (`#contactForm`, avec un champ select et un champ caché) |
| E-mail affiché | `mailto:contact@netforce.fr` |
| JSON-LD | aucun |

### 1.6 `/mentions-legales.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,12 s / 13 902 o |
| Title (27) / Description (85) | « Mentions légales — NETFORCE » / « Mentions légales du site NETFORCE : éditeur, hébergement et propriété intellectuelle. » |
| H1 / H2 | « Mentions légales » / 6 H2 (Éditeur, Directeur de la publication, Hébergeur, Propriété intellectuelle, Limitation de responsabilité, Droit applicable) |
| Mots visibles | 438 |
| Contenu | NETFORCE SAS, siège à Balaruc-le-Vieux, SIRET 897 655 197 00027, RCS Montpellier, hébergeur O2Switch ; la page indique « Dernière mise à jour : mai 2025 » ; elle dit les brevets « protégés dans plus de 110 pays » |
| Navigation | pas de navbar JS : seul un lien « ← Retour au site » est présent |
| Last-Modified HTTP | 28/10/2026 (toutes les autres pages : 04/11/2026) |

### 1.7 `/politique-de-confidentialite.html`
| Élément | Valeur |
|---|---|
| HTTP / temps / poids | 200 / 0,13 s / 21 598 o |
| Title (39) / Description (116) | « Politique de confidentialité — NETFORCE » / « Politique de confidentialité de NETFORCE : données collectées, finalités, cookies et droits des utilisateurs (RGPD). » |
| H1 / H2 | 1 / 8 (Responsable du traitement … Cookies et traceurs … Contact & modifications) |
| Mots visibles | 853 |
| Liens externes | cnil.fr, mailto:contact@netforce-defense.com |

### 1.8 `/index.html` (hors sitemap)
- 200, contenu identique à `/` (même ETag `W/"64453-1a1a6e94189"`, même title, même description, même H1).
- Canonical : `https://netforce-defense.com/`.
- Toutes les pages internes (et la navbar) renvoient vers l'accueil avec `index.html` ou `index.html#…`. Aucun lien interne ne pointe vers `/`.

---

## 2. Constats transverses

### 2.1 HTTPS, hôtes et redirections
| URL demandée | Réponse |
|---|---|
| `http://netforce-defense.com/` | **200 sans redirection** (contenu servi en HTTP clair) |
| `https://netforce-defense.com/` | 200 |
| `http://www.netforce-defense.com/` | **200 sans redirection** |
| `https://www.netforce-defense.com/` | **200 sans redirection** |
| `https://netforce-defense.com/index.html` | 200 (doublon de `/`) |
| `https://NETFORCE-DEFENSE.com/?utm_source=test` | 200 |

- Aucune redirection HTTP→HTTPS, ni www→racine (ni l'inverse). Les quatre variantes servent le même document, et toutes déclarent la canonical `https://netforce-defense.com/`.
- Le certificat TLS (Let's Encrypt YR2, valable jusqu'au 03/02/2027) couvre `netforce-defense.com` et `www.netforce-defense.com`.

### 2.2 robots.txt et sitemap
- `robots.txt` (200) : `Allow: /`, `Disallow: /api/`, `/investisseur/` et `/limova/`, et une ligne `Sitemap: https://netforce-defense.com/sitemap.xml`.
- Les chemins `/investisseur/`, `/limova/` et `/api/` répondent 404 en GET. Le Disallow `/investisseur/` ne vise pas la page publique `/investisseurs.html`, qui est bien dans le sitemap.
- `sitemap.xml` (200, application/xml) : 7 URL, toutes en 200 sans redirection, toutes avec `lastmod` 2026-11-30 (date du jour de la collecte), sans alternates hreflang. Les en-têtes `Last-Modified` des pages indiquent le 04/11/2026 (le 28/10/2026 pour les mentions légales).
- `sitemap_index.xml` et `wp-sitemap.xml` répondent 404.

### 2.3 Cohérence canonical / sitemap / maillage
- Les 7 pages du sitemap ont une canonical auto-référente qui correspond exactement à leur URL dans le sitemap.
- `/index.html` est absente du sitemap, et sa canonical pointe vers `/`.
- **Pages orphelines** : aucune page du sitemap n'est orpheline. Elles reçoivent toutes au moins 2 liens internes dans le HTML statique.
- Liens internes entrants comptés dans le HTML statique : `/` 0 (via `index.html` : 6) · contact 6 · formation 3 · investisseurs 2 · distributeur 2 · mentions 8 · confidentialité 8.
- Aucun lien interne cassé : les 7 URL internes uniques répondent 200.
- Les pages 404 ne sont pas homogènes. `/contact` et `/page-inexistante-audit-404` renvoient la page Express par défaut (« Cannot GET … », title « Error »), alors que `/contact.html/` renvoie une page personnalisée « 404 — Page introuvable ».

### 2.4 Doublons
- Titles, meta descriptions et H1 sont tous différents d'une page à l'autre. Les seuls doublons viennent de la paire `/` et `/index.html`.
- Sur l'accueil, le H2 « Notre salle de presse » apparaît deux fois.
- Toutes les pages utilisent la même image Open Graph (`/assets/img/og/netforce-og.jpg`, 77 890 o).
- Les chiffres diffèrent selon les pages : les meta descriptions annoncent « brevetée dans 107 pays », les mentions légales « plus de 110 pays ».
- Deux adresses e-mail de contact coexistent : `contact@netforce.fr` (contact, distributeur) et `contact@netforce-defense.com` (investisseurs, mentions, confidentialité).

### 2.5 Longueurs des balises
| Page | Title | Description |
|---|---|---|
| / | 56 | 165 |
| investisseurs | 45 | 154 |
| formation | 29 | 162 |
| contact | 18 | 157 |
| distributeur | 31 | 170 |
| mentions-legales | 27 | 85 |
| politique-de-confidentialite | 39 | 116 |

### 2.6 Langues
- `<html lang="fr">` sur toutes les pages, et `og:locale` vaut `fr_FR`.
- Six langues sont proposées dans le sélecteur (FR, EN, ES, PT, AR, VI). La traduction se fait côté client (`netforce-i18n.js`) : la langue est stockée dans `localStorage` et `documentElement.lang` est modifié, sans changer d'URL.
- Il n'existe aucune URL dédiée par langue (`/en/` répond 404) et aucune balise hreflang, ni dans les pages ni dans le sitemap.

### 2.7 Données structurées
- Aucun bloc JSON-LD et aucun microdata n'ont été détectés sur les 8 pages.

### 2.8 Cache et compression
- La compression est active sur les pages HTML : gzip si le client le demande, brotli (`br`) en priorité si accepté. Sur l'accueil : 410 707 o non compressés, 123 317 o en gzip, 99 606 o en br.
- Les ressources statiques sont compressées elles aussi (ex. `navbar.js` en `br`).
- Toutes les réponses observées, HTML comme statiques (images webp, JS), portent `Cache-Control: public, max-age=0` avec un `ETag` faible (`W/…`) et un `Last-Modified` ; le serveur ajoute `Vary: Accept-Encoding`.
- Toutes les réponses portent aussi `Access-Control-Allow-Origin: *`.

### 2.9 En-têtes de sécurité
- Les réponses 200 des 8 pages ne contiennent aucun des en-têtes suivants : `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`.
- Seules les 404 Express portent `Content-Security-Policy: default-src 'none'` et `X-Content-Type-Options: nosniff`.
- En-tête serveur : `Server: o2switch-PowerBoost-v3`. Aucun `X-Powered-By`.

### 2.10 Images
- Sur tout le site, je n'ai trouvé aucune `<img>` sans alt ou avec un alt vide.
- Le lazy-loading est appliqué à 100 % des `<img>`, y compris celles du haut de l'accueil.
- Les attributs width et height sont quasi absents : 1 image sur 49.
- Les formats sont majoritairement du webp. L'image `les-entrepreteurs.png` fait 148 388 o, et deux images de l'accueil sont incluses deux fois.

### 2.11 Ressources tierces et suivi
- Domaines tiers appelés : fonts.googleapis.com (toutes les pages), cdn.jsdelivr.net, cdnjs.cloudflare.com, unpkg.com (Leaflet, sur l'accueil).
- Mesure d'audience : `nf-tracking.js` déclare GA4 (`G-BP4RZTRH8D`) ; les identifiants Meta Pixel et LinkedIn sont vides. D'après le commentaire du fichier, rien ne se charge avant le consentement. Aucun script Google n'apparaît dans le HTML statique.
- Bannière cookies : présente sur les 8 pages (scripts `cookie-consent.js` et `nf-cookie-consent-init.js`, lien « Gérer mes cookies »).

### 2.12 Éléments globaux
- **Favicon** : déclaré (`assets/logo/favicon.png`, icon et apple-touch-icon) sur l'accueil, investisseurs, formation, contact et distributeur ; **absent** de `mentions-legales.html` et `politique-de-confidentialite.html`. `/favicon.ico`, `/apple-touch-icon.png` et `/site.webmanifest` répondent 404.
- **Mentions légales et confidentialité** : liées en pied de page de toutes les pages.
- **Formulaires** : présents sur `contact.html` et `distributeur.html`, sans attribut `action` (envoi en JS).
- **Rendu JS** : la navigation principale (`/components/navbar.html`) et les traductions sont injectées par JavaScript. Le HTML statique des pages de contenu contient tout de même des liens internes, dans le corps et le pied de page.
