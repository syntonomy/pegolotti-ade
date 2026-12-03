import type { Translate } from '@/i18n/use-translate'
import { Activity, Boxes, FileCheck2, ReceiptText, ShoppingBasket, Store } from 'lucide-react'

export function getPegolottiTrainingLessons(t: Translate) {
  return [
    {
      id: 'connection',
      route: 'suppliers',
      icon: Store,
      title: t('pegolotti.desktop.37733fe853de', 'Connect a supplier'),
      steps: [
        'Choisis un fournisseur ou demande un connecteur pour un nouveau portail.',
        'Identifie-toi dans la fenêtre du fournisseur quand la connexion est disponible.',
        'Vérifie ensuite les données accessibles et l’état du premier relevé.'
      ],
      action: 'Ouvrir les fournisseurs'
    },
    {
      id: 'invoices',
      route: 'invoices',
      icon: ReceiptText,
      title: t('pegolotti.desktop.0e4fd003be71', 'Track and verify invoices'),
      steps: [
        'Filtre les factures par fournisseur. Si un téléchargement est en cours, suis les documents récupérés et le total connu.',
        'Ouvre une facture pour lire le PDF. Le bilan d’analyse indique les lectures partielles et les commandes reconstituées.',
        'Utilise l’import PDF si le fournisseur propose l’ajout manuel.'
      ],
      action: 'Ouvrir les factures'
    },
    {
      id: 'store',
      route: 'store',
      icon: Boxes,
      title: t('pegolotti.desktop.f0197f3b236d', 'Link a reference to My Store'),
      steps: [
        'Ouvre un article issu de tes achats ou ajoute un nouvel article.',
        'Consulte ses références ou cherche-en une dans le catalogue d’un autre fournisseur.',
        'Vérifie le produit et le colisage. Confirme un produit identique, un autre conditionnement ou une alternative.'
      ],
      action: 'Ouvrir Mon magasin'
    },
    {
      id: 'purchase',
      route: 'store',
      icon: ShoppingBasket,
      title: t('pegolotti.desktop.ecc0a1174a44', 'Prepare an order from My Store'),
      steps: [
        'Dans Mon magasin, saisis les quantités dont tu as besoin.',
        'Calcule les paniers. Vérifie les formats et traite les prix, disponibilités ou conditions à confirmer.',
        'Relis la répartition avant d’autoriser le remplissage des paniers fournisseur.'
      ],
      action: 'Préparer depuis Mon magasin'
    },
    {
      id: 'conditions',
      route: 'suppliers',
      icon: FileCheck2,
      title: t('pegolotti.desktop.6f2b72e3e7aa', 'Declare my purchase terms'),
      steps: [
        'Dans la fiche du fournisseur, saisis tes conditions ou importe ton contrat.',
        'Demande à l’Agent Conditions de préparer le minimum, le franco et les règles de remise.',
        'Relis la proposition et confirme les règles à appliquer aux prochains calculs.'
      ],
      action: 'Ouvrir les fournisseurs'
    },
    {
      id: 'activity',
      route: 'activity',
      icon: Activity,
      title: t('pegolotti.desktop.3a92a303ca52', 'Track assistants and their decisions'),
      steps: [
        'Depuis Équipe, suis les dossiers de rapprochement et les analyses de factures en cours.',
        'Dans Activité, ouvre une proposition À valider pour consulter ses preuves.',
        'Vérifie le produit et son conditionnement dans Mon magasin, puis accepte, refuse ou reporte la proposition.'
      ],
      action: 'Ouvrir Activité'
    }
  ] as const
}

export type PegolottiTrainingLesson = ReturnType<typeof getPegolottiTrainingLessons>[number]
