// Versions initiales des analyses 360°, rédigées à partir de sources publiques citées dans chaque fichier.
// Elles servent tant qu'aucune mise à jour n'a été enregistrée dans Firestore (collection « marketAnalyses »).
// Fichier généré : un import par pays.
import type { Analysis360 } from "../analysis360";
import c_AE from "./AE.json";
import c_AO from "./AO.json";
import c_AR from "./AR.json";
import c_AT from "./AT.json";
import c_AU from "./AU.json";
import c_BD from "./BD.json";
import c_BE from "./BE.json";
import c_BJ from "./BJ.json";
import c_BR from "./BR.json";
import c_BY from "./BY.json";
import c_CA from "./CA.json";
import c_CI from "./CI.json";
import c_CN from "./CN.json";
import c_CO from "./CO.json";
import c_CZ from "./CZ.json";
import c_DE from "./DE.json";
import c_DZ from "./DZ.json";
import c_EG from "./EG.json";
import c_ES from "./ES.json";
import c_FR from "./FR.json";
import c_GA from "./GA.json";
import c_GB from "./GB.json";
import c_GH from "./GH.json";
import c_GN from "./GN.json";
import c_HR from "./HR.json";
import c_ID from "./ID.json";
import c_IL from "./IL.json";
import c_IN from "./IN.json";
import c_IQ from "./IQ.json";
import c_IR from "./IR.json";
import c_IT from "./IT.json";
import c_JP from "./JP.json";
import c_KE from "./KE.json";
import c_KP from "./KP.json";
import c_KR from "./KR.json";
import c_LB from "./LB.json";
import c_LY from "./LY.json";
import c_MA from "./MA.json";
import c_MM from "./MM.json";
import c_MX from "./MX.json";
import c_MY from "./MY.json";
import c_NG from "./NG.json";
import c_NL from "./NL.json";
import c_NO from "./NO.json";
import c_PE from "./PE.json";
import c_PH from "./PH.json";
import c_PK from "./PK.json";
import c_PL from "./PL.json";
import c_PT from "./PT.json";
import c_RU from "./RU.json";
import c_SA from "./SA.json";
import c_SD from "./SD.json";
import c_SE from "./SE.json";
import c_SG from "./SG.json";
import c_SN from "./SN.json";
import c_SS from "./SS.json";
import c_TH from "./TH.json";
import c_TN from "./TN.json";
import c_TR from "./TR.json";
import c_UA from "./UA.json";
import c_UG from "./UG.json";
import c_US from "./US.json";
import c_VE from "./VE.json";
import c_VN from "./VN.json";
import c_ZA from "./ZA.json";
import c_ZW from "./ZW.json";

export interface Analysis360Seed {
  iso: string;
  date: string;
  fr: Analysis360;
  en: Analysis360;
}

export const SEEDS = { AE: c_AE, AO: c_AO, AR: c_AR, AT: c_AT, AU: c_AU, BD: c_BD, BE: c_BE, BJ: c_BJ, BR: c_BR, BY: c_BY, CA: c_CA, CI: c_CI, CN: c_CN, CO: c_CO, CZ: c_CZ, DE: c_DE, DZ: c_DZ, EG: c_EG, ES: c_ES, FR: c_FR, GA: c_GA, GB: c_GB, GH: c_GH, GN: c_GN, HR: c_HR, ID: c_ID, IL: c_IL, IN: c_IN, IQ: c_IQ, IR: c_IR, IT: c_IT, JP: c_JP, KE: c_KE, KP: c_KP, KR: c_KR, LB: c_LB, LY: c_LY, MA: c_MA, MM: c_MM, MX: c_MX, MY: c_MY, NG: c_NG, NL: c_NL, NO: c_NO, PE: c_PE, PH: c_PH, PK: c_PK, PL: c_PL, PT: c_PT, RU: c_RU, SA: c_SA, SD: c_SD, SE: c_SE, SG: c_SG, SN: c_SN, SS: c_SS, TH: c_TH, TN: c_TN, TR: c_TR, UA: c_UA, UG: c_UG, US: c_US, VE: c_VE, VN: c_VN, ZA: c_ZA, ZW: c_ZW } as unknown as Record<string, Analysis360Seed>;
