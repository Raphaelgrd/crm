/**
 * Expéditeur unique de tous les emails envoyés aux contacts (campagnes, partages Data Room, assistant, automatisations) :
 * Laurent, et les réponses arrivent dans sa boîte.
 * Pour afficher sa vraie adresse (nexstun.com), le domaine doit d'abord être validé dans Resend : il suffira alors
 * de remplacer MAIL_FROM_ADDRESS par MAIL_REPLY_TO.
 */
export const MAIL_FROM_NAME = "Laurent Mollinari · Netforce";
export const MAIL_FROM_ADDRESS = "laurent@mail.netforce-defense.com";
export const MAIL_FROM = `${MAIL_FROM_NAME} <${MAIL_FROM_ADDRESS}>`;
export const MAIL_REPLY_TO = "laurent.mollinari@nexstun.com";
