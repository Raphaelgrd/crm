# WhatsApp ↔ Assistant IA du CRM

L'équipe écrit (ou envoie une note vocale) au numéro WhatsApp de Netforce ; l'Assistant IA répond avec les données du CRM
(contacts, agenda, tâches, stock, prêts, Data Room…), avec les droits du membre associé au numéro.

## 1. Le numéro (eSIM)
- Prendre une eSIM ou une ligne dédiée (n'importe quel opérateur). Le numéro ne doit **pas** être déjà utilisé dans l'appli WhatsApp
  (sinon le supprimer de l'appli d'abord).

## 2. Meta (gratuit pour ce usage)
1. developers.facebook.com → « Mes applis » → Créer une appli → type « Entreprise » → ajouter le produit **WhatsApp**.
2. WhatsApp → Configuration de l'API → « Ajouter un numéro de téléphone » : le numéro de l'eSIM (code reçu par SMS ou appel).
   Noter l'**identifiant du numéro de téléphone** (Phone number ID).
3. Jeton permanent : business.facebook.com → Paramètres → Utilisateurs système → créer un utilisateur système (admin),
   lui attribuer l'appli et le compte WhatsApp, générer un jeton avec les droits `whatsapp_business_messaging` et
   `whatsapp_business_management`, sans expiration.
4. Paramètres de l'appli → Général : copier la **clé secrète de l'appli** (App secret).

## 3. Vercel (projet CRM → Settings → Environment Variables), puis redéployer
| Variable | Valeur |
|---|---|
| `WHATSAPP_TOKEN` | le jeton permanent |
| `WHATSAPP_PHONE_NUMBER_ID` | l'identifiant du numéro |
| `WHATSAPP_APP_SECRET` | la clé secrète de l'appli |
| `WHATSAPP_VERIFY_TOKEN` | un mot de passe inventé (ex. une phrase longue) |

## 4. Webhook (Meta → WhatsApp → Configuration)
- URL de rappel : `https://crm.netforce-defense.com/api/whatsapp`
- Jeton de vérification : la valeur de `WHATSAPP_VERIFY_TOKEN`
- Champs d'abonnement : cocher **messages**.

## 5. Dans le CRM
Paramètres → **WhatsApp** : autoriser chaque numéro de l'équipe et l'associer à son compte. Les autres numéros reçoivent un
message poli et ne sont pas servis.

## Bon à savoir
- Répondre à un message reçu est gratuit chez Meta (conversations de service). L'IA utilisée est celle du CRM
  (gratuite, ou Claude si la clé Anthropic est ajoutée) ; chaque réponse apparaît dans « Historique IA ».
- Sur WhatsApp, l'assistant ne peut ni ouvrir une page ni préparer un brouillon d'email ou un contrat à l'écran : il le propose dans le CRM.
- Les notes vocales sont transcrites (Whisper sur Groq) puis traitées comme un message écrit.
