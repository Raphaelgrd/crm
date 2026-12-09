// Versions initiales des analyses 360° (décembre 2026), rédigées à partir de sources publiques citées dans chaque
// fichier. Elles servent tant qu'aucune mise à jour n'a été enregistrée dans Firestore (collection « marketAnalyses »).
import type { Analysis360 } from "../analysis360";
import AE from "./AE.json";
import BR from "./BR.json";
import DE from "./DE.json";
import ES from "./ES.json";
import FR from "./FR.json";
import GA from "./GA.json";
import ID from "./ID.json";
import IT from "./IT.json";
import MA from "./MA.json";
import SA from "./SA.json";
import SG from "./SG.json";
import SN from "./SN.json";
import US from "./US.json";
import VN from "./VN.json";
import ZA from "./ZA.json";

export interface Analysis360Seed {
  iso: string;
  date: string;
  fr: Analysis360;
  en: Analysis360;
}

export const SEEDS = { AE, BR, DE, ES, FR, GA, ID, IT, MA, SA, SG, SN, US, VN, ZA } as unknown as Record<string, Analysis360Seed>;
